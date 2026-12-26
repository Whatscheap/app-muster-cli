import type { BuildFacts, BuildIdentity } from '@wlm/domain'
import { readManifest, readManifestFacts, type ManifestFacts } from './aapt2-manifest.ts'
import { zipUnder16k } from './bundle-config.ts'
import { ELF_PROBE_SIZE, fitsPages, programHeadersEnd, relroFits } from './elf.ts'
import { fail } from './errors.ts'
import type { RangeReader } from './reader.ts'
import { readEntry, readEntryStart, type ZipEntry } from './zip.ts'

/** The base module's manifest. Feature modules have their own (`<module>/manifest/AndroidManifest.xml`); they don't count. */
const BASE_MANIFEST = 'base/manifest/AndroidManifest.xml'

export function isAab(entries: readonly ZipEntry[]): boolean {
  return entries.some((entry) => entry.name === BASE_MANIFEST)
}

/** An APK keeps its (binary XML) manifest at the root. */
export function isApk(entries: readonly ZipEntry[]): boolean {
  return entries.some((entry) => entry.name === 'AndroidManifest.xml')
}

/** The package, version name and version code of an Android App Bundle, from its base module's manifest (kept for its facts). */
export async function readAab(reader: RangeReader, entries: readonly ZipEntry[]): Promise<{ identity: BuildIdentity; manifest: Uint8Array }> {
  const manifest = entries.find((entry) => entry.name === BASE_MANIFEST)
  if (!manifest) {
    fail('no-manifest', isApk(entries) ? 'This is an APK; Google Play takes the Android App Bundle (.aab).' : `There is no ${BASE_MANIFEST}.`)
  }
  const bytes = await readEntry(reader, manifest!)
  const values = readManifest(bytes)
  const missing = (['package', 'versionCode', 'versionName'] as const).filter((key) => !values[key]?.trim())
  if (missing.length > 0) fail('manifest-invalid', `The manifest has no ${missing.join(', ')}.`)
  return { identity: { platform: 'android', bundleId: values.package!.trim(), version: values.versionName!.trim(), build: values.versionCode! }, manifest: bytes }
}

/**
 * The 64-bit native libraries of every module (`<module>/lib/<abi>/*.so`): 16 KB pages concern those only, as in
 * Google's check_elf_alignment.sh.
 */
const NATIVE_LIB = /^[^/]+\/lib\/(arm64-v8a|x86_64)\/[^/]+\.so$/

/**
 * The most libraries the Worker reads for their headers (one read each, two when the headers sit further in); past it,
 * what it read can only fail the build. The browser reads them all.
 */
export const MAX_NATIVE_LIBS = 64
const PARALLEL_READS = 8

/** Whether a library loads on 16 KB pages, and its RELRO ends on one, from the first bytes of it only; null when it can't be read. */
async function fitsOf(reader: RangeReader, entry: ZipEntry): Promise<{ loads: boolean; relro: boolean | null } | null> {
  try {
    const head = await readEntryStart(reader, entry, ELF_PROBE_SIZE)
    const end = programHeadersEnd(head)
    if (end === null) return null
    const headers = end <= head.length ? head : await readEntryStart(reader, entry, end)
    const loads = fitsPages(headers)
    return loads === null ? null : { loads, relro: relroFits(headers) }
  } catch {
    return null
  }
}

/** Whether the bundle keeps its libraries uncompressed under 16 KB zip alignment; null when its config can't be read. */
async function zipAlignmentUnder16k(reader: RangeReader, entries: readonly ZipEntry[]): Promise<boolean | null> {
  const config = entries.find((e) => e.name === 'BundleConfig.pb')
  try {
    return config ? zipUnder16k(await readEntry(reader, config)) : null
  } catch {
    return null
  }
}

/**
 * The bundle's 64-bit native libraries, the ones that can't load on 16 KB pages, and whether its zip alignment can't
 * either; undefined when we can't tell (a library or the config we couldn't read, or more libraries than we read) and
 * nothing read fails it.
 */
async function nativeLibs(reader: RangeReader, entries: readonly ZipEntry[], maxLibs: number): Promise<BuildFacts['nativeLibs']> {
  const libs = entries.filter((e) => NATIVE_LIB.test(e.name))
  if (libs.length === 0) return { count: 0, unaligned: [] }
  const read = libs.slice(0, maxLibs)
  const fits: Awaited<ReturnType<typeof fitsOf>>[] = []
  for (let i = 0; i < read.length; i += PARALLEL_READS) fits.push(...(await Promise.all(read.slice(i, i + PARALLEL_READS).map((e) => fitsOf(reader, e)))))
  const named = (fault: (fit: NonNullable<(typeof fits)[number]>) => boolean) => read.filter((_, i) => fits[i] && fault(fits[i])).map((e) => e.name)
  const unaligned = named((f) => !f.loads)
  const relro = named((f) => f.loads && f.relro === false)
  const zip = await zipAlignmentUnder16k(reader, entries)
  const complete = read.length === libs.length && fits.every((f) => f !== null) && zip !== null
  if (!complete && unaligned.length === 0 && zip !== true) return undefined
  return { count: libs.length, unaligned, ...(relro.length ? { relro } : {}), ...(zip ? { zipUnder16k: true as const } : {}) }
}

/** What the manifest says beside the identity; undefined when a child element can't be read, which refuses no build. */
export function manifestFactsOf(manifest: Uint8Array): ManifestFacts | undefined {
  try {
    return readManifestFacts(manifest)
  } catch {
    return undefined
  }
}

/**
 * What an AAB says about the policy calendar's requirements; what can't be read is left out, never an error. At most
 * `maxLibs` native libraries are read.
 */
export async function aabFacts(reader: RangeReader, entries: readonly ZipEntry[], manifest: Uint8Array, maxLibs = MAX_NATIVE_LIBS): Promise<BuildFacts> {
  const facts: BuildFacts = {}
  const m = manifestFactsOf(manifest)
  if (m) {
    if (m.targetSdk !== undefined) facts.targetSdk = m.targetSdk
    if (m.minSdk !== undefined) facts.minSdk = m.minSdk
    if (m.notPhone) facts.notPhone = true
    facts.permissions = m.permissions
  }
  const libs = await nativeLibs(reader, entries, maxLibs)
  if (libs) facts.nativeLibs = libs
  return facts
}
