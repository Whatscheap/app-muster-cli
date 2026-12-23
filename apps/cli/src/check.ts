import { basename } from 'node:path'
import { BuildReadError } from '@wlm/build-identity'
import {
  READINESS_QUESTIONS,
  READINESS_RESULT_LABEL,
  publicDeadlinesFrom,
  readinessExitCode,
  readinessReport,
  type CheckedBuild,
  type PublicDeadline,
  type ReadinessAnswer,
  type ReadinessAnswers,
  type ReadinessOutcome,
  type ReadinessQuestionId,
  type ReadinessReport,
} from '@wlm/domain'
import type { Client } from './client.ts'
import { buildOf } from './file.ts'

/**
 * `appmuster check <files>`: run on the computer or in CI: each build against every published policy deadline of its store, and the review rules the answers decide.
 * The rules, results and exit codes are the domain's (rules/readiness-check.ts).
 * The files never leave the computer; the only call is for the published calendar, which needs no token.
 * `appmuster upload` prints the same warnings for each build, and sends it anyway.
 */

/** The day on this computer: "2026-12-18". */
export const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The platform a file's name says, for a file that can't be read. */
const platformOfName = (file: string) => (/\.aab$/i.test(file) ? 'android' : 'ios')

/** One file as the check reads it; a file that isn't a build is Not checked, not an error. */
export async function checkedBuild(file: string, size: number): Promise<CheckedBuild> {
  const name = basename(file)
  try {
    const { identity, facts } = await buildOf(file, size)
    return { name, identity, facts }
  } catch (error) {
    if (!(error instanceof BuildReadError)) throw error
    return { name, platform: platformOfName(file), problem: 'unreadable', message: error.message }
  }
}

/** The published calendar, or null when it can't be had (its entries are then Not checked). */
export async function calendarOf(client: Client): Promise<PublicDeadline[] | null> {
  const answer = await client.deadlines()
  return answer.error ? null : publicDeadlinesFrom(answer.data)
}

/** `--answer needs-login=yes`, one of the review questions: the answers, or what is wrong with one. */
export function answersOf(values: readonly string[]): ReadinessAnswers | string {
  const answers: ReadinessAnswers = {}
  for (const value of values) {
    const [id, answer] = value.split('=') as [string, string | undefined]
    if (!READINESS_QUESTIONS.some((q) => q.id === id)) return `--answer takes one of ${READINESS_QUESTIONS.map((q) => q.id).join(', ')}, not ${id}.`
    if (answer !== 'yes' && answer !== 'no' && answer !== 'not-sure') return `--answer ${id}= takes yes, no or not-sure.`
    answers[id as ReadinessQuestionId] = answer as ReadinessAnswer
  }
  return answers
}

const detail = (o: ReadinessOutcome) => [o.reason, o.date ? `from ${o.date.slice(0, 10)}` : undefined, ...(o.unsure ?? [])].filter(Boolean).join(', ')
const line = (label: string, title: string, o: ReadinessOutcome) => `  ${label.padEnd(13)}${title}${detail(o) ? `  (${detail(o)})` : ''}\n`

/** The report as lines: a block per build with a line per deadline, then the review rules. */
export function reportLines(report: ReadinessReport): string {
  let out = report.calendar === 'unavailable' ? 'The policy calendar couldn’t be read: its deadlines are Not checked.\n' : ''
  for (const row of report.rows) {
    const build = row.build
    out += build ? ('identity' in build ? `${build.name}  ${build.identity.bundleId} ${build.identity.version} (${build.identity.build})\n` : `${build.name}  ${build.message ?? 'can’t be read'}\n`) : `${row.platform}\n`
    for (const deadline of report.deadlines) {
      const outcome = row.outcomes[deadline.id]
      if (outcome && outcome.result !== 'does-not-apply') out += line(READINESS_RESULT_LABEL[outcome.result], deadline.title, outcome)
    }
  }
  if (report.risks.length) out += 'Review rules\n'
  for (const { risk, outcome } of report.risks) out += line(READINESS_RESULT_LABEL[outcome.result], risk.title, outcome)
  return out
}

/** What `upload` prints for one build before sending it: the deadlines it doesn't meet, one the store refuses it for now or soon marked with "!". */
export function warningLines(name: string, report: ReadinessReport): string {
  const row = report.rows[0]
  if (!row) return ''
  return report.deadlines
    .map((d) => ({ d, o: row.outcomes[d.id] }))
    .filter(({ o }) => o?.result === 'fails' || o?.result === 'due-later')
    .map(({ d, o }) => `  ${o!.severity ? '!' : ' '} ${name}: ${READINESS_RESULT_LABEL[o!.result]}  ${d.title}${detail(o!) ? `  (${detail(o!)})` : ''}\n`)
    .join('')
}

export async function runCheck(input: { client: Client; files: Array<{ file: string; size: number }>; answers: ReadinessAnswers; today: string; json: boolean; stdout: (text: string) => void }) {
  const builds = []
  for (const { file, size } of input.files) builds.push(await checkedBuild(file, size))
  const report = readinessReport({ builds, stores: [], answers: input.answers, deadlines: await calendarOf(input.client), today: input.today })
  input.stdout(input.json ? `${JSON.stringify(report)}\n` : reportLines(report))
  return readinessExitCode(report)
}
