import { BUILD_READ_ERRORS, CHANGE_SECTION_TITLE, READINESS_EXIT, UPLOAD_ERRORS, bySection, changeWords } from '@wlm/domain'
import type { ApiError, Build, Comparison, ComparisonChange, Preflight, ScreenshotSet } from './v1.ts'

/**
 * What the CLI prints and the codes it exits with. Exit codes are stable (CI scripts branch on them) and documented in
 * --help and the docs. The fixes come from the same tables as the docs' troubleshooting.
 */

export const EXIT = {
  /** Every build was accepted (held, or a release has it), or uploaded with --no-wait; every screenshot folder taken. */
  accepted: 0,
  /** The command line is wrong: no such command or option, a file or folder that isn't there. */
  usage: 1,
  /** App Muster or the file refused a build (409, 422; a file that isn't an IPA or AAB; a folder with no images); `preflight`: the app can't be released. */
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

/** Whether an app can be released: what its next build is, then what stops it and what to know. */
export function preflightLines({ app, ready, version, build, problems, warnings, release, checkedAt, url }: Preflight): string {
  const lines = [
    `${ready ? '✓' : '✗'} ${app.name}  ${ready ? 'ready' : 'not ready'}  ${app.bundleId} ${version}${build ? ` (${build})` : ''}${url ? `  ${url}` : ''}`,
    ...(release?.waitsForBuild ? [`  Release ${release.version} waits for this build`] : []),
    ...problems.map((p) => `  Problem: ${p.message}`),
    ...warnings.map((w) => `  Warning: ${w.message}`),
    ...(checkedAt ? [`  Last checked ${checkedAt.slice(0, 16).replace('T', ' ')}${checkedAt.length > 10 ? ' UTC' : ''}`] : []),
  ]
  return `${lines.join('\n')}\n`
}

/** "3 new, 1 gone, 12 other versions": a build's libraries by what became of them. */
function libraryLine(changes: readonly ComparisonChange[]): string {
  const count = (change: ComparisonChange['change'], what: string) => {
    const n = changes.filter((c) => c.change === change).length
    return n ? [`${n} ${what}`] : []
  }
  return `    Libraries: ${[...count('added', 'new'), ...count('removed', 'gone'), ...count('changed', 'in another version')].join(', ')}`
}

/** What a build changes against the live one: a line for each, what needs a look marked with "!". */
export function comparisonLines({ app, version, build, since, changes, url }: Comparison): string {
  const lines = bySection(changes).flatMap(({ section, changes: mine }) =>
    section === 'libraries'
      ? [libraryLine(mine)]
      : mine.map((change) => {
          const { what, which } = changeWords(change)
          return `  ${change.look ? '!' : ' '} ${CHANGE_SECTION_TITLE[section]}: ${[what, which].filter(Boolean).join(' ')}${change.help ? `  ${change.help}` : ''}`
        }),
  )
  const against = since ? `against ${since.version} (${since.build})` : 'no live build to compare with yet'
  return `${[`✓ ${app.name}  ${app.bundleId} ${version} (${build})  ${against}${url ? `  ${url}` : ''}`, ...lines, ...(since && !lines.length ? ['    Nothing changed'] : [])].join('\n')}\n`
}

/** How many of each, as "2 framed, 1 other-language". */
function tally(values: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].map(([value, count]) => `${count} ${value}`).join(', ')
}

/** How the files were taken. A finished picture is known by its name alone: one without it gets a frame around it, so the name is said beside any capture. */
const takenAs = (captures: number, finished: number) =>
  `${captures} ${captures === 1 ? 'capture' : 'captures'}, ${finished} finished${captures ? ". End a finished picture's file name in _framed to have it used as it is" : ''}`

/** A screenshot folder taken: the brand or app and its language, how many each size took, the link; then as what, the other languages, and what was left out. */
export function screenshotsLines(name: string, set: ScreenshotSet): string {
  const counts = Object.entries(set.counts ?? {}).map(([size, count]) => `${size} ${count}`).join('  ')
  const languages = tally(set.files.flatMap((file) => (file.size && file.locale ? [file.locale] : [])))
  const left = tally(set.files.flatMap((file) => file.skipped ?? []))
  return [
    `✓ ${[name, `${set.brand} ${set.locale}`, counts, set.url ?? set.id].filter(Boolean).join('  ')}`,
    ...(set.captures === undefined ? [] : [`  Taken as: ${takenAs(set.captures, set.finished ?? 0)}`]),
    ...(languages ? [`  Other languages: ${languages}`] : []),
    ...(left ? [`  Left out: ${left}`] : []),
    '',
  ].join('\n')
}

export const HELP = `appmuster hands iOS and Android builds and store screenshots to App Muster from a Mac or any CI.

Usage
  appmuster login               Sign in from this computer (approve the code in App Muster)
  appmuster logout              Revoke this computer's token and forget it
  appmuster whoami              Show the workspace and token in use
  appmuster check <file...>     Check .ipa and .aab files against the stores' policy deadlines
  appmuster preflight --app <bundle id>
                                Ask whether an app can be released, and the version and
                                build number for its next build
  appmuster compare <file...>   Show what .ipa and .aab files have that their apps' live
                                builds don't. Sends names from the files, never the files
  appmuster upload <file...>    Upload .ipa and .aab files into their apps' pools
  appmuster upload <folder> --app <bundle id>
                                Upload the screenshots Maestro or fastlane wrote, to the
                                brand's Images or a live app's store listing
  appmuster status <id>         Show where an upload is

Options
  --token <token>     Upload token. Default: $APP_MUSTER_UPLOAD_TOKEN, else the CI's
                      OpenID Connect token, else what appmuster login saved
  --api-url <url>     Default: $APP_MUSTER_API_URL, else https://app.appmuster.com
  --app <bundle id>   The app to ask about, or the one a screenshot folder is for: its
                      bundle ID or package name
  --platform <name>   ios or android, when an iOS and an Android app have the same ID
  --release <version> preflight: the version you are about to build
  --answer <id=value> check: answer a review question (needs-login=yes); repeat for more
  --json              One JSON object per file or folder on stdout (preflight: the answer)
  --no-wait           Upload builds and exit; App Muster checks them within 5 minutes
  --no-browser        login: print the address instead of opening the browser
  -h, --help
  -v, --version

Exit codes
  0  accepted, ready, compared, or nothing fails
  1  usage, or a file or folder that isn't there
  2  refused, no images in a screenshot folder, or not ready
  3  token or sign-in
  4  network or server, after retries
  5  check: a build fails a deadline or rule
  6  check: something wasn't checked
`
