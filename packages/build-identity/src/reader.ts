import type { BuildReadErrorCode } from '@wlm/domain'
import { BuildReadError, fail } from './errors.ts'

/**
 * Random access to a file that may be far away: R2 `get(key, { range })` in the Worker, a file handle in the CLI, a
 * buffer in tests. `read` returns at most `length` bytes from `offset`; fewer (a short read) is fine.
 */
export interface RangeReader {
  readonly size: number
  read(offset: number, length: number): Promise<Uint8Array>
}

/**
 * Exactly `length` bytes from `offset`, asking again after short reads. A range outside the file fails with
 * `outside`; a read that throws or returns nothing fails with `read-failed`.
 */
export async function readExact(reader: RangeReader, offset: number, length: number, outside: BuildReadErrorCode = 'not-a-zip'): Promise<Uint8Array> {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > reader.size) {
    fail(outside, `Bytes ${offset} to ${offset + length} are outside the ${reader.size}-byte file.`)
  }
  const out = new Uint8Array(length)
  let filled = 0
  while (filled < length) {
    let chunk: Uint8Array
    try {
      chunk = await reader.read(offset + filled, length - filled)
    } catch (error) {
      if (error instanceof BuildReadError) throw error
      fail('read-failed', `Reading bytes ${offset + filled} to ${offset + length} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (chunk.length === 0) fail('read-failed', `The file ended at byte ${offset + filled}, before byte ${offset + length}.`)
    const wanted = Math.min(chunk.length, length - filled)
    out.set(chunk.subarray(0, wanted), filled)
    filled += wanted
  }
  return out
}

/** A reader over bytes already in memory. */
export function bytesReader(bytes: Uint8Array): RangeReader {
  return { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) }
}
