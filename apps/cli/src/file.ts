import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { readBuild, type RangeReader } from '@wlm/build-identity'
import type { BuildContents, BuildFacts, BuildIdentity, Platform } from '@wlm/domain'

/**
 * A build file on disk: its size, its identity (a few ranged reads), its MD5, each part's SHA-256 when it goes in
 * parts, and its bytes as a stream for the PUT (or one part's bytes).
 */

const CHUNK = 1024 * 1024

/** The file's size, that it is a folder (of screenshots), or why it can't be uploaded (missing). */
export async function sizeOf(path: string): Promise<{ size: number } | { folder: true } | { problem: string }> {
  try {
    const info = await stat(path)
    if (info.isDirectory()) return { folder: true }
    return { size: info.size }
  } catch {
    return { problem: `${path} doesn't exist. Check the path, and that the step that makes it ran first.` }
  }
}

/** Runs `read` over the file with ranged reads (never the whole file). */
async function withReader<T>(path: string, size: number, read: (reader: RangeReader) => Promise<T>): Promise<T> {
  const handle = await open(path, 'r')
  try {
    return await read({
      size,
      async read(offset, length) {
        const buffer = new Uint8Array(length)
        const { bytesRead } = await handle.read(buffer, 0, length, offset)
        return buffer.subarray(0, bytesRead)
      },
    })
  } finally {
    await handle.close()
  }
}

/** What the build says it is and what it says for the policy calendar (SDK, target API, native libraries). */
export const buildOf = (path: string, size: number, platform?: Platform): Promise<{ identity: BuildIdentity; facts: BuildFacts }> => withReader(path, size, (reader) => readBuild(reader, platform))

/** What the build says it is and what it holds, by name (`appmuster compare`). */
export const contentsOf = (path: string, size: number): Promise<{ identity: BuildIdentity; contents: BuildContents }> =>
  withReader(path, size, async (reader) => {
    const { identity, contents } = await readBuild(reader)
    return { identity, contents: await contents() }
  })

/** The file's MD5 and, given a part size, each part's SHA-256: one pass, a megabyte at a time. */
export async function digestsOf(path: string, partSize?: number): Promise<{ md5: string; sha256: string[] }> {
  const md5 = createHash('md5')
  const sha256: string[] = []
  let part = partSize ? createHash('sha256') : null
  let inPart = 0
  for await (const chunk of createReadStream(path, { highWaterMark: CHUNK }) as AsyncIterable<Buffer>) {
    md5.update(chunk)
    if (!part || !partSize) continue
    for (let at = 0; at < chunk.length; ) {
      const take = Math.min(partSize - inPart, chunk.length - at)
      part.update(chunk.subarray(at, at + take))
      inPart += take
      at += take
      if (inPart === partSize) {
        sha256.push(part.digest('hex'))
        part = createHash('sha256')
        inPart = 0
      }
    }
  }
  if (part && inPart > 0) sha256.push(part.digest('hex'))
  return { md5: md5.digest('hex'), sha256 }
}

/** Bytes `start` to `end` (exclusive) of the file as a stream: one part. */
export function rangeOf(path: string, start: number, end: number): Readable {
  return createReadStream(path, { highWaterMark: CHUNK, start, end: end - 1 })
}

/** The file's MD5 in hex, read a megabyte at a time. */
export async function md5Of(path: string): Promise<string> {
  const hash = createHash('md5')
  for await (const chunk of createReadStream(path, { highWaterMark: CHUNK })) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The file as a stream for the PUT, a megabyte at a time (src/send.ts reads it only as fast as the socket takes it). */
export function streamOf(path: string): Readable {
  return createReadStream(path, { highWaterMark: CHUNK })
}
