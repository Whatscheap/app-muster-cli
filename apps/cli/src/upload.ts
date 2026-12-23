import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BuildReadError } from '@wlm/build-identity'
import { MAX_PARTS_UPLOAD_BYTES, MULTIPART_FROM_BYTES, UPLOAD_ERRORS, UPLOAD_PART_BYTES, partLength, type BuildFacts, type BuildIdentity } from '@wlm/domain'
import { PUT_ATTEMPTS, apiErrorOf as apiError, backoff, type Client } from './client.ts'
import { configDir, type Env } from './credentials.ts'
import { buildOf, digestsOf, rangeOf, streamOf } from './file.ts'
import { EXIT, exitOf, type ExitCode } from './output.ts'
import { ACCEPTED, type ApiError, type Build, type DeclareRequest, type Declared } from './v1.ts'

/**
 * One build file to App Muster. Its identity is read locally first (a file that isn't a build never leaves the
 * machine), then it is declared and sent: in one presigned PUT, or over 64 MiB in parts through App Muster,
 * each part's SHA-256 declared so App Muster keeps only the bytes that were meant. Then complete answers the verdict.
 *
 * Parts already in App Muster are never sent again: declaring the same file answers the parts it has, from any
 * computer. Here the CLI also keeps what it hashed (~/.config/appmuster/uploads), so a rerun after a kill doesn't read
 * the whole file again while it hasn't changed.
 */

/** What one file came to: its build, or what refused it. */
export interface FileResult {
  file: string
  exitCode: ExitCode
  build?: Build
  error?: ApiError
}

export interface UploadOptions {
  noWait: boolean
  sleep: (ms: number) => Promise<void>
  stderr: (text: string) => void
  /** Where the hashes of a file sent in parts are kept between runs; absent: not kept. */
  env?: Env
  /** Told what the file says, before anything is sent (the policy calendar's warnings). */
  onRead?: (read: { identity: BuildIdentity; facts: BuildFacts }) => Promise<void>
}

/** A build's state as a result: accepted, or (rejected, failed, expired) refused with its reason. */
export function verdict(file: string, build: Build, noWait: boolean): FileResult {
  const { upload, parts, ...status } = build as Declared
  void upload
  void parts
  if (ACCEPTED.includes(status.state) || (noWait && status.state === 'awaiting-upload')) return { file, exitCode: EXIT.accepted, build: status }
  return { file, exitCode: EXIT.refused, build: status, error: status.reason ?? { code: status.state, message: `The upload is ${status.state}.` } }
}

/** What was hashed of a file sent in parts, kept until the file changes or is uploaded. */
interface Hashed {
  size: number
  mtimeMs: number
  md5: string
  partSize: number
  sha256: string[]
}

async function hashesOf(path: string, size: number, env: Env | undefined): Promise<{ hashed: Hashed; save: () => Promise<void>; forget: () => Promise<void> }> {
  const { mtimeMs } = await stat(path)
  const store = env ? join(configDir(env), 'uploads', `${Buffer.from(path).toString('base64url').slice(-120)}.json`) : null
  const kept = store ? ((await readFile(store, 'utf8').then((t) => JSON.parse(t) as Hashed).catch(() => null)) ?? null) : null
  const fresh = kept && kept.size === size && kept.mtimeMs === mtimeMs && kept.partSize === UPLOAD_PART_BYTES && Array.isArray(kept.sha256) ? kept : null
  const hashed = fresh ?? { size, mtimeMs, partSize: UPLOAD_PART_BYTES, ...(await digestsOf(path, UPLOAD_PART_BYTES)) }
  return {
    hashed,
    save: async () => {
      if (!store) return
      await mkdir(join(configDir(env!), 'uploads'), { recursive: true, mode: 0o700 })
      await writeFile(store, JSON.stringify(hashed), { mode: 0o600 })
    },
    forget: async () => void (store && (await rm(store, { force: true }))),
  }
}

/** Codes after which declaring again starts a session of our own: another token or run took it, or it ran out. */
const START_AGAIN = new Set(['not-your-upload', 'upload-expired', 'parts-missing'])

