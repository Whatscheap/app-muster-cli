import { utf8 } from './bytes.ts'
import { fail, LIMITS } from './errors.ts'

function bad(why: string): never {
  return fail('plist-invalid', `Info.plist (XML) ${why}.`)
}

type Token = { kind: 'open'; name: string; empty: boolean } | { kind: 'close'; name: string } | { kind: 'text'; value: string }

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (_, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#')) {
      const code = name.startsWith('#x') ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      if (!(code >= 0 && code <= 0x10ffff)) bad(`has a character reference "&${name};" out of range`)
      return String.fromCodePoint(code)
    }
    return ENTITIES[name] ?? bad(`uses the entity "&${name};"`)
  })
}

/** Tags and text of an XML document, skipping the declaration, comments and a DOCTYPE without an internal subset. */
function* tokens(text: string): Generator<Token> {
  let at = 0
  while (at < text.length) {
    const lt = text.indexOf('<', at)
    if (lt < 0) {
      yield { kind: 'text', value: decodeEntities(text.slice(at)) }
      return
    }
    if (lt > at) yield { kind: 'text', value: decodeEntities(text.slice(at, lt)) }
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4)
      if (end < 0) bad('has a comment that never ends')
      at = end + 3
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9)
      if (end < 0) bad('has a CDATA section that never ends')
      yield { kind: 'text', value: text.slice(lt + 9, end) }
      at = end + 3
    } else if (text.startsWith('<?', lt) || text.startsWith('<!', lt)) {
      const end = text.indexOf('>', lt + 2)
      if (end < 0) bad('has a declaration that never ends')
      if (text.slice(lt, end).includes('[')) bad('declares its own entities')
      at = end + 1
    } else {
      const end = text.indexOf('>', lt + 1)
      if (end < 0) bad('has a tag that never ends')
      const inner = text.slice(lt + 1, end)
      const match = /^(\/?)([A-Za-z_][\w.-]*)[^]*?(\/?)$/.exec(inner)
      if (!match) bad(`has a broken tag "<${inner.slice(0, 40)}>"`)
      const [, slash, name, empty] = match!
      yield slash ? { kind: 'close', name: name! } : { kind: 'open', name: name!, empty: empty === '/' }
      at = end + 1
    }
  }
}

const SCALARS = new Set(['string', 'integer', 'real', 'date', 'data'])

/**
 * The string values of `keys` in an XML plist's top dictionary. Values that are numbers are given as their text; any
 * other kind (dict, array, true, false) counts as missing and is skipped, up to `LIMITS.plistDepth` deep.
 */
export function readXmlPlist(bytes: Uint8Array, keys: readonly string[]): Record<string, string | undefined> {
  const stream = tokens(utf8(bytes))
  const next = (): Token => {
    const { done, value } = stream.next()
    return done ? bad('ends too early') : value
  }
  const nextTag = (): Token => {
    for (;;) {
      const token = next()
      if (token.kind !== 'text') return token
      if (token.value.trim() !== '') bad(`has stray text "${token.value.trim().slice(0, 40)}"`)
    }
  }
  /** Text up to the closing tag of `name`. */
  const textUntil = (name: string): string => {
    let value = ''
    for (;;) {
      const token = next()
      if (token.kind === 'text') value += token.value
      else if (token.kind === 'close' && token.name === name) return value
      else bad(`has a tag inside <${name}>`)
    }
  }
  /** Skips a value whose open tag was just read. */
  const skip = (open: Token & { kind: 'open' }): void => {
    if (open.empty) return
    let depth = 1
    while (depth > 0) {
      const token = next()
      if (token.kind === 'open' && !token.empty) depth++
      else if (token.kind === 'close') depth--
      if (depth > LIMITS.plistDepth) bad(`nests deeper than ${LIMITS.plistDepth}`)
    }
  }

  let open = nextTag()
  if (open.kind !== 'open' || open.name !== 'plist' || open.empty) bad('has no <plist> element')
  open = nextTag()
  if (open.kind !== 'open' || open.name !== 'dict') bad("doesn't start with a dictionary")
  const wanted = new Set(keys)
  const found: Record<string, string | undefined> = {}
  if ((open as { empty: boolean }).empty) return found
  for (;;) {
    const token = nextTag()
    if (token.kind === 'close' && token.name === 'dict') return found
    if (token.kind !== 'open' || token.name !== 'key' || token.empty) bad('has a dictionary entry without its <key>')
    const key = textUntil('key')
    const value = nextTag()
    if (value.kind !== 'open') bad(`has no value for "${key}"`)
    const valueOpen = value as Token & { kind: 'open' }
    if (SCALARS.has(valueOpen.name) && !valueOpen.empty) {
      const text = textUntil(valueOpen.name)
      if (wanted.has(key) && !(key in found)) found[key] = valueOpen.name === 'string' ? text : text.trim()
    } else {
      if (SCALARS.has(valueOpen.name) && wanted.has(key) && !(key in found)) found[key] = ''
      skip(valueOpen)
    }
  }
}
