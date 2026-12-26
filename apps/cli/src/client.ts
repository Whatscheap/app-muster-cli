import type { Readable } from 'node:stream'
import { nodeSend, type Sender } from './send.ts'
import type { ApiError, Build, CompareRequest, Comparison, DeclareRequest, Declared, OidcCredential, PartSent, Parts, Preflight, PreflightQuery, ScreenshotSet, ScreenshotsRequest, Upload, WhoAmI } from './v1.ts'

/**
 * The upload API's client, hand-written over `fetch` (Supabase's `{ data, error }` way): nothing throws, every call
 * answers either data or an error with the HTTP status (0: nothing answered). Calls to App Muster carry the token and
 * are tried again on 429, 5xx and network errors; the PUT goes to the presigned URL with the signed headers only,
 * never the token, through `send` (Node's http: see src/send.ts), as each part of a build sent in parts goes to App
 * Muster with the token. A CI run's credential that expires mid-upload is exchanged again once (`renew`).
 */

export type Result<T> = { data: T; error: null } | { data: null; error: ClientError }

export interface ClientError extends ApiError {
  /** The HTTP status; 0 when nothing answered. */
  status: number
}

export interface ClientOptions {
  apiUrl: string
  /** Absent: only calls that need none (signing in, exchanging a CI's token, the policy calendar). */
  token?: string
  /** A fresh token when App Muster says this one expired (a CI run's credential); null: none. */
  renew?: () => Promise<string | null>
  fetch?: typeof fetch
  send?: Sender
  sleep?: (ms: number) => Promise<void>
  /** Told before each wait for another try. */
  onRetry?: (what: string, error: ClientError, waitMs: number) => void
  /** Tries per call, the first included. */
  attempts?: number
  /** The longest a call waits for its answer, and a PUT for the socket to move (60 s, 120 s): nothing answering is tried again. */
  timeoutMs?: number
  sendIdleMs?: number
}

export type PutResult = { ok: true; existed: boolean } | { ok: false; error: ClientError }

export const ATTEMPTS = 5
/** Tries of the PUT for one file: a build declares again for a fresh URL, a screenshot keeps its URL for the hour. */
export const PUT_ATTEMPTS = 3
const MAX_WAIT_MS = 60_000

/** An error as the API gives it, without the client's HTTP status. */
export function apiErrorOf(error: ClientError): ApiError {
  const { status, ...rest } = error
  void status
  return rest
}

/** How long before try `attempt` + 1: what `Retry-After` asks (at most a minute), else 1, 2, 4, 8 … seconds. */
export function backoff(attempt: number, retryAfter?: string | null, now = Date.now()): number {
  if (retryAfter) {
    const seconds = Number(retryAfter)
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - now
    if (Number.isFinite(ms) && ms >= 0) return Math.min(ms, MAX_WAIT_MS)
  }
  return Math.min(1000 * 2 ** (attempt - 1), 30_000)
}

/** Whether another try may get another answer: nothing answered, too many calls, or our side failed for a moment. */
export function worthRetrying(error: ClientError): boolean {
  if (error.status === 0 || error.status === 429) return true
  return error.status >= 500 && error.code !== 'not-set-up'
}

const sleeping = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

function networkError(error: unknown, url: string): ClientError {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
  const message = error instanceof Error ? error.message : String(error)
  return { status: 0, code: 'network', message: `Couldn't reach ${new URL(url).origin}: ${cause || message}` }
}

/** An answer's error: the API's `{ code, message }`, or for anything else (a proxy's page, S3's XML) what it said. */
async function errorOf(res: Response): Promise<ClientError> {
  const text = await res.text().catch(() => '')
  try {
    const body = JSON.parse(text) as Partial<ApiError>
    if (typeof body.code === 'string' && typeof body.message === 'string') return { ...(body as ApiError), status: res.status }
  } catch {
    // Not JSON: S3's XML or a proxy's page.
  }
  const s3 = /<Code>([^<]+)<\/Code>(?:[\s\S]*?<Message>([^<]+)<\/Message>)?/.exec(text)
  if (s3) return { status: res.status, code: s3[1]!, message: s3[2] ?? s3[1]! }
  return { status: res.status, code: 'bad-answer', message: `${res.status} ${res.statusText}`.trim() }
}

