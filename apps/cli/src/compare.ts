import { basename } from 'node:path'
import { BuildReadError } from '@wlm/build-identity'
import { fitContents } from '@wlm/domain'
import { apiErrorOf, type Client } from './client.ts'
import { contentsOf } from './file.ts'
import { EXIT, comparisonLines, exitOf, refusedLines, type ExitCode } from './output.ts'
import type { ApiError, CompareRequest, Comparison } from './v1.ts'

/**
 * `appmuster compare <file...>`: what each build has that its app's live one doesn't, and the other way round. The file
 * is read here and only names go to App Muster, which `--json` shows as they were sent. What it finds never fails a job:
 * the exit code says whether the builds were compared.
 */

interface CompareResult {
  file: string
  exitCode: ExitCode
  sent?: CompareRequest
  comparison?: Comparison
  error?: ApiError
}

async function compareOne(client: Client, file: string, size: number): Promise<CompareResult> {
  let sent: CompareRequest
  try {
    const { identity, contents } = await contentsOf(file, size)
    sent = { ...identity, contents: fitContents(contents) }
  } catch (error) {
    if (!(error instanceof BuildReadError)) throw error
    return { file, exitCode: EXIT.refused, error: { code: error.code, message: error.message } }
  }
  const { data, error } = await client.compare(sent)
  return error ? { file, exitCode: exitOf(error.status), sent, error: apiErrorOf(error) } : { file, exitCode: EXIT.accepted, sent, comparison: data }
}

export async function compareFiles(client: Client, files: readonly { file: string; size: number }[], io: { json: boolean; stdout: (text: string) => void; stderr: (text: string) => void }): Promise<ExitCode> {
  let exit: ExitCode = EXIT.accepted
  for (const { file, size } of files) {
    const result = await compareOne(client, file, size)
    if (io.json) io.stdout(`${JSON.stringify(result)}\n`)
    else if (result.comparison) io.stdout(comparisonLines(result.comparison))
    else io.stderr(refusedLines(basename(file), result.error!))
    if (exit === EXIT.accepted) exit = result.exitCode
    // The same token and server serve the rest: they would fail the same way.
    if (result.exitCode === EXIT.auth || result.exitCode === EXIT.unreachable) break
  }
  return exit
}
