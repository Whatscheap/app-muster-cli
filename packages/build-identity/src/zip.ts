import { crc32, u16, u32, u64, utf8 } from './bytes.ts'
import { fail, LIMITS } from './errors.ts'
import { inflatePrefix, inflateRaw } from './inflate.ts'
import { readExact, type RangeReader } from './reader.ts'

/** One file listed in a ZIP's central directory. Sizes and CRC come from there, never from the local header. */
export interface ZipEntry {
  name: string
  flags: number
  method: number
  crc32: number
  compressedSize: number
  size: number
  localOffset: number
}

const SIG = { eocd: 0x06054b50, locator: 0x07064b50, eocd64: 0x06064b50, central: 0x02014b50, local: 0x04034b50 } as const
const EOCD_SIZE = 22
const LOCATOR_SIZE = 20
const EOCD64_SIZE = 56
const CENTRAL_SIZE = 46
const LOCAL_SIZE = 30
const MAX_COMMENT = 0xffff
const U16_MAX = 0xffff
const U32_MAX = 0xffffffff
const ZIP64_EXTRA = 0x0001

interface Directory {
  total: number
  size: number
  offset: number
  /** Where the records after the central directory start: nothing of the directory may reach past it. */
  end: number
}

interface Tail {
  bytes: Uint8Array
  start: number
}

/** Bytes from the tail already read when they lie in it, else from the file. */
function fromTail(reader: RangeReader, tail: Tail, offset: number, length: number, outside: 'not-a-zip' | 'zip64-invalid'): Promise<Uint8Array> | Uint8Array {
  if (offset >= tail.start) return tail.bytes.subarray(offset - tail.start, offset - tail.start + length)
  return readExact(reader, offset, length, outside)
}

/**
 * The end of central directory record: the last one in the file whose comment runs exactly to the end. The one read
 * also takes in the ZIP64 locator and record that sit before it, even behind the longest comment.
 */
async function endRecord(reader: RangeReader): Promise<{ bytes: Uint8Array; offset: number; tail: Tail }> {
  if (reader.size < EOCD_SIZE) fail('not-a-zip', `The file is ${reader.size} bytes: too small to be a ZIP archive.`)
  const length = Math.min(reader.size, EOCD64_SIZE + LOCATOR_SIZE + EOCD_SIZE + MAX_COMMENT)
  const tail = { bytes: await readExact(reader, reader.size - length, length), start: reader.size - length }
  for (let at = tail.bytes.length - EOCD_SIZE; at >= 0; at--) {
    if (u32(tail.bytes, at) === SIG.eocd && at + EOCD_SIZE + u16(tail.bytes, at + 20) === tail.bytes.length) {
      return { bytes: tail.bytes.subarray(at, at + EOCD_SIZE), offset: tail.start + at, tail }
    }
  }
  return fail('not-a-zip', "No end of central directory record: the file isn't a ZIP archive, or it was cut short.")
}

/** Where the central directory is and how many entries it lists, from the ZIP64 records when there are any. */
async function directory(reader: RangeReader): Promise<Directory> {
  const end = await endRecord(reader)
  const eocd = end.bytes
  if (u16(eocd, 4) !== 0 || u16(eocd, 6) !== 0) fail('not-a-zip', 'The archive spans several disks.')
  const plain: Directory = { total: u16(eocd, 10), size: u32(eocd, 12), offset: u32(eocd, 16), end: end.offset }
  const needs64 = plain.total === U16_MAX || plain.size === U32_MAX || plain.offset === U32_MAX
  const locatorOffset = end.offset - LOCATOR_SIZE
  const locator = locatorOffset >= 0 ? await fromTail(reader, end.tail, locatorOffset, LOCATOR_SIZE, 'not-a-zip') : null
  if (!locator || u32(locator, 0) !== SIG.locator) {
    if (needs64) fail('zip64-invalid', 'The archive needs ZIP64 records but has none.')
    return plain
  }
  const recordOffset = u64(locator, 8)
  if (!(recordOffset + EOCD64_SIZE <= locatorOffset)) fail('zip64-invalid', 'The ZIP64 locator points outside the file.')
  const record = await fromTail(reader, end.tail, recordOffset, EOCD64_SIZE, 'zip64-invalid')
  if (u32(record, 0) !== SIG.eocd64) fail('zip64-invalid', 'The ZIP64 end of central directory record is missing.')
  const zip64 = { total: u64(record, 32), size: u64(record, 40), offset: u64(record, 48), end: recordOffset }
  if (![zip64.total, zip64.size, zip64.offset].every(Number.isSafeInteger)) fail('zip64-invalid', 'The ZIP64 record holds sizes no file has.')
  return zip64
}

/** Splits a name into folders; absolute paths and "../" have no place in a build. */
function checkPath(name: string): void {
  if (name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name) || name.split(/[\\/]/).includes('..')) {
    fail('path-invalid', `"${name}" points outside the archive.`)
  }
}

/** Reads the ZIP64 extra field for the values the fixed fields mark as too big. */
function widen(extra: Uint8Array, entry: { size: number; compressedSize: number; localOffset: number }): void {
  const wanted = (['size', 'compressedSize', 'localOffset'] as const).filter((key) => entry[key] === U32_MAX)
  if (wanted.length === 0) return
  for (let at = 0; at + 4 <= extra.length; ) {
    const id = u16(extra, at)
    const length = u16(extra, at + 2)
    if (at + 4 + length > extra.length) break
    if (id === ZIP64_EXTRA) {
      if (length < wanted.length * 8) break
      wanted.forEach((key, index) => (entry[key] = u64(extra, at + 4 + index * 8)))
      if (wanted.every((key) => Number.isSafeInteger(entry[key]))) return
      break
    }
    at += 4 + length
  }
  fail('zip64-invalid', 'An entry needs a ZIP64 extra field but has none, or a broken one.')
}