export async function uploadOne(client: Client, file: string, size: number, options: UploadOptions): Promise<FileResult> {
  const refused = (error: ApiError, exitCode: ExitCode = EXIT.refused): FileResult => ({ file, exitCode, error })
  if (size > MAX_PARTS_UPLOAD_BYTES) return refused({ code: 'too-large', message: UPLOAD_ERRORS['too-large'].meaning })
  const platform = /\.aab$/i.test(file) ? 'android' : /\.ipa$/i.test(file) ? 'ios' : undefined
  let read
  try {
    read = await buildOf(file, size, platform)
  } catch (error) {
    if (error instanceof BuildReadError) return refused({ code: error.code, message: error.message })
    throw error
  }
  const { identity } = read
  await options.onRead?.(read)
  const inParts = size > MULTIPART_FROM_BYTES
  const hashes = inParts ? await hashesOf(file, size, options.env) : null
  if (hashes) await hashes.save()
  const md5 = hashes?.hashed.md5 ?? (await digestsOf(file)).md5
  const request: DeclareRequest = {
    platform: identity.platform,
    size,
    md5,
    bundleId: identity.bundleId,
    version: identity.version,
    build: identity.build,
    ...(hashes ? { parts: { size: hashes.hashed.partSize, sha256: hashes.hashed.sha256 } } : {}),
  }
  for (let attempt = 1; ; attempt++) {
    const declared = await client.declare(request)
    if (declared.error) return refused(apiError(declared.error), exitOf(declared.error.status))
    const { upload, parts } = declared.data
    // The same file was uploaded before: its record answers.
    if (!upload && !parts) {
      await hashes?.forget()
      return verdict(file, declared.data, options.noWait)
    }
    if (parts) {
      const sent = await sendParts(client, file, size, declared.data.id, parts, options)
      if (!sent.error) {
        // Parts are put together by complete: nobody else would, so --no-wait completes too.
        const completed = await client.complete(declared.data.id)
        if (!completed.error) {
          await hashes?.forget()
          return verdict(file, completed.data, false)
        }
        if (!START_AGAIN.has(completed.error.code) || attempt >= PUT_ATTEMPTS) return refused(apiError(completed.error), exitOf(completed.error.status))
        continue
      }
      if (!START_AGAIN.has(sent.error.code) || attempt >= PUT_ATTEMPTS) return refused(apiError(sent.error), sent.error.status === 0 ? EXIT.unreachable : exitOf(sent.error.status))
      options.stderr(`  parts: ${sent.error.code}, declaring again\n`)
      continue
    }
    const put = await client.put(upload!, () => streamOf(file), size)
    if (put.ok) {
      if (options.noWait) return verdict(file, declared.data, true)
      const completed = await client.complete(declared.data.id)
      if (completed.error) return refused(apiError(completed.error), exitOf(completed.error.status))
      return verdict(file, completed.data, false)
    }
    if (attempt >= PUT_ATTEMPTS) return refused(apiError(put.error), EXIT.unreachable)
    const wait = backoff(attempt)
    options.stderr(`  upload: ${put.error.code} (${put.error.status || 'no answer'}), trying again in ${Math.ceil(wait / 1000)} s\n`)
    await options.sleep(wait)
  }
}

/** The parts App Muster doesn't have yet, one after another; each tried again by the client on what may pass. */
async function sendParts(client: Client, file: string, size: number, id: string, parts: { size: number; count: number; done: number[] }, options: UploadOptions) {
  const done = new Set(parts.done)
  if (done.size) options.stderr(`  parts: ${done.size} of ${parts.count} in App Muster already\n`)
  for (let part = 1; part <= parts.count; part++) {
    if (done.has(part)) continue
    const start = (part - 1) * parts.size
    const length = partLength(size, parts.size, part)
    const sent = await client.sendPart(id, part, () => rangeOf(file, start, start + length), length)
    if (sent.error) return { error: sent.error }
    options.stderr(`  parts: ${sent.data.done.length} of ${parts.count}\n`)
  }
  return { error: null }
}
