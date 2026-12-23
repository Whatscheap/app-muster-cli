import { BuildReadError, fail } from './errors.ts'

/**
 * The start of a raw deflate stream (RFC 1951), unpacked by hand: the first `length` bytes of a native library, from a
 * packed prefix of it. The platform's `DecompressionStream` can't do this safely: cut short, it may throw away what it
 * unpacked, and a stream of empty blocks would keep it waiting. This reads only what it's given and stops at `length`.
 * Huffman codes are decoded by their counts per length, as Mark Adler's puff.c does.
 */

/** Input ran out before `length` bytes came out. */
class NeedMore extends Error {}

class Bits {
  private at = 0
  private buffer = 0
  private count = 0
  private readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  /** `n` bits (up to 16), least significant first. */
  take(n: number): number {
    while (this.count < n) {
      if (this.at >= this.bytes.length) throw new NeedMore()
      this.buffer |= this.bytes[this.at++]! << this.count
      this.count += 8
    }
    const value = this.buffer & ((1 << n) - 1)
    this.buffer >>>= n
    this.count -= n
    return value
  }

  /** The next whole byte, after dropping the bits left in the current one (stored blocks). */
  align(): void {
    this.buffer = 0
    this.count = 0
  }

  byte(): number {
    if (this.at >= this.bytes.length) throw new NeedMore()
    return this.bytes[this.at++]!
  }
}

interface Huffman {
  /** How many codes have each length (1 to 15). */
  counts: Uint16Array
  /** The symbols in code order. */
  symbols: Uint16Array
}

function huffman(lengths: ArrayLike<number>, name: string): Huffman {
  const counts = new Uint16Array(16)
  for (let i = 0; i < lengths.length; i++) counts[lengths[i]!]!++
  counts[0] = 0
  let left = 1
  for (let len = 1; len < 16; len++) {
    left = left * 2 - counts[len]!
    if (left < 0) fail('entry-corrupt', `"${name}" has a broken Huffman table.`)
  }
  const offsets = new Uint16Array(16)
  for (let len = 1; len < 15; len++) offsets[len + 1] = offsets[len]! + counts[len]!
  const symbols = new Uint16Array(lengths.length)
  for (let symbol = 0; symbol < lengths.length; symbol++) if (lengths[symbol]) symbols[offsets[lengths[symbol]!]!++] = symbol
  return { counts, symbols }
}

function decode(bits: Bits, table: Huffman, name: string): number {
  let code = 0
  let first = 0
  let index = 0
  for (let len = 1; len < 16; len++) {
    code |= bits.take(1)
    const count = table.counts[len]!
    if (code - first < count) return table.symbols[index + code - first]!
    index += count
    first = (first + count) << 1
    code <<= 1
  }
  return fail('entry-corrupt', `"${name}" has a code its Huffman table doesn't have.`)
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

const FIXED = (() => {
  const lengths = new Uint8Array(288)
  lengths.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288)
  return { literals: huffman(lengths, 'fixed'), distances: huffman(new Uint8Array(30).fill(5), 'fixed') }
})()

function dynamicTables(bits: Bits, name: string): { literals: Huffman; distances: Huffman } {
  const literalCount = bits.take(5) + 257
  const distanceCount = bits.take(5) + 1
  const codeCount = bits.take(4) + 4
  if (literalCount > 286 || distanceCount > 30) fail('entry-corrupt', `"${name}" has too many codes in a block.`)
  const codeLengths = new Uint8Array(19)
  for (let i = 0; i < codeCount; i++) codeLengths[CODE_LENGTH_ORDER[i]!] = bits.take(3)
  const codes = huffman(codeLengths, name)
  const lengths = new Uint8Array(literalCount + distanceCount)
  for (let i = 0; i < lengths.length; ) {
    const symbol = decode(bits, codes, name)
    if (symbol < 16) {
      lengths[i++] = symbol
      continue
    }
    let repeat: number
    let value = 0
    if (symbol === 16) {
      if (i === 0) fail('entry-corrupt', `"${name}" repeats a code length before the first one.`)
      value = lengths[i - 1]!
      repeat = 3 + bits.take(2)
    } else repeat = symbol === 17 ? 3 + bits.take(3) : 11 + bits.take(7)
    if (i + repeat > lengths.length) fail('entry-corrupt', `"${name}" has more code lengths than codes.`)
    lengths.fill(value, i, i + repeat)
    i += repeat
  }
  if (!lengths[256]) fail('entry-corrupt', `"${name}" has a block that can't end.`)
  return { literals: huffman(lengths.subarray(0, literalCount), name), distances: huffman(lengths.subarray(literalCount), name) }
}

