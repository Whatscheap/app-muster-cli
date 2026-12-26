import { hostname as osHostname, homedir } from 'node:os'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { UPLOAD_ERRORS, readinessReport, uploadTokenFormatProblem } from '@wlm/domain'
import { answersOf, calendarOf, localDay, runCheck, warningLines } from './check.ts'
import { apiErrorOf as apiError, createClient, type Client } from './client.ts'
import { compareFiles } from './compare.ts'
import { NO_TOKEN, ciOidcToken, readCredentials, type Env } from './credentials.ts'
import { sizeOf } from './file.ts'
import { login, logout, whoami, type LoginIo } from './login.ts'
import { openUrl } from './open.ts'
import { uploadFolder, type FolderResult } from './screenshots.ts'
import type { Sender } from './send.ts'
import { EXIT, HELP, acceptedLines, exitOf, preflightLines, refusedLines, screenshotsLines, type ExitCode } from './output.ts'
import { uploadOne, verdict, type FileResult } from './upload.ts'
import { API_URL_ENV, DEFAULT_API_URL, TOKEN_ENV, type Platform } from './v1.ts'

/**
 * `appmuster`: upload builds and screenshot folders, read a build's status, ask whether an app can be released, check
 * builds against the policy calendar, compare them with their apps' live ones, and sign in. Everything outside (the network, the clock, the environment, the home folder, the browser, where text
 * goes) comes in through `Io`, so tests run the real command in process; src/bin.ts gives it Node's.
 */
export interface Io {
  env: Record<string, string | undefined>
  stdout: (text: string) => void
  stderr: (text: string) => void
  version: string
  fetch?: typeof fetch
  send?: Sender
  sleep?: (ms: number) => Promise<void>
  /** Where ~/.config/appmuster is; the user's home by default. */
  home?: string
  hostname?: string
  openUrl?: (url: string) => Promise<boolean>
  now?: () => Date
}

