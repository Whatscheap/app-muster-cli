import { ProtoReader, WIRE } from './protobuf.ts'

/** bundletool's `UncompressNativeLibraries.PageAlignment` values of 16 KB and more (PAGE_ALIGNMENT_16K, _64K). */
const AT_LEAST_16K = new Set([2, 3])

/**
 * Whether an Android App Bundle keeps its native libraries uncompressed at a zip alignment under 16 KB, from its
 * `BundleConfig.pb` (bundletool's config.proto): `optimizations` (2) › `uncompress_native_libraries` (2) › `enabled` (1)
 * and `alignment` (2: PAGE_ALIGNMENT_4K = 1, 16K = 2, 64K = 3). The APKs Google Play makes keep that alignment, and
 * devices with 16 KB pages can't load the libraries from them; Android Gradle Plugin 8.5.1 and later write 16K, older
 * ones nothing (4 KB). Compressed libraries are unpacked at install, so their alignment doesn't matter. Throws on a
 * file that isn't a protobuf message.
 */
export function zipUnder16k(config: Uint8Array): boolean {
  let enabled = false
  let alignment = 0
  const fields = (reader: ProtoReader, take: (field: number, wire: number, reader: ProtoReader) => boolean) => {
    while (!reader.done()) {
      const { field, wire } = reader.tag()
      if (!take(field, wire, reader)) reader.skip(wire)
    }
  }
  // Repeated messages merge and a later scalar wins, as protobuf parsers do.
  fields(new ProtoReader(config, 'manifest-invalid', 0, config.length, 'bundle config'), (field, wire, top) => {
    if (field !== 2 || wire !== WIRE.bytes) return false
    fields(top.message(), (f, w, optimizations) => {
      if (f !== 2 || w !== WIRE.bytes) return false
      fields(optimizations.message(), (n, t, native) => {
        if (t !== WIRE.varint || (n !== 1 && n !== 2)) return false
        if (n === 1) enabled = native.varint() !== 0
        else alignment = native.varint()
        return true
      })
      return true
    })
    return true
  })
  return enabled && !AT_LEAST_16K.has(alignment)
}