/**
 * The first `length` bytes `packed` unpacks to, when it's the start of a raw deflate stream (or the whole of a shorter
 * one). Fails when the stream is broken, or ends or runs out before `length` bytes.
 */
export function inflatePrefix(packed: Uint8Array, length: number, name: string): Uint8Array {
  const out = new Uint8Array(length)
  let filled = 0
  const bits = new Bits(packed)
  try {
    for (let last = 0; !last && filled < length; ) {
      last = bits.take(1)
      const type = bits.take(2)
      if (type === 0) {
        bits.align()
        const size = bits.byte() | (bits.byte() << 8)
        const check = bits.byte() | (bits.byte() << 8)
        if ((size ^ 0xffff) !== check) fail('entry-corrupt', `"${name}" has a stored block whose length doesn't check.`)
        for (let i = 0; i < size && filled < length; i++) out[filled++] = bits.byte()
        continue
      }
      if (type === 3) fail('entry-corrupt', `"${name}" has a block of an unknown kind.`)
      const { literals, distances } = type === 1 ? FIXED : dynamicTables(bits, name)
      for (;;) {
        const symbol = decode(bits, literals, name)
        if (symbol < 256) {
          out[filled++] = symbol
          if (filled === length) break
          continue
        }
        if (symbol === 256) break
        const lengthCode = symbol - 257
        if (lengthCode >= 29) fail('entry-corrupt', `"${name}" has an unknown length code.`)
        const run = LENGTH_BASE[lengthCode]! + bits.take(LENGTH_EXTRA[lengthCode]!)
        const distanceCode = decode(bits, distances, name)
        if (distanceCode >= 30) fail('entry-corrupt', `"${name}" has an unknown distance code.`)
        const distance = DIST_BASE[distanceCode]! + bits.take(DIST_EXTRA[distanceCode]!)
        if (distance > filled) fail('entry-corrupt', `"${name}" refers to bytes before its start.`)
        for (let i = 0; i < run && filled < length; i++, filled++) out[filled] = out[filled - distance]!
        if (filled === length) break
      }
    }
  } catch (error) {
    if (!(error instanceof NeedMore)) throw error
  }
  if (filled < length) fail('entry-corrupt', `The start of "${name}" unpacks to ${filled} bytes, not ${length}.`)
  return out
}

/**
 * Unpacks a raw deflate stream that the archive says unpacks to `size` bytes, through the platform's
 * `DecompressionStream` (Workers, Node 20+, browsers). It stops at the first byte past `size`, so a stream that
 * unpacks to far more than declared costs no memory.
 */
export async function inflateRaw(packed: Uint8Array, size: number, name: string): Promise<Uint8Array> {
  const out = new Uint8Array(size)
  let filled = 0
  const reader = new Blob([packed as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (filled + value.length > size) fail('entry-corrupt', `"${name}" unpacks to more than the ${size} bytes the archive says.`)
      out.set(value, filled)
      filled += value.length
    }
  } catch (error) {
    reader.cancel().catch(() => undefined)
    if (error instanceof BuildReadError) throw error
    fail('entry-corrupt', `"${name}" can't be unpacked: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (filled !== size) fail('entry-corrupt', `"${name}" unpacks to ${filled} bytes, not the ${size} the archive says.`)
  return out
}
