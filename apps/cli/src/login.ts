import { backoff, type Client } from './client.ts'
import { forgetLogin, readCredentials, saveLogin, type Env } from './credentials.ts'
import { loginPage } from './open.ts'
import { EXIT, exitOf, refusedLines, type ExitCode } from './output.ts'
import type { DeviceAuthorization, DeviceToken, OAuthError } from './v1.ts'

/**
 * `appmuster login`, `logout` and `whoami`. Login is OAuth 2.0 device authorization (RFC 8628), as Vercel's,
 * Supabase's and EAS's CLIs sign in: the terminal shows a code and opens the console's /cli/authorize, an Owner or
 * Admin approves it there, and the CLI's poll gets an upload token made for that person, saved for the API URL.
 */

export interface LoginIo extends Env {
  stdout: (text: string) => void
  stderr: (text: string) => void
  fetch: typeof fetch
  sleep: (ms: number) => Promise<void>
  /** Opens the page in the browser; false when it couldn't (no browser, a server over SSH). */
  openUrl: (url: string) => Promise<boolean>
  hostname: string
}

const GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
/** RFC 8628 §3.5: a poll a server doesn't answer waits longer each time, up to a minute. */
const MAX_WAIT_MS = 60_000

/** One of the two RFC calls: the JSON answer and its status, or what kept it from answering. */
async function postForm<T>(io: LoginIo, url: string, body: Record<string, string>): Promise<{ status: number; body: T } | { failed: string }> {
  try {
    const res = await io.fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(body).toString() })
    const text = await res.text()
    try {
      return { status: res.status, body: JSON.parse(text) as T }
    } catch {
      return { failed: `${url} answered ${res.status} with something that isn't JSON.` }
    }
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
    return { failed: `Couldn't reach ${new URL(url).origin}: ${cause || (error instanceof Error ? error.message : String(error))}` }
  }
}

export async function login(io: LoginIo, apiUrl: string, options: { browser: boolean }): Promise<ExitCode> {
  const base = apiUrl.replace(/\/+$/, '')
  const started = await postForm<DeviceAuthorization & { code?: string; message?: string }>(io, `${base}/api/v1/cli/device`, { host: io.hostname })
  if ('failed' in started) return fail(io, 'network', started.failed, EXIT.unreachable)
  if (started.status !== 200 || !started.body.device_code) return fail(io, started.body.code ?? 'bad-answer', started.body.message ?? `${started.status}`, exitOf(started.status))
  const device = started.body
  // A sign-in page anywhere but App Muster's own origin is never opened or shown.
  const page = loginPage(device.verification_uri_complete, apiUrl)
  if ('problem' in page) return fail(io, 'bad-answer', `App Muster answered a sign-in page that can't be opened: ${page.problem}`, EXIT.unreachable)
  io.stderr(`Your code: ${device.user_code}\n`)
  const opened = options.browser && (await io.openUrl(page.href))
  io.stderr(opened ? `Approve it in the browser that opened: ${page.href}\n` : `Open ${page.href} and approve the code.\n`)

  let interval = device.interval * 1000
  let failures = 0
  for (;;) {
    await io.sleep(interval)
    const polled = await postForm<DeviceToken | OAuthError>(io, `${base}/api/v1/cli/token`, { grant_type: GRANT, device_code: device.device_code })
    if ('failed' in polled || polled.status >= 500) {
      // Nothing answered, or the server failed for a moment: poll again, waiting longer (RFC 8628 §3.5).
      if (++failures >= 5) return fail(io, 'network', 'failed' in polled ? polled.failed : `${base} answered ${polled.status}.`, EXIT.unreachable)
      interval = Math.min(MAX_WAIT_MS, Math.max(interval, backoff(failures)))
      continue
    }
    failures = 0
    if (polled.status === 200 && 'access_token' in polled.body) {
      const token = polled.body
      await saveLogin(io, apiUrl, { token: token.access_token, workspace: token.workspace.name, name: token.token.name })
      io.stdout(`✓ Signed in to ${token.workspace.name} as "${token.token.name}"\n`)
      return EXIT.accepted
    }
    const error = 'error' in polled.body ? polled.body : { error: 'bad-answer', error_description: `${polled.status}` }
    if (error.error === 'authorization_pending') continue
    if (error.error === 'slow_down') {
      interval += 5000
      continue
    }
    return fail(io, error.error, error.error_description, EXIT.auth)
  }
}

function fail(io: LoginIo, code: string, message: string, exitCode: ExitCode): ExitCode {
  io.stderr(refusedLines('Sign-in', { code, message }))
  return exitCode
}

/** `appmuster logout`: the token is revoked in App Muster, then forgotten here (forgotten even when App Muster can't be reached). */
export async function logout(io: LoginIo, apiUrl: string, client: (token: string) => Client): Promise<ExitCode> {
  const { logins } = await readCredentials(io)
  const saved = logins[apiUrl]
  if (!saved) {
    io.stdout(`Not signed in to ${apiUrl}.\n`)
    return EXIT.accepted
  }
  const revoked = await client(saved.token).revoke()
  await forgetLogin(io, apiUrl)
  // A 401 is the token itself refused for good (revoked, unknown, expired): nothing works with it. Anything else
  // (two-factor asked for, the workspace suspended, App Muster not reached) leaves it working there, so it is said.
  const gone = !revoked.error || revoked.error.status === 401
  if (!gone) {
    io.stderr(refusedLines('Sign-out', { code: revoked.error!.code, message: `Forgotten here, but not revoked in App Muster: ${revoked.error!.message} Revoke "${saved.name}" in Integrations › Upload tokens.` }))
    return exitOf(revoked.error!.status)
  }
  io.stdout(revoked.error ? `✓ Signed out of ${saved.workspace}: "${saved.name}" was revoked already\n` : `✓ Signed out of ${saved.workspace}: "${saved.name}" is revoked\n`)
  return EXIT.accepted
}

/** `appmuster whoami`: the workspace and the token the commands would use now. */
export async function whoami(io: LoginIo, client: Client, json: boolean): Promise<ExitCode> {
  const me = await client.whoami()
  if (me.error) {
    io.stderr(refusedLines('Token', { code: me.error.code, message: me.error.message }))
    return exitOf(me.error.status)
  }
  if (json) io.stdout(`${JSON.stringify(me.data)}\n`)
  else {
    const { workspace, token, ci, apps } = me.data
    const who = token.owner ? `${token.owner.name} (${token.owner.email})` : token.kind === 'ci' && ci ? `${ci.repository} run ${ci.runId}` : 'the workspace'
    io.stdout(`${workspace.name}\n  Token  ${token.name}\n  For    ${who}\n${apps ? `  Apps   ${apps.map((a) => a.bundleId).join(', ')}\n` : ''}`)
  }
  return EXIT.accepted
}
