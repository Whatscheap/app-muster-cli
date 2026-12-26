import type { BuildReadErrorCode } from '@wlm/domain'
import { utf8 } from './bytes.ts'
import { fail } from './errors.ts'

export const WIRE = { varint: 0, fixed64: 1, bytes: 2, fixed32: 5 } as const

/** Goes over a message's fields: `take` reads the ones it wants and says so, the others are skipped. */
export function eachField(reader: ProtoReader, take: (field: number, wire: number, reader: ProtoReader) => boolean): void {
  while (!reader.done()) {
    const { field, wire } = reader.tag()
    if (!take(field, wire, reader)) reader.skip(wire)
  }
}

/**
 * Reads protobuf fields one at a time from a slice of bytes: enough of the wire format for aapt2's `Resources.proto`
 * and bundletool's `config.proto`. Anything malformed fails with the code it was made with, naming `what` it read.
 */
export class ProtoReader {
  private at: number
  private readonly end: number
  private readonly bytes: Uint8Array
  private readonly code: BuildReadErrorCode
  private readonly what: string

  constructor(bytes: Uint8Array, code: BuildReadErrorCode, start = 0, end = bytes.length, what = 'manifest') {
    this.bytes = bytes
    this.code = code
    this.at = start
    this.end = end
    this.what = what
  }

  done(): boolean {
    return this.at >= this.end
  }

  private bad(why: string): never {
    return fail(this.code, `The ${this.what} ${why}.`)
  }

  /** A varint as a bigint (up to 10 bytes). */
  varintBig(): bigint {
    let value = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (this.at >= this.end) this.bad('ends inside a number')
      const byte = this.bytes[this.at++]!
      value |= BigInt(byte & 0x7f) << shift
      if (!(byte & 0x80)) return value
    }
    return this.bad('has a number longer than 10 bytes')
  }

  /** A varint that must fit a safe integer (lengths, tags, unsigned values). */
  varint(): number {
    const value = this.varintBig()
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) this.bad('has a number too large to be a length')
    return Number(value)
  }

  /** The next field's number and wire type. */
  tag(): { field: number; wire: number } {
    const key = this.varint()
    const field = Math.floor(key / 8)
    if (field === 0) this.bad('has a field numbered 0')
    return { field, wire: key % 8 }
  }

  /** A length-delimited field's slice, as a reader of its own. */
  message(): ProtoReader {
    const length = this.varint()
    if (this.at + length > this.end) this.bad('has a field that runs past its message')
    const reader = new ProtoReader(this.bytes, this.code, this.at, this.at + length, this.what)
    this.at += length
    return reader
  }

  string(): string {
    const slice = this.message()
    return utf8(this.bytes.subarray(slice.at, slice.end))
  }

  /** Skips a field of the given wire type. Groups (3, 4) and unknown types aren't valid here. */
  skip(wire: number): void {
    if (wire === WIRE.varint) this.varintBig()
    else if (wire === WIRE.bytes) this.message()
    else if (wire === WIRE.fixed64 || wire === WIRE.fixed32) {
      const size = wire === WIRE.fixed64 ? 8 : 4
      if (this.at + size > this.end) this.bad('ends inside a fixed-size number')
      this.at += size
    } else this.bad(`uses wire type ${wire}`)
  }
}