const OPTIONS = {
  token: { type: 'string' },
  'api-url': { type: 'string' },
  app: { type: 'string' },
  platform: { type: 'string' },
  release: { type: 'string' },
  answer: { type: 'string', multiple: true },
  json: { type: 'boolean' },
  'no-wait': { type: 'boolean' },
  'no-browser': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const

const COMMANDS = ['upload', 'status', 'check', 'preflight', 'compare', 'login', 'logout', 'whoami'] as const
type Command = (typeof COMMANDS)[number]

const sleeping = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Whether `url` may carry a token: https, or plain http to this machine (tests, a local server). */
function apiUrlProblem(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return `--api-url ${value} isn't a URL.`
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? null : `--api-url must start with https:// (http:// only for localhost).`
}

/** Which options each command takes, beyond --api-url, --json and --help. */
const TAKES: Record<Command, readonly string[]> = {
  upload: ['token', 'app', 'platform', 'no-wait'],
  status: ['token'],
  check: ['answer'],
  preflight: ['token', 'app', 'platform', 'release'],
  compare: ['token'],
  login: ['no-browser'],
  logout: [],
  whoami: ['token'],
}

export async function run(argv: readonly string[], io: Io): Promise<ExitCode> {
  const usage = (message: string) => {
    io.stderr(`${message}\nRun appmuster --help for the commands and options.\n`)
    return EXIT.usage
  }
  let parsed
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true })
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error))
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.stdout(HELP)
    return EXIT.accepted
  }
  if (values.version) {
    io.stdout(`${io.version}\n`)
    return EXIT.accepted
  }
  const [name, ...rest] = positionals
  if (!name) {
    io.stderr(HELP)
    return EXIT.usage
  }
  if (!COMMANDS.includes(name as Command)) return usage(`There's no command ${name}.`)
  const command = name as Command
  const given = (Object.keys(values) as string[]).filter((k) => !['api-url', 'json'].includes(k) && values[k as keyof typeof values] !== undefined)
  const foreign = given.find((k) => !TAKES[command].includes(k))
  if (foreign) return usage(`--${foreign} isn't an option of ${command}.`)
  if (command === 'upload' && rest.length === 0) return usage('Name the .ipa or .aab files to upload: appmuster upload <file...>')
  if (command === 'check' && rest.length === 0) return usage('Name the .ipa or .aab files to check: appmuster check <file...>')
  if (command === 'compare' && rest.length === 0) return usage('Name the .ipa or .aab files to compare: appmuster compare <file...>')
  if (command === 'status' && rest.length !== 1) return usage('Name one upload: appmuster status <id>')
  if (['preflight', 'login', 'logout', 'whoami'].includes(command) && rest.length) return usage(`${command} takes no files.`)
  if (command === 'preflight' && !values.app) return usage('Name the app: appmuster preflight --app <bundle id>')
  const platform = values.platform as Platform | undefined
  if (platform && platform !== 'ios' && platform !== 'android') return usage(`--platform is ios or android, not ${platform}.`)

  const apiUrl = (values['api-url'] ?? io.env[API_URL_ENV] ?? DEFAULT_API_URL).replace(/\/+$/, '')
  const urlProblem = apiUrlProblem(apiUrl)
  if (urlProblem) return usage(urlProblem)
  const sleep = io.sleep ?? sleeping
  const doFetch = io.fetch ?? fetch
  const env: Env = { env: io.env, home: io.home ?? homedir() }
  const clientWith = (token?: string, renew?: () => Promise<string | null>): Client =>
    createClient({
      apiUrl,
      ...(token ? { token } : {}),
      ...(renew ? { renew } : {}),
      fetch: doFetch,
      ...(io.send ? { send: io.send } : {}),
      sleep,
      onRetry: (what, error, waitMs) => io.stderr(`  ${what}: ${error.code} (${error.status || 'no answer'}), trying again in ${Math.ceil(waitMs / 1000)} s\n`),
    })
  const json = Boolean(values.json)
  const loginIo: LoginIo = { ...env, stdout: io.stdout, stderr: io.stderr, fetch: doFetch, sleep, openUrl: io.openUrl ?? openUrl, hostname: io.hostname ?? osHostname() }

  // Commands that need no token.
  if (command === 'login') return login(loginIo, apiUrl, { browser: !values['no-browser'] })
  if (command === 'logout') return logout(loginIo, apiUrl, (token) => clientWith(token))
  const files: Array<{ file: string; size: number | 'folder' }> = []
  for (const file of rest.filter(() => ['upload', 'check', 'compare'].includes(command))) {
    const found = await sizeOf(file)
    if ('problem' in found) return usage(found.problem)
    if ('folder' in found && command !== 'upload') return usage(`${file} is a folder. ${command === 'check' ? 'Check' : 'Compare'} the .ipa or .aab file.`)
    if ('folder' in found && !values.app) return usage(`${file} is a folder. Upload the .ipa or .aab file, or the screenshots in it with --app <bundle id>.`)
    if ('folder' in found && values['no-wait']) return usage('--no-wait is for builds: a screenshot folder is checked as it is uploaded.')
    files.push({ file, size: 'folder' in found ? 'folder' : found.size })
  }
  if (command === 'check') {
    const answers = answersOf(values.answer ?? [])
    if (typeof answers === 'string') return usage(answers)
    const today = localDay(io.now?.() ?? new Date())
    return runCheck({ client: clientWith(), files: files as Array<{ file: string; size: number }>, answers, today, json, stdout: io.stdout })
  }
  if (command !== 'preflight' && (values.app || platform) && !files.some((f) => f.size === 'folder')) return usage('--app and --platform are for screenshot folders.')

  const auth = await tokenOf(io, env, apiUrl, values.token, clientWith)
  if ('exit' in auth) return auth.exit
  const client = clientWith(auth.token, auth.renew)
  if (command === 'whoami') return whoami(loginIo, client, json)
  if (command === 'preflight') {
    const { data, error } = await client.preflight({ bundleId: values.app!, ...(platform ? { platform } : {}), ...(values.release ? { version: values.release } : {}) })
    const exitCode = error ? exitOf(error.status) : data.ready ? EXIT.accepted : EXIT.refused
    if (json) io.stdout(`${JSON.stringify(error ? { app: values.app, exitCode, error: apiError(error) } : { app: values.app, exitCode, preflight: data })}\n`)
    else if (error) io.stderr(refusedLines(values.app!, error))
    else io.stdout(preflightLines(data))
    return exitCode
  }

  if (command === 'compare') return compareFiles(client, files as Array<{ file: string; size: number }>, { json, stdout: io.stdout, stderr: io.stderr })

  const report = (result: FileResult | FolderResult) => {
    if (json) io.stdout(`${JSON.stringify(result)}\n`)
    else if ('build' in result && result.build && result.exitCode === EXIT.accepted) io.stdout(acceptedLines(basename(result.file), result.build))
    else if ('screenshots' in result && result.screenshots) io.stdout(screenshotsLines(basename(result.file), result.screenshots))
    else io.stderr(refusedLines(basename(result.file), result.error!))
  }

  if (command === 'status') {
    const id = rest[0]!
    const answer = await client.status(id)
    const result = answer.error ? { file: id, exitCode: exitOf(answer.error.status), error: apiError(answer.error) } : verdict(id, answer.data, true)
    report(result)
    return result.exitCode
  }

  // The policy calendar, read once for the builds' warnings (none when it can't be had: the upload goes on).
  let calendar: Promise<Awaited<ReturnType<typeof calendarOf>>> | undefined
  const today = localDay(io.now?.() ?? new Date())
  let exit: ExitCode = EXIT.accepted
  for (const [index, { file, size }] of files.entries()) {
    const onRead = async (read: Parameters<NonNullable<Parameters<typeof uploadOne>[3]['onRead']>>[0]) => {
      calendar ??= calendarOf(clientWith())
      const deadlines = await calendar
      if (deadlines) io.stderr(warningLines(basename(file), readinessReport({ builds: [{ name: basename(file), ...read }], stores: [], answers: {}, deadlines, today })))
    }
    const result =
      size === 'folder'
        ? await uploadFolder(client, file, { bundleId: values.app!, ...(platform ? { platform } : {}) }, { sleep, stderr: io.stderr })
        : await uploadOne(client, file, size, { noWait: Boolean(values['no-wait']), sleep, stderr: io.stderr, env, onRead })
    report(result)
    if (exit === EXIT.accepted) exit = result.exitCode
    // The same token and server serve the rest: they would fail the same way.
    if ((result.exitCode === EXIT.auth || result.exitCode === EXIT.unreachable) && index < files.length - 1) {
      io.stderr(`Not uploaded: ${files.slice(index + 1).map((f) => basename(f.file)).join(', ')}\n`)
      break
    }
  }
  return exit
}

