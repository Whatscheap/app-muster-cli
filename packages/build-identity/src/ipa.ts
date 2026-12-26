import type { BuildContents, BuildFacts, BuildIdentity } from '@wlm/domain'
import { fail } from './errors.ts'
import { isBinaryPlist, readBinaryPlist } from './plist-binary.ts'
import { readXmlPlist } from './plist-xml.ts'
import { dictOf, textOf, textsOf, type PlistValue, type Wanted } from './plist.ts'
import type { RangeReader } from './reader.ts'
import { readEntry, type ZipEntry } from './zip.ts'

/**
 * The main app's Info.plist: `Payload/<App>.app/Info.plist`, one level down. Extensions (`PlugIns/`), Watch apps
 * (`Watch/`), App Clips (`AppClips/`) and frameworks sit deeper and are never it.
 */
const MAIN_PLIST = /^Payload\/[^/]+\.app\/Info\.plist$/
/** Firebase's config, where its SDK looks for it (https://firebase.google.com/docs/ios/setup). */
const FIREBASE_PLIST = /^Payload\/[^/]+\.app\/GoogleService-Info\.plist$/
const EXTENSION_PLIST = /^Payload\/[^/]+\.app\/(?:PlugIns|Extensions)\/[^/]+\.appex\/Info\.plist$/
const FRAMEWORK = /^Payload\/[^/]+\.app\/Frameworks\/([^/]+)\.framework\//
/** Extensions read for what they extend. */
const MAX_EXTENSIONS = 24

const KEYS = ['CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion'] as const
/** What the policy calendar checks, read in the same pass; Xcode writes the DT keys, any of them may be missing. */
const FACT_KEYS = ['DTPlatformVersion', 'DTSDKName', 'MinimumOSVersion'] as const
const CONTENT_KEYS = ['UIBackgroundModes', 'CFBundleURLTypes'] as const
/** Why the app asks for something ("NSCameraUsageDescription", "NFCReaderUsageDescription"). */
const USAGE = /^\w+UsageDescription$/

type Info = Record<string, PlistValue | undefined>
type Entries = readonly ZipEntry[]

const readPlist = (bytes: Uint8Array, wanted: Wanted): Info => (isBinaryPlist(bytes) ? readBinaryPlist(bytes, wanted) : readXmlPlist(bytes, wanted))
const oneOf = (...keys: readonly string[]): Wanted => (key) => keys.includes(key)

export function isIpa(entries: Entries): boolean {
  return entries.some((entry) => MAIN_PLIST.test(entry.name))
}

/**
 * The bundle ID, version and build of an IPA, from its main app's Info.plist (binary or XML), and what the same plist
 * says of its SDK and the lowest iOS it runs on. `info`: what of it `ipaContents` goes by.
 */
export async function readIpa(reader: RangeReader, entries: Entries): Promise<{ identity: BuildIdentity; facts: BuildFacts; info: Info }> {
  const plists = entries.filter((entry) => MAIN_PLIST.test(entry.name))
  if (plists.length === 0) fail('no-info-plist', 'There is no Payload/<App>.app/Info.plist.')
  if (plists.length > 1) fail('no-info-plist', `Payload holds ${plists.length} apps; an IPA holds one.`)
  const named = oneOf(...KEYS, ...FACT_KEYS, ...CONTENT_KEYS)
  const info = readPlist(await readEntry(reader, plists[0]!), (key) => named(key) || USAGE.test(key))
  const [bundleId, short, build] = KEYS.map((key) => textOf(info[key])?.trim())
  const missing = KEYS.filter((key) => !textOf(info[key])?.trim())
  if (missing.length > 0) fail('plist-invalid', `Info.plist has no ${missing.join(', ')}.`)
  return { identity: { platform: 'ios', bundleId: bundleId!, version: short!, build: build! }, facts: ipaFacts(info), info }
}

const version = (value: PlistValue | undefined) => textOf(value)?.trim().match(/^\d{1,3}(\.\d{1,3}){0,2}$/)?.[0]

/** The SDK from DTPlatformVersion ("26.0"), else from DTSDKName ("iphoneos26.0"); the lowest iOS from MinimumOSVersion. */
function ipaFacts(info: Info): BuildFacts {
  const sdk = version(info.DTPlatformVersion) ?? version(textOf(info.DTSDKName)?.trim().replace(/^iphoneos/i, ''))
  const min = version(info.MinimumOSVersion)
  return { ...(sdk ? { sdkVersion: sdk } : {}), ...(min ? { minOsVersion: min } : {}), usage: usageOf(info) }
}

/** What it says why it asks for. */
const usageOf = (info: Info): string[] => Object.keys(info).filter((key) => USAGE.test(key))

/** An entry's plist, or undefined where it can't be read: what a build holds never refuses it. */
const plistAt = (reader: RangeReader, entry: ZipEntry, wanted: Wanted): Promise<Info | undefined> =>
  readEntry(reader, entry)
    .then((bytes) => readPlist(bytes, wanted))
    .catch(() => undefined)

/** What each extension extends ("com.apple.widgetkit-extension"), by NSExtension or ExtensionKit's own key; undefined when one can't be read. */
async function extensionsOf(reader: RangeReader, entries: Entries): Promise<string[] | undefined> {
  const plists = entries.filter((entry) => EXTENSION_PLIST.test(entry.name))
  if (plists.length > MAX_EXTENSIONS) return undefined
  const infos = await Promise.all(plists.map((entry) => plistAt(reader, entry, oneOf('NSExtension', 'EXAppExtensionAttributes'))))
  const points = infos.map((info) => textOf(dictOf(info?.NSExtension).NSExtensionPointIdentifier) ?? textOf(dictOf(info?.EXAppExtensionAttributes).EXExtensionPointIdentifier))
  return points.every((p) => p !== undefined) ? points : undefined
}

/** What an IPA holds, from its plists and its list of files. */
export async function ipaContents(reader: RangeReader, entries: Entries, info: Info, facts: BuildFacts): Promise<BuildContents> {
  const firebasePlist = entries.find((entry) => FIREBASE_PLIST.test(entry.name))
  const [firebase, extensions] = await Promise.all([firebasePlist && plistAt(reader, firebasePlist, oneOf('GOOGLE_APP_ID', 'BUNDLE_ID')), extensionsOf(reader, entries)])
  const [appId, bundleId] = [textOf(firebase?.GOOGLE_APP_ID)?.trim(), textOf(firebase?.BUNDLE_ID)?.trim()]
  const types = Array.isArray(info.CFBundleURLTypes) ? info.CFBundleURLTypes : []
  return {
    parts: {
      usage: usageOf(info),
      background: textsOf(info.UIBackgroundModes),
      'url-schemes': types.flatMap((type) => textsOf(dictOf(type).CFBundleURLSchemes)),
      libraries: [...new Set(entries.flatMap((entry) => FRAMEWORK.exec(entry.name)?.[1] ?? []))],
      ...(extensions ? { extensions } : {}),
    },
    ...(facts.minOsVersion ? { minOs: facts.minOsVersion } : {}),
    ...(appId ? { firebase: { appId, ...(bundleId ? { bundleId } : {}) } } : {}),
  }
}
