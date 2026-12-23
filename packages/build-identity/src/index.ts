/**
 * @wlm/build-identity: what an IPA or AAB says it is (bundle ID or package, version, build), read with a handful of
 * ranged reads: the end of the file, the central directory, and the one entry that holds the identity. `readBuild`
 * also reads what the policy calendar checks (the SDK, the target API level, the native libraries' alignment). The Worker
 * reads uploads in R2 with it, the CLI checks a file before sending it, and the tests and fake stores use it too.
 */
import type { BuildFacts, BuildIdentity, Platform } from '@wlm/domain'
import { MAX_NATIVE_LIBS, aabFacts, isAab, isApk, readAab } from './aab.ts'
import { fail } from './errors.ts'
import { isIpa, readIpa } from './ipa.ts'
import type { RangeReader } from './reader.ts'
import { readCentralDirectory } from './zip.ts'

export { MAX_NATIVE_LIBS } from './aab.ts'
export { PAGE_16KB } from './elf.ts'
export { BuildReadError, LIMITS } from './errors.ts'
export { bytesReader, type RangeReader } from './reader.ts'
export { crc32 } from './bytes.ts'

/**
 * The identity of the build in `reader`, an IPA or an AAB told apart by what it holds. `expected` only picks the error
 * when it is neither: "no Info.plist" for iOS, "no manifest" for Android.
 */
export async function readBuildIdentity(reader: RangeReader, expected?: Platform): Promise<BuildIdentity> {
  return (await open(reader, expected)).identity
}

/** How much `readBuild` reads: `maxNativeLibs` libraries of an AAB at most (`MAX_NATIVE_LIBS`; Infinity: all). */
export interface ReadBuildOptions {
  maxNativeLibs?: number
}

/**
 * The identity of the build, and what it says about the policy calendar's requirements (SDK, target API level,
 * permissions, native libraries). The identity fails as `readBuildIdentity` does; a fact that can't be read is left
 * out and never refuses the build. An IPA's facts cost no extra read; an AAB's native libraries a read or two each.
 */
export async function readBuild(reader: RangeReader, expected?: Platform, options: ReadBuildOptions = {}): Promise<{ identity: BuildIdentity; facts: BuildFacts }> {
  const opened = await open(reader, expected, options.maxNativeLibs ?? MAX_NATIVE_LIBS)
  return { identity: opened.identity, facts: await opened.facts() }
}

async function open(reader: RangeReader, expected?: Platform, maxLibs = MAX_NATIVE_LIBS): Promise<{ identity: BuildIdentity; facts: () => Promise<BuildFacts> }> {
  const entries = await readCentralDirectory(reader)
  const android = async () => {
    const { identity, manifest } = await readAab(reader, entries)
    return { identity, facts: () => aabFacts(reader, entries, manifest, maxLibs) }
  }
  if (isAab(entries)) return android()
  if (isIpa(entries)) {
    const { identity, facts } = await readIpa(reader, entries)
    return { identity, facts: async () => facts }
  }
  if (expected === 'android' || isApk(entries)) return android()
  return fail('no-info-plist', 'This is neither an iOS app (Payload/<App>.app/Info.plist) nor an Android App Bundle (base/manifest/AndroidManifest.xml).')
}