/**
 * The token for a command: --token, $APP_MUSTER_UPLOAD_TOKEN, a CI run's credential for its OpenID Connect token
 * (exchanged again when it expires mid-upload), or what `appmuster login` saved for this API URL.
 */
async function tokenOf(io: Io, env: Env, apiUrl: string, option: string | undefined, clientWith: (token?: string) => Client): Promise<{ token: string; renew?: () => Promise<string | null> } | { exit: ExitCode }> {
  const refuse = (code: string, message: string, exit: ExitCode = EXIT.auth) => {
    io.stderr(refusedLines('Upload token', { code, message }))
    return { exit }
  }
  const given = option ?? io.env[TOKEN_ENV]
  if (given !== undefined && given !== '') {
    const problem = uploadTokenFormatProblem(given)
    return problem ? refuse(problem, UPLOAD_ERRORS[problem].meaning) : { token: given }
  }
  const doFetch = io.fetch ?? fetch
  const exchange = async (): Promise<{ token: string; repository: string; ci: string } | { exit: ExitCode } | null> => {
    const oidc = await ciOidcToken(env, doFetch)
    if (!oidc) return null
    if ('problem' in oidc) return refuse('oidc-invalid', `${oidc.problem} Give the job permission to make one (GitHub: permissions: id-token: write).`)
    const answer = await clientWith().exchange(oidc.token)
    if (answer.error) return refuse(answer.error.code, answer.error.message, exitOf(answer.error.status))
    return { token: answer.data.token, repository: answer.data.repository, ci: oidc.ci }
  }
  const ci = await exchange()
  if (ci && 'exit' in ci) return ci
  if (ci) {
    io.stderr(`Signed in from ${ci.ci} for ${ci.repository}\n`)
    return { token: ci.token, renew: async () => ((await exchange().catch(() => null)) as { token?: string } | null)?.token ?? null }
  }
  const saved = await readCredentials(env)
  if (saved.problem) io.stderr(`${saved.problem}\n`)
  const login = saved.logins[apiUrl]
  return login ? { token: login.token } : refuse('token-missing', NO_TOKEN)
}
