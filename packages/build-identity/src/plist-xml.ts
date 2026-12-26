import { utf8 } from './bytes.ts'
import { fail } from './errors.ts'
import { MAX_DEPTH, type PlistValue, type Wanted } from './plist.ts'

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
 * The values of the wanted keys in an XML plist's top dictionary, the others skipped. A value that is a number, a date
 * or data is given as its text; true and false count as missing.
 */
export function readXmlPlist(bytes: Uint8Array, wanted: Wanted): Record<string, PlistValue | undefined> {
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
    }
  }

  /** A value whose open tag was just read. */
  const value = (open: Token & { kind: 'open' }, depth: number): PlistValue | undefined => {
    if (SCALARS.has(open.name)) {
      const text = open.empty ? '' : textUntil(open.name)
      return open.name === 'string' ? text : text.trim()
    }
    if (open.name !== 'array' && open.name !== 'dict') return void skip(open)
    if (depth > MAX_DEPTH) bad('nests too deep')
    if (open.name === 'dict') return open.empty ? {} : dictionary(() => true, depth)
    const items: PlistValue[] = []
    while (!open.empty) {
      const token = nextTag()
      if (token.kind === 'close') break
      if (token.kind === 'open') {
        const item = value(token, depth + 1)
        if (item !== undefined) items.push(item)
      }
    }
    return items
  }

  /** The entries of a dictionary whose open tag was just read, to its closing tag. */
  const dictionary = (takes: Wanted, depth: number): Record<string, PlistValue | undefined> => {
    const found: Record<string, PlistValue | undefined> = {}
    for (;;) {
      const token = nextTag()
      if (token.kind === 'close' && token.name === 'dict') return found
      if (token.kind !== 'open' || token.name !== 'key' || token.empty) bad('has a dictionary entry without its <key>')
      const key = textUntil('key')
      const open = nextTag()
      if (open.kind !== 'open') bad(`has no value for "${key}"`)
      if (takes(key)) found[key] = value(open as Token & { kind: 'open' }, depth + 1)
      else skip(open as Token & { kind: 'open' })
    }
  }

  let open = nextTag()
  if (open.kind !== 'open' || open.name !== 'plist' || open.empty) bad('has no <plist> element')
  open = nextTag()
  if (open.kind !== 'open' || open.name !== 'dict') bad("doesn't start with a dictionary")
  return (open as { empty: boolean }).empty ? {} : dictionary(wanted, 0)
}
