import type { BuildReadErrorCode } from '@wlm/domain'

/** A build file that can't be read, with a stable code from `BUILD_READ_ERRORS` in `@wlm/domain`. */
export class BuildReadError extends Error {
  readonly code: BuildReadErrorCode

  constructor(code: BuildReadErrorCode, message: string) {
    super(message)
    this.name = 'BuildReadError'
    this.code = code
  }
}

export function fail(code: BuildReadErrorCode, message: string): never {
  throw new BuildReadError(code, message)
}

/**
 * The most the reader takes from a file it doesn't trust. A real IPA has tens of thousands of files and a central
 * directory of a few MiB; Info.plist and the manifest are kilobytes.
 */
export const LIMITS = {
  /** Files listed in the archive. */
  entries: 200_000,
  /** Bytes of the central directory. */
  centralDirectory: 32 * 1024 * 1024,
  /** Bytes of Info.plist or the manifest, packed or unpacked. */
  entryBytes: 4 * 1024 * 1024,
  /** Nesting of XML plist elements skipped over. (Binary plists and the manifest are read at a fixed depth.) */
  plistDepth: 32,
} as const