/** Every entry of the archive, from one read of its central directory. */
export async function readCentralDirectory(reader: RangeReader): Promise<ZipEntry[]> {
  const dir = await directory(reader)
  if (dir.total > LIMITS.entries) fail('too-many-entries', `The archive lists ${dir.total} files; builds have at most ${LIMITS.entries}.`)
  if (dir.size > LIMITS.centralDirectory) fail('too-many-entries', `The archive's file list is ${dir.size} bytes; builds have at most ${LIMITS.centralDirectory}.`)
  if (dir.offset + dir.size > dir.end || dir.total * CENTRAL_SIZE > dir.size) fail('not-a-zip', "The archive's file list doesn't fit where the archive says it is.")
  const cd = await readExact(reader, dir.offset, dir.size)
  const entries: ZipEntry[] = []
  let at = 0
  for (let index = 0; index < dir.total; index++) {
    if (at + CENTRAL_SIZE > cd.length || u32(cd, at) !== SIG.central) fail('not-a-zip', `Entry ${index + 1} of the archive's file list is broken.`)
    const nameLength = u16(cd, at + 28)
    const extraLength = u16(cd, at + 30)
    const next = at + CENTRAL_SIZE + nameLength + extraLength + u16(cd, at + 32)
    if (next > cd.length) fail('not-a-zip', `Entry ${index + 1} of the archive's file list runs past its end.`)
    const name = utf8(cd.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength))
    checkPath(name)
    const entry: ZipEntry = {
      name,
      flags: u16(cd, at + 8),
      method: u16(cd, at + 10),
      crc32: u32(cd, at + 16),
      compressedSize: u32(cd, at + 20),
      size: u32(cd, at + 24),
      localOffset: u32(cd, at + 42),
    }
    widen(cd.subarray(at + CENTRAL_SIZE + nameLength, at + CENTRAL_SIZE + nameLength + extraLength), entry)
    entries.push(entry)
    at = next
  }
  return entries
}

/** One entry's bytes, unpacked and checked against its CRC. Only small entries (Info.plist, the manifest) are read. */
export async function readEntry(reader: RangeReader, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.flags & 1) fail('unsupported-compression', `"${entry.name}" is encrypted.`)
  if (entry.method !== 0 && entry.method !== 8) fail('unsupported-compression', `"${entry.name}" uses compression method ${entry.method}; only stored and deflated entries are read.`)
  if (entry.size > LIMITS.entryBytes || entry.compressedSize > LIMITS.entryBytes) {
    fail('entry-too-large', `"${entry.name}" is ${Math.max(entry.size, entry.compressedSize)} bytes; at most ${LIMITS.entryBytes} are read.`)
  }
  const header = await readExact(reader, entry.localOffset, LOCAL_SIZE)
  if (u32(header, 0) !== SIG.local) fail('not-a-zip', `"${entry.name}" has no local header where the file list says.`)
  const start = entry.localOffset + LOCAL_SIZE + u16(header, 26) + u16(header, 28)
  const packed = await readExact(reader, start, entry.compressedSize)
  if (entry.method === 0 && entry.compressedSize !== entry.size) fail('entry-corrupt', `"${entry.name}" is stored, but its two sizes differ.`)
  const bytes = entry.method === 0 ? packed : await inflateRaw(packed, entry.size, entry.name)
  if (crc32(bytes) !== entry.crc32) fail('entry-corrupt', `"${entry.name}" doesn't match its checksum.`)
  return bytes
}

/** Room left for a local header's extra field in the first read; a longer one takes a second read. */
const LOCAL_EXTRA_GUESS = 128

/**
 * The first `length` bytes of an entry, unpacked (all of it when it's shorter), in one read most of the time: a header
 * at the start of a large file without reading the file. No checksum: that needs the whole entry.
 */
export async function readEntryStart(reader: RangeReader, entry: ZipEntry, length: number): Promise<Uint8Array> {
  if (entry.flags & 1) fail('unsupported-compression', `"${entry.name}" is encrypted.`)
  if (entry.method !== 0 && entry.method !== 8) fail('unsupported-compression', `"${entry.name}" uses compression method ${entry.method}; only stored and deflated entries are read.`)
  const want = Math.min(entry.size, length)
  // Deflate spends at most about two bytes per byte it gives back, plus its block headers.
  const packedWant = entry.method === 0 ? want : Math.min(entry.compressedSize, want * 2 + 1024)
  const guess = LOCAL_SIZE + new TextEncoder().encode(entry.name).length + LOCAL_EXTRA_GUESS + packedWant
  const first = await readExact(reader, entry.localOffset, Math.min(guess, reader.size - entry.localOffset))
  if (first.length < LOCAL_SIZE || u32(first, 0) !== SIG.local) fail('not-a-zip', `"${entry.name}" has no local header where the file list says.`)
  const start = LOCAL_SIZE + u16(first, 26) + u16(first, 28)
  const packed = start + packedWant <= first.length ? first.subarray(start, start + packedWant) : await readExact(reader, entry.localOffset + start, packedWant)
  return entry.method === 0 ? packed : inflatePrefix(packed, want, entry.name)
}
