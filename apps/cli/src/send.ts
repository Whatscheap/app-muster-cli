import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/**
 * How the file goes to its presigned URL. Node's `fetch` reads a streamed request body ahead of the socket (a 3 GiB
 * upload held 2.7 GB of memory, on Node 24 as on 20), so the PUT uses Node's http, which reads the file only as fast
 * as the socket takes it (about 140 MB). The answer comes back as a web `Response`, as from `fetch`.
 */
export type Sender = (url: string, init: { method: string; headers: Record<string, string>; body: () => Readable; idleMs?: number }) => Promise<Response>

const NO_BODY = new Set([101, 204, 205, 304])

async function responseOf(res: IncomingMessage): Promise<Response> {
  const chunks: Buffer[] = []
  for await (const chunk of res) chunks.push(chunk as Buffer)
  const headers = new Headers()
  for (const [name, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
  const status = res.statusCode ?? 0
  return new Response(NO_BODY.has(status) || chunks.length === 0 ? null : Buffer.concat(chunks), { status, statusText: res.statusMessage ?? '', headers })
}

export const nodeSend: Sender = (url, init) =>
  new Promise<Response>((resolve, reject) => {
    const target = new URL(url)
    const req = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, { method: init.method, headers: init.headers })
    // The answer may come before the body is all sent (a refusal): it settles the call; the broken pipe after it doesn't.
    req.on('response', (res) => responseOf(res).then(resolve, reject))
    req.on('error', reject)
    // A socket that moves nothing for `idleMs` (a server that stopped answering) ends the try; the caller tries again.
    if (init.idleMs) req.setTimeout(init.idleMs, () => req.destroy(new Error(`No answer for ${Math.round(init.idleMs! / 1000)} s`)))
    pipeline(init.body(), req).catch(reject)
  })
