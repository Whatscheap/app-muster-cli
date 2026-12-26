import type { BuildContents } from '@wlm/domain'
import type { ManifestFacts } from './aapt2-manifest.ts'
import { LIMITS } from './errors.ts'
import { ProtoReader, WIRE, eachField } from './protobuf.ts'
import type { RangeReader } from './reader.ts'
import { readEntry, type ZipEntry } from './zip.ts'

/**
 * What an AAB holds: its manifest, the processors it has native code for, its Gradle dependencies and the Firebase app
 * its resources name. Read field by field, never decoded whole: a large app's resources take many times their size as
 * objects, and the Worker has 128 MB.
 */

/** What the Android Gradle Plugin says it put in (bundletool's app_dependencies.proto); a vendor can turn it off. */
const DEPENDENCIES = 'BUNDLE-METADATA/com.android.tools.build.libraries/dependencies.pb'
/** The base module's resources (aapt2's Resources.proto). */
const RESOURCES = 'base/resources.pb'
/** Where the google-services plugin puts the app's Firebase app ID (https://developers.google.com/android/guides/google-services-plugin). */
const FIREBASE_APP_ID = 'google_app_id'
const NATIVE = /^[^/]+\/lib\/([^/]+)\/[^/]+\.so$/

const protoOf = (bytes: Uint8Array, what: string) => new ProtoReader(bytes, 'manifest-invalid', 0, bytes.length, what)

/** The text at `path`, a message in a message: the last one, as protobuf parsers take it. */
function textAt(reader: ProtoReader, [field, ...rest]: readonly number[]): string | undefined {
  let found: string | undefined
  eachField(reader, (f, wire, at) => {
    if (f !== field || wire !== WIRE.bytes) return false
    found = (rest.length ? textAt(at.message(), rest) : at.string()) ?? found
    return true
  })
  return found
}

/**
 * "group:artifact@version" of each Maven library: AppDependencies { library = 1 }, Library { maven_library = 1 },
 * MavenLibrary { group_id = 1, artifact_id = 2, version = 5 }. The repositories they came from (4) are never read.
 */
export function librariesOf(bytes: Uint8Array): string[] {
  const found = new Set<string>()
  eachField(protoOf(bytes, 'list of dependencies'), (field, wire, top) => {
    if (field !== 1 || wire !== WIRE.bytes) return false
    eachField(top.message(), (f, w, library) => {
      if (f !== 1 || w !== WIRE.bytes) return false
      const says: Record<number, string> = {}
      eachField(library.message(), (n, t, maven) => {
        if (t !== WIRE.bytes || ![1, 2, 5].includes(n)) return false
        says[n] = maven.string()
        return true
      })
      if (says[1] && says[2]) found.add(`${says[1]}:${says[2]}${says[5] ? `@${says[5]}` : ''}`)
      return true
    })
    return true
  })
  return [...found]
}

/**
 * The value of a string resource: ResourceTable { package = 2 }, Package { type = 3 }, Type { name = 2, entry = 3 },
 * Entry { name = 2, config_value = 6 }, ConfigValue { value = 2 }, Value { item = 4 }, Item { str = 2 }, String { value = 1 }.
 */
export function stringResource(bytes: Uint8Array, name: string): string | undefined {
  let found: string | undefined
  /** Goes over the messages of a field, each with its own name (its field 2) read before it. */
  const each = (reader: ProtoReader, field: number, take: (at: ProtoReader) => void) =>
    eachField(reader, (f, wire, at) => {
      if (f !== field || wire !== WIRE.bytes) return false
      take(at.message())
      return true
    })
  each(protoOf(bytes, 'resources'), 2, (pkg) =>
    each(pkg, 3, (type) => {
      // aapt2 writes a message's name before what it holds.
      let kind: string | undefined
      eachField(type, (f, wire, at) => {
        if (wire !== WIRE.bytes || (f !== 2 && f !== 3)) return false
        if (f === 2) kind = at.string()
        else if (kind !== 'string') return false
        else {
          let entry: string | undefined
          eachField(at.message(), (n, w, inEntry) => {
            if (w !== WIRE.bytes || (n !== 2 && n !== 6)) return false
            if (n === 2) entry = inEntry.string()
            else if (entry !== name) return false
            else found ??= textAt(inEntry.message(), [2, 4, 2, 1])
            return true
          })
        }
        return true
      })
    }),
  )
  return found
}

/** A file of the bundle as `read` takes it; undefined without the file, or when it can't be read. */
async function readFrom<T>(reader: RangeReader, entries: readonly ZipEntry[], name: string, read: (bytes: Uint8Array) => T, limit?: number): Promise<T | undefined> {
  const entry = entries.find((e) => e.name === name)
  try {
    return entry && read(await readEntry(reader, entry, limit))
  } catch {
    return undefined
  }
}

export async function aabContents(reader: RangeReader, entries: readonly ZipEntry[], manifest: ManifestFacts | undefined): Promise<BuildContents> {
  const libraries = await readFrom(reader, entries, DEPENDENCIES, librariesOf)
  const appId = await readFrom(reader, entries, RESOURCES, (bytes) => stringResource(bytes, FIREBASE_APP_ID), LIMITS.resourceBytes)
  return {
    parts: {
      ...(manifest ? { permissions: manifest.permissions, features: manifest.features } : {}),
      abis: [...new Set(entries.flatMap((entry) => NATIVE.exec(entry.name)?.[1] ?? []))],
      ...(libraries ? { libraries } : {}),
    },
    ...(manifest?.minSdk !== undefined ? { minOs: String(manifest.minSdk) } : {}),
    ...(appId ? { firebase: { appId } } : {}),
  }
}