export function createClient(options: ClientOptions) {
  const doFetch = options.fetch ?? fetch
  const send = options.send ?? nodeSend
  const sleep = options.sleep ?? sleeping
  const attempts = options.attempts ?? ATTEMPTS
  const base = options.apiUrl.replace(/\/+$/, '')
  let token = options.token
  let renewed = false
  const authorization = (): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {})

  /** Renews the token once when App Muster says it expired: true when there is a new one to try. */
  async function renewOn(error: ClientError): Promise<boolean> {
    if (error.code !== 'token-expired' || renewed || !options.renew) return false
    renewed = true
    const next = await options.renew()
    if (!next) return false
    token = next
    return true
  }

  async function call<T>(what: string, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<Result<T>> {
    const url = `${base}${path}`
    for (let attempt = 1; ; attempt++) {
      let error: ClientError
      let retryAfter: string | null = null
      try {
        const res = await doFetch(url, {
          method,
          headers: { ...authorization(), accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        })
        if (res.ok) {
          try {
            return { data: (await res.json()) as T, error: null }
          } catch {
            error = { status: res.status, code: 'bad-answer', message: `${method} ${path} answered ${res.status} with something that isn't JSON.` }
          }
        } else {
          retryAfter = res.headers.get('retry-after')
          error = await errorOf(res)
        }
      } catch (thrown) {
        error = networkError(thrown, url)
      }
      if (await renewOn(error)) continue
      if (attempt >= attempts || !worthRetrying(error)) return { data: null, error }
      const wait = backoff(attempt, retryAfter)
      options.onRetry?.(what, error, wait)
      await sleep(wait)
    }
  }

  /**
   * One part to App Muster: streamed from the file with its length and the token, tried again on what may pass
   * (nothing answered, 429, 5xx; the expired credential once renewed). A part sent again replaces the earlier one.
   */
  async function sendPart(id: string, part: number, body: () => Readable, length: number): Promise<Result<PartSent>> {
    const url = `${base}/api/v1/builds/${encodeURIComponent(id)}/parts/${part}`
    for (let attempt = 1; ; attempt++) {
      let error: ClientError
      let retryAfter: string | null = null
      try {
        const res = await send(url, { method: 'PUT', headers: { ...authorization(), 'content-type': 'application/octet-stream', 'content-length': String(length), accept: 'application/json' }, body, idleMs: options.sendIdleMs ?? 120_000 })
        if (res.ok) {
          try {
            return { data: (await res.json()) as PartSent, error: null }
          } catch {
            error = { status: res.status, code: 'bad-answer', message: `PUT part ${part} answered ${res.status} with something that isn't JSON.` }
          }
        } else {
          retryAfter = res.headers.get('retry-after')
          error = await errorOf(res)
        }
      } catch (thrown) {
        error = networkError(thrown, url)
      }
      if (await renewOn(error)) continue
      // A part's answer cut off may or may not have landed: sending the same bytes again is safe either way.
      if (attempt >= attempts || !(worthRetrying(error) || error.code === 'bad-answer')) return { data: null, error }
      const wait = backoff(attempt, retryAfter)
      options.onRetry?.(`part ${part}`, error, wait)
      await sleep(wait)
    }
  }

  return {
    /** Says what is coming; the answer has the upload URL, or the build already there for the same file. */
    declare: (request: DeclareRequest) => call<Declared>('declare', 'POST', '/api/v1/builds', request),
    sendPart,
    listParts: (id: string) => call<Parts>('parts', 'GET', `/api/v1/builds/${encodeURIComponent(id)}/parts`),
    abortParts: (id: string) => call<Build>('parts', 'DELETE', `/api/v1/builds/${encodeURIComponent(id)}/parts`),
    /** Whether an app can be released, asked before it is built. */
    preflight: (query: PreflightQuery) => call<Preflight>('preflight', 'GET', `/api/v1/preflight?${new URLSearchParams({ ...query })}`),
    /** What a build changes against its app's live one: the names in the file, never the file. */
    compare: (request: CompareRequest) => call<Comparison>('compare', 'POST', '/api/v1/compare', request),
    whoami: () => call<WhoAmI>('whoami', 'GET', '/api/v1/whoami'),
    /** `appmuster logout`: the token revokes itself. */
    revoke: () => call<{ revoked: true }>('logout', 'DELETE', '/api/v1/token'),
    /** A CI run's OpenID Connect token for a credential of its repository's apps. */
    exchange: (oidcToken: string) => call<OidcCredential>('exchange', 'POST', '/api/v1/oidc/token', { token: oidcToken }),
    /** The published policy calendar: public, no token. */
    deadlines: () => call<unknown>('calendar', 'GET', '/api/public/policy-deadlines'),
    /** The token in use now (a renewed one after its credential expired). */
    token: () => token,
    /** After the PUT: App Muster checks the file and answers the verdict. */
    complete: (id: string) => call<Build>('complete', 'POST', `/api/v1/builds/${encodeURIComponent(id)}/complete`),
    status: (id: string) => call<Build>('status', 'GET', `/api/v1/builds/${encodeURIComponent(id)}`),
    /** Lists a screenshot folder's images; the answer has an upload URL for each one App Muster takes. */
    declareScreenshots: (request: ScreenshotsRequest) => call<ScreenshotSet>('declare', 'POST', '/api/v1/screenshots', request),
    /** After the PUTs: App Muster checks and sorts the images and answers how many each size took. */
    completeScreenshots: (id: string) => call<ScreenshotSet>('complete', 'POST', `/api/v1/screenshots/${encodeURIComponent(id)}/complete`),

    /**
     * The file to the presigned URL, streamed: the signed headers and its length, nothing else (no token). One try:
     * the caller declares again for a fresh URL. 412 means the file is there already (an earlier try's PUT landed).
     */
    async put(upload: Upload, body: () => Readable, size: number): Promise<PutResult> {
      try {
        const res = await send(upload.url, { method: upload.method, headers: { ...upload.headers, 'content-length': String(size) }, body, idleMs: options.sendIdleMs ?? 120_000 })
        if (res.ok || res.status === 412) {
          await res.body?.cancel()
          return { ok: true, existed: res.status === 412 }
        }
        return { ok: false, error: await errorOf(res) }
      } catch (thrown) {
        return { ok: false, error: networkError(thrown, upload.url) }
      }
    },
  }
}

export type Client = ReturnType<typeof createClient>
