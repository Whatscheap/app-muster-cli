/**
 * What the two readers of property lists share. They are ours since no package does both here: the `plist` package's
 * build for Workers wants a DOMParser, which they don't have, and `bplist-parser` a later Node than the CLI runs on.
 */

/** A number is its text. */
export type PlistValue = string | PlistValue[] | { [key: string]: PlistValue | undefined }
/** Which keys of the top dictionary are read. */
export type Wanted = (key: string) => boolean

/** The most a wanted value nests, and the most values read: a file we don't trust may point back at itself. */
export const MAX_DEPTH = 16
export const MAX_VALUES = 20_000

/** A value that is text, or a number's. */
export const textOf = (value: PlistValue | undefined): string | undefined => (typeof value === 'string' ? value : undefined)
/** The texts of a list. */
export const textsOf = (value: PlistValue | undefined): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [])
export const dictOf = (value: PlistValue | undefined): Record<string, PlistValue | undefined> => (typeof value === 'object' && !Array.isArray(value) ? value : {})
