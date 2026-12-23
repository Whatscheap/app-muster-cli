import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CI_OIDC_AUDIENCE, GITLAB_ID_TOKEN_VARIABLE } from '@wlm/domain'
import { TOKEN_ENV } from './v1.ts'

/**
 * Where the token a command uses comes from, in this order: `--token`, `$APP_MUSTER_UPLOAD_TOKEN`, a CI run's OpenID
 * Connect token exchanged for a credential (GitHub Actions, GitLab CI, Bitbucket Pipelines, when the job allows it),
 * then what `appmuster login` saved for the API URL. The saved sign-ins are in ~/.config/appmuster/credentials.json
 * ($XDG_CONFIG_HOME when set), readable by its owner only (0600, in a 0700 folder). No `.env` file is ever read.
 */

export interface SavedLogin {
  token: string
  workspace: string
  name: string
}

interface CredentialsFile {
  version: 1
  logins: Record<string, SavedLogin>
}

export interface Env {
  env: Record<string, string | undefined>
  /** The home folder; tests give a folder of their own. */
  home: string
}

/** The folder the CLI keeps its files in. */
export const configDir = (io: Env) => join(io.env.XDG_CONFIG_HOME || join(io.home, '.config'), 'appmuster')
export const credentialsPath = (io: Env) => join(configDir(io), 'credentials.json')

const isLogin = (value: unknown): value is SavedLogin =>
  !!value && typeof value === 'object' && ['token', 'workspace', 'name'].every((k) => typeof (value as Record<string, unknown>)[k] === 'string')

/** The saved sign-ins, or why the file can't be read (it is then left alone, and treated as none). */
export async function readCredentials(io: Env): Promise<{ logins: Record<string, SavedLogin>; problem?: string }> {
  let text: string
  try {
    text = await readFile(credentialsPath(io), 'utf8')
  } catch {
    return { logins: {} }
  }
  try {
    const file = JSON.parse(text) as Partial<CredentialsFile>
    if (file.version !== 1 || !file.logins || typeof file.logins !== 'object') throw new Error('not ours')
    return { logins: Object.fromEntries(Object.entries(file.logins).filter(([, v]) => isLogin(v))) }
  } catch {
    return { logins: {}, problem: `${credentialsPath(io)} can't be read. Run appmuster login again.` }
  }
}

/** Saves the sign-ins: a new file renamed into place, 0600, so a crash never leaves half a file. */
export async function writeCredentials(io: Env, logins: Record<string, SavedLogin>): Promise<void> {
  const dir = configDir(io)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  const path = credentialsPath(io)
  const next = `${path}.${process.pid}.tmp`
  await writeFile(next, `${JSON.stringify({ version: 1, logins } satisfies CredentialsFile, null, 2)}\n`, { mode: 0o600 })
  await chmod(next, 0o600)
  await rename(next, path)
}

export async function saveLogin(io: Env, apiUrl: string, login: SavedLogin): Promise<void> {
  const { logins } = await readCredentials(io)
  await writeCredentials(io, { ...logins, [apiUrl]: login })
}

/** Forgets the sign-in for `apiUrl`; the file goes when it was the last. */
export async function forgetLogin(io: Env, apiUrl: string): Promise<void> {
  const { logins } = await readCredentials(io)
  delete logins[apiUrl]
  if (Object.keys(logins).length) await writeCredentials(io, logins)
  else await rm(credentialsPath(io), { force: true })
}

/** The CI's OpenID Connect token for us, when the job allows one: how each CI hands it to a step. */
export async function ciOidcToken(io: Env, doFetch: typeof fetch): Promise<{ ci: string; token: string } | { ci: string; problem: string } | null> {
  const env = io.env
  if (env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL)
    url.searchParams.set('audience', CI_OIDC_AUDIENCE)
    try {
      const res = await doFetch(url, { headers: { authorization: `bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`, accept: 'application/json' } })
      const body = (await res.json().catch(() => ({}))) as { value?: unknown }
      if (res.ok && typeof body.value === 'string') return { ci: 'GitHub Actions', token: body.value }
      return { ci: 'GitHub Actions', problem: `GitHub Actions gave no OpenID Connect token (${res.status}).` }
    } catch (error) {
      return { ci: 'GitHub Actions', problem: `GitHub Actions gave no OpenID Connect token: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
  if (env[GITLAB_ID_TOKEN_VARIABLE]) return { ci: 'GitLab CI', token: env[GITLAB_ID_TOKEN_VARIABLE] }
  if (env.BITBUCKET_STEP_OIDC_TOKEN) return { ci: 'Bitbucket Pipelines', token: env.BITBUCKET_STEP_OIDC_TOKEN }
  return null
}

export const NO_TOKEN = `No upload token: pass --token, set ${TOKEN_ENV}, run appmuster login, or in CI let the job have an OpenID Connect token.`
