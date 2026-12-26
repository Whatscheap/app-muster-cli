import { uBE } from './bytes.ts'
import { fail } from './errors.ts'
import { MAX_DEPTH, MAX_VALUES, type PlistValue, type Wanted } from './plist.ts'

const MAGIC = [0x62, 0x70, 0x6c, 0x69, 0x73, 0x74, 0x30, 0x30] // "bplist00"
const TRAILER = 32

export function isBinaryPlist(bytes: Uint8Array): boolean {
  return bytes.length >= MAGIC.length && MAGIC.every((byte, index) => bytes[index] === byte)
}

function bad(why: string): never {
  return fail('plist-invalid', `Info.plist (binary) ${why}.`)
}

/**
 * The values of the wanted keys in a binary plist's top dictionary ("bplist00": an object table, an offset table and a
 * trailer). Only the top dictionary and those values are read, never the rest, so nesting and cycles elsewhere cost
 * nothing. A value that is a number is given as its decimal text; true, false, dates and data count as missing.
 */
export function readBinaryPlist(bytes: Uint8Array, wanted: Wanted): Record<string, PlistValue | undefined> {
  if (!isBinaryPlist(bytes) || bytes.length < MAGIC.length + TRAILER) bad('is too short or lacks its header')
  const trailer = bytes.length - TRAILER
  const offsetSize = bytes[trailer + 6]!
  const refSize = bytes[trailer + 7]!
  const count = uBE(bytes, trailer + 8, 8)
  const top = uBE(bytes, trailer + 16, 8)
  const table = uBE(bytes, trailer + 24, 8)
  if (offsetSize < 1 || offsetSize > 8 || refSize < 1 || refSize > 8) bad('has an impossible offset or reference size')
  if (!(count >= 1 && top < count && table >= MAGIC.length && table + count * offsetSize <= trailer)) bad("has an offset table that doesn't fit")

  const objectAt = (ref: number): number => {
    if (!(ref < count)) bad(`refers to object ${ref} of ${count}`)
    const at = uBE(bytes, table + ref * offsetSize, offsetSize)
    if (!(at >= MAGIC.length && at < table)) bad(`puts object ${ref} outside the object table`)
    return at
  }

  /** An object's length: the marker's low nibble, or the integer that follows when it's 0xF. Returns [length, start]. */
  const lengthOf = (at: number): [number, number] => {
    const low = bytes[at]! & 0x0f
    if (low !== 0x0f) return [low, at + 1]
    const marker = bytes[at + 1]
    if (marker === undefined || marker >> 4 !== 0x1) bad('has a length that is not an integer')
    const size = 1 << (marker! & 0x0f)
    if (size > 8 || at + 2 + size > table) bad('has a length that runs past the object table')
    return [uBE(bytes, at + 2, size), at + 2 + size]
  }

  const refAt = (at: number): number => uBE(bytes, at, refSize)

  /** A string or number object as text; undefined for anything else. */
  const scalar = (ref: number): string | undefined => {
    const at = objectAt(ref)
    const kind = bytes[at]! >> 4
    if (kind === 0x1) {
      const size = 1 << (bytes[at]! & 0x0f)
      if (size > 8 || at + 1 + size > table) bad('has an integer that runs past the object table')
      if (size === 8 && bytes[at + 1]! & 0x80) return String(new DataView(bytes.buffer, bytes.byteOffset + at + 1, 8).getBigInt64(0))
      const value = uBE(bytes, at + 1, size)
      return Number.isNaN(value) ? undefined : String(value)
    }
    if (kind === 0x2) {
      const size = 1 << (bytes[at]! & 0x0f)
      if ((size !== 4 && size !== 8) || at + 1 + size > table) bad('has a real number of an odd size')
      const view = new DataView(bytes.buffer, bytes.byteOffset + at + 1, size)
      return String(size === 4 ? view.getFloat32(0) : view.getFloat64(0))
    }
    if (kind !== 0x5 && kind !== 0x6) return undefined
    const [length, start] = lengthOf(at)
    const byteLength = kind === 0x5 ? length : length * 2
    if (!(start + byteLength <= table)) bad('has a string that runs past the object table')
    let text = ''
    if (kind === 0x5) for (let i = 0; i < length; i++) text += String.fromCharCode(bytes[start + i]!)
    else for (let i = 0; i < length; i++) text += String.fromCharCode((bytes[start + i * 2]! << 8) | bytes[start + i * 2 + 1]!)
    return text
  }

  let left = MAX_VALUES
  const value = (ref: number, depth: number): PlistValue | undefined => {
    const at = objectAt(ref)
    const kind = bytes[at]! >> 4
    if (kind !== 0xa && kind !== 0xd) return scalar(ref)
    if (depth > MAX_DEPTH) bad('nests too deep')
    if (kind === 0xd) return dictionary(at, () => true, depth)
    const [length, start] = lengthOf(at)
    if (!(start + length * refSize <= table)) bad('has an array that runs past the object table')
    const items: PlistValue[] = []
    for (let i = 0; i < length; i++) {
      if (--left < 0) bad('has too many values')
      const item = value(refAt(start + i * refSize), depth + 1)
      if (item !== undefined) items.push(item)
    }
    return items
  }

  const dictionary = (at: number, takes: Wanted, depth: number): Record<string, PlistValue | undefined> => {
    const [entries, start] = lengthOf(at)
    if (!(start + entries * 2 * refSize <= table)) bad('has a dictionary that runs past the object table')
    const found: Record<string, PlistValue | undefined> = {}
    for (let i = 0; i < entries; i++) {
      const key = scalar(refAt(start + i * refSize))
      if (key === undefined || !takes(key)) continue
      if (--left < 0) bad('has too many values')
      found[key] = value(refAt(start + (entries + i) * refSize), depth + 1)
    }
    return found
  }

  const root = objectAt(top)
  if (bytes[root]! >> 4 !== 0xd) bad("doesn't start with a dictionary")
  return dictionary(root, wanted, 0)
}
