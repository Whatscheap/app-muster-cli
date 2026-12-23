/** Little-endian unsigned integers out of a buffer, as ZIP writes them. Callers check the bounds first. */
export function u16(bytes: Uint8Array, at: number): number {
  return bytes[at]! | (bytes[at + 1]! << 8)
}

export function u32(bytes: Uint8Array, at: number): number {
  return (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16)) + bytes[at + 3]! * 0x1000000
}

/** A 64-bit unsigned value; NaN when it is past 2^53 (no file is that big, so the caller rejects it). */
export function u64(bytes: Uint8Array, at: number): number {
  const value = u32(bytes, at + 4) * 0x100000000 + u32(bytes, at)
  return Number.isSafeInteger(value) ? value : Number.NaN
}

/** A big-endian unsigned integer of 1 to 8 bytes, as binary plists write them; NaN past 2^53. */
export function uBE(bytes: Uint8Array, at: number, size: number): number {
  let value = 0
  for (let i = 0; i < size; i++) value = value * 256 + bytes[at + i]!
  return Number.isSafeInteger(value) ? value : Number.NaN
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** ZIP's CRC-32 of the bytes. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const UTF8 = new TextDecoder('utf-8')

export function utf8(bytes: Uint8Array): string {
  return UTF8.decode(bytes)
}
