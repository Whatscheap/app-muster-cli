import type { BuildFacts, BuildIdentity } from '@wlm/domain'
import { fail } from './errors.ts'
import { isBinaryPlist, readBinaryPlist } from './plist-binary.ts'
import { readXmlPlist } from './plist-xml.ts'
import type { RangeReader } from './reader.ts'
import { readEntry, type ZipEntry } from './zip.ts'

/**
 * The main app's Info.plist: `Payload/<App>.app/Info.plist`, one level down. Extensions (`PlugIns/`), Watch apps
 * (`Watch/`), App Clips (`AppClips/`) and frameworks sit deeper and are never it.
 */
const MAIN_PLIST = /^Payload\/[^/]+\.app\/Info\.plist$/

const KEYS = ['CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion'] as const
/** What the policy calendar checks, read in the same pass; Xcode writes the DT keys, any of them may be missing. */
const FACT_KEYS = ['DTPlatformVersion', 'DTSDKName', 'MinimumOSVersion'] as const

export function isIpa(entries: readonly ZipEntry[]): boolean {
  return entries.some((entry) => MAIN_PLIST.test(entry.name))
}

/**
 * The bundle ID, version and build of an IPA, from its main app's Info.plist (binary or XML), and what the same plist
 * says of its SDK and the lowest iOS it runs on.
 */
export async function readIpa(reader: RangeReader, entries: readonly ZipEntry[]): Promise<{ identity: BuildIdentity; facts: BuildFacts }> {
  const plists = entries.filter((entry) => MAIN_PLIST.test(entry.name))
  if (plists.length === 0) fail('no-info-plist', 'There is no Payload/<App>.app/Info.plist.')
  if (plists.length > 1) fail('no-info-plist', `Payload holds ${plists.length} apps; an IPA holds one.`)
  const bytes = await readEntry(reader, plists[0]!)
  const keys = [...KEYS, ...FACT_KEYS]
  const values = isBinaryPlist(bytes) ? readBinaryPlist(bytes, keys) : readXmlPlist(bytes, keys)
  const missing = KEYS.filter((key) => !values[key]?.trim())
  if (missing.length > 0) fail('plist-invalid', `Info.plist has no ${missing.join(', ')}.`)
  return {
    identity: {
      platform: 'ios',
      bundleId: values.CFBundleIdentifier!.trim(),
      version: values.CFBundleShortVersionString!.trim(),
      build: values.CFBundleVersion!.trim(),
    },
    facts: ipaFacts(values),
  }
}

const version = (text: string | undefined) => text?.trim().match(/^\d{1,3}(\.\d{1,3}){0,2}$/)?.[0]

/** The SDK from DTPlatformVersion ("26.0"), else from DTSDKName ("iphoneos26.0"); the lowest iOS from MinimumOSVersion. */
function ipaFacts(values: Record<string, string | undefined>): BuildFacts {
  const sdk = version(values.DTPlatformVersion) ?? version(values.DTSDKName?.trim().replace(/^iphoneos/i, ''))
  const min = version(values.MinimumOSVersion)
  return { ...(sdk ? { sdkVersion: sdk } : {}), ...(min ? { minOsVersion: min } : {}) }
}
