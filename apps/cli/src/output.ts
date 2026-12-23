import { BUILD_READ_ERRORS, READINESS_EXIT, UPLOAD_ERRORS } from '@wlm/domain'
import type { ApiError, Build, ScreenshotSet } from './v1.ts'

/**
 * What the CLI prints and the codes it exits with. Exit codes are stable (CI scripts branch on them) and documented in
 * --help and the docs. The fixes come from the same tables as the docs' troubleshooting.
 */

export const EXIT = {
  /** Every build was accepted (held, or a release has it), or uploaded with --no-wait; every screenshot folder taken. */
  accepted: 0,
  /** The command line is wrong: no such command or option, a file that isn't there. */
  usage: 1,
  /** App Muster or the file refused a build (409, 422; a file that isn't an IPA or AAB). */
  refused: 2,
  /** The token: missing, mistyped, unknown, revoked, expired; the workspace suspended. */
  auth: 3,
  /** App Muster or the network failed, after the retries. */
  unreachable: 4,
  /** `check`: a build fails a published policy deadline or a review rule. */
  fails: READINESS_EXIT.fails,
  /** `check`: nothing fails, but something wasn't checked (a file not read, the calendar not reached). */
  notChecked: READINESS_EXIT.notChecked,
} as const

export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

/** The exit code an error's HTTP status means (0: nothing answered). */
export function exitOf(status: number): ExitCode {
  if (status === 401 || status === 403) return EXIT.auth
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return EXIT.refused
  return EXIT.unreachable
}

/** Codes only the CLI gives (nothing answered, an answer it can't read), and fixes said the CLI's way. */
const CLI_FIXES: Record<string, string> = {
  'token-missing': 'Run appmuster login, or create a token in Integrations › Upload tokens and put it in a CI secret named APP_MUSTER_UPLOAD_TOKEN.',
  authorization_pending: 'Approve the code in App Muster, then run appmuster login again.',
  access_denied: 'Run appmuster login again and approve the code.',
  expired_token: 'Run appmuster login again and approve the code within 15 minutes.',
  network: 'Check the network and --api-url, then run it again.',
  'bad-answer': 'Run it again in a minute. If it keeps failing, contact support.',
}
const UNKNOWN_FIX = 'Run it again. If it keeps failing, contact support.'

export function fixOf(code: string): string {
  const table: Record<string, { fix: string }> = { ...UPLOAD_ERRORS, ...BUILD_READ_ERRORS }
  return CLI_FIXES[code] ?? table[code]?.fix ?? UNKNOWN_FIX
}

/** A build App Muster took, and under it the version its app's release still waits for, when that is another one. */
export function acceptedLines(name: string, build: Build): string {
  const id = build.identity ? `  ${build.identity.bundleId} ${build.identity.version} (${build.identity.build})` : ''
  const waiting = build.waitingRelease?.version
  return `✓ ${name}  ${build.state}${id}  ${build.url ?? build.id}\n${waiting ? `  Release ${waiting} needs a ${waiting} build.\n` : ''}`
}

export function refusedLines(name: string, error: ApiError): string {
  return `✗ ${name}  ${error.code}\n  ${error.message}\n  Fix: ${fixOf(error.code)}\n`
}

/** A screenshot folder taken: the brand and language, how many each size took, the link; then what was left out. */
export function screenshotsLines(name: string, set: ScreenshotSet): string {
  const counts = (['iphone', 'ipad', 'android'] as const).filter((size) => set.counts?.[size]).map((size) => `${size} ${set.counts![size]}`).join('  ')
  const skipped = new Map<string, number>()
  for (const file of set.files) if (file.skipped) skipped.set(file.skipped, (skipped.get(file.skipped) ?? 0) + 1)
  const left = skipped.size ? `  Left out: ${[...skipped].map(([why, count]) => `${count} ${why}`).join(', ')}\n` : ''
  return `✓ ${name}  ${set.brand} ${set.locale}  ${counts}  ${set.url ?? set.id}\n${left}`
}

export const HELP = `appmuster hands iOS and Android builds and store screenshots to App Muster from a Mac or any CI.

Usage
  appmuster login               Sign in from this computer (approve the code in App Muster)
  appmuster logout              Revoke this computer's token and forget it
  appmuster whoami              Show the workspace and token in use
  appmuster check <file...>     Check .ipa and .aab files against the stores' policy deadlines
  appmuster upload <file...>    Upload .ipa and .aab files into their apps' pools
  appmuster upload <folder> --app <bundle id>
                                Upload the screenshots Maestro or fastlane wrote to the brand's Images
  appmuster status <id>         Show where an upload is

Options
  --token <token>     Upload token. Default: $APP_MUSTER_UPLOAD_TOKEN, else the CI's
                      OpenID Connect token, else what appmuster login saved
  --api-url <url>     Default: $APP_MUSTER_API_URL, else https://app.appmuster.com
  --app <bundle id>   The app a screenshot folder is for: its bundle ID or package name
  --platform <name>   ios or android, when an iOS and an Android app have the same ID
  --answer <id=value> check: answer a review question (needs-login=yes); repeat for more
  --json              One JSON object per file or folder on stdout
  --no-wait           Upload builds and exit; App Muster checks them within 5 minutes
  --no-browser        login: print the address instead of opening the browser
  -h, --help
  -v, --version

Exit codes
  0  accepted, or nothing fails
  1  usage
  2  refused
  3  token or sign-in
  4  network or server, after retries
  5  check: a build fails a deadline or rule
  6  check: something wasn't checked
`
