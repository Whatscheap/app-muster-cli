import { run } from './cli.ts'

/** The `appmuster` command: Node's process, the version scripts/build.mjs wrote in. */
declare const APPMUSTER_VERSION: string

try {
  process.exitCode = await run(process.argv.slice(2), {
    env: process.env,
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
    version: APPMUSTER_VERSION,
  })
} catch (error) {
  // A fault of ours, not of the build or the token: 4, as a server failure, so CI may run it again.
  process.stderr.write(`appmuster failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exitCode = 4
}
