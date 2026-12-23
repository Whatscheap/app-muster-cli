// Bundles the CLI into one ESM file with no runtime dependencies (build-identity and domain inlined), for Node 20+.
// `node scripts/build.mjs [outfile]`: dist/appmuster.js by default; tests build into a temp folder.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Bundles the CLI in `root` (this one, or the public copy a release is made from) into `outfile`. */
export async function buildCli(outfile, root = here) {
  outfile ??= join(root, 'dist/appmuster.js')
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  await build({
    entryPoints: [join(root, 'src/bin.ts')],
    absWorkingDir: root, // The bundle names its files from here, so it is the same wherever it is built.
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    banner: { js: '#!/usr/bin/env node' },
    define: { APPMUSTER_VERSION: JSON.stringify(version) },
    legalComments: 'none',
    logLevel: 'warning',
  })
  return { outfile, version }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { outfile } = await buildCli(process.argv[2])
  console.log(`Built ${outfile}`)
}
