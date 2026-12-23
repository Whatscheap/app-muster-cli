/**
 * The alignment of a native library's loadable segments, from its ELF header and program headers: what Google's
 * `check_elf_alignment.sh` reads with `objdump -p` (https://developer.android.com/guide/practices/page-sizes). A library
 * works with 16 KB memory pages when every PT_LOAD segment is aligned to 2^14 bytes or more.
 *
 *   ELF header   e_ident[4] class (2: 64-bit), e_ident[5] data (1: little-endian), e_phoff u64 @0x20,
 *                e_phentsize u16 @0x36, e_phnum u16 @0x38
 *   Program hdr  p_type u32 @0 (PT_LOAD = 1), p_flags u32 @4, p_vaddr u64 @0x10, p_memsz u64 @0x28, p_align u64 @0x30
 *
 * Android's 64-bit libraries, the only ones this concerns, are all little-endian.
 *
 * The guide has the RELRO rule (PT_GNU_RELRO) beside it, a check of its own: when it shares a writable LOAD segment with
 * data after it, its end (p_vaddr + p_memsz) should be 16 KB aligned too.
 */

/** The ELF header's bytes. */
export const ELF_HEADER_SIZE = 64

/** What we read first: the header and, in the libraries linkers write, the program headers right after it. */
export const ELF_PROBE_SIZE = 4096

/** 16 KB pages: the alignment every loadable segment needs. */
export const PAGE_16KB = 16384

/** The furthest we read into a library for its program headers (they sit right after the 64-byte header). */
const MAX_HEADERS_END = 64 * 1024

interface Layout {
  phoff: number
  phentsize: number
  phnum: number
}

function layout(head: Uint8Array): Layout | null {
  if (head.length < ELF_HEADER_SIZE || head[0] !== 0x7f || head[1] !== 0x45 || head[2] !== 0x4c || head[3] !== 0x46) return null
  if (head[4] !== 2 || head[5] !== 1) return null
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const phoff = Number(view.getBigUint64(0x20, true))
  const phentsize = view.getUint16(0x36, true)
  const phnum = view.getUint16(0x38, true)
  // 0xffff: the count is in the first section header instead, which no library we read needs.
  if (phnum === 0 || phnum === 0xffff || phentsize < 56) return null
  return { phoff, phentsize, phnum }
}

/** How many bytes from the start hold the program headers; null when it isn't an ELF file we can read. */
export function programHeadersEnd(head: Uint8Array): number | null {
  const l = layout(head)
  if (!l) return null
  const end = l.phoff + l.phnum * l.phentsize
  return Number.isSafeInteger(end) && end <= MAX_HEADERS_END ? end : null
}

/** Program header types and flags the page-size checks read. */
const PT_LOAD = 1
const PT_GNU_RELRO = 0x6474e552
const PF_W = 2

interface Segment {
  type: number
  flags: number
  vaddr: number
  memsz: number
  align: number
}

/** Every program header; null when it isn't an ELF file we can read. */
function segments(bytes: Uint8Array): Segment[] | null {
  const l = layout(bytes)
  const end = programHeadersEnd(bytes)
  if (!l || end === null || end > bytes.length) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (at: number) => Number(view.getBigUint64(at, true))
  const out: Segment[] = []
  for (let i = 0; i < l.phnum; i++) {
    const at = l.phoff + i * l.phentsize
    const segment = { type: view.getUint32(at, true), flags: view.getUint32(at + 4, true), vaddr: word(at + 0x10), memsz: word(at + 0x28), align: word(at + 0x30) }
    if (![segment.vaddr, segment.memsz, segment.align, segment.vaddr + segment.memsz].every(Number.isSafeInteger)) return null
    out.push(segment)
  }
  return out
}

/** The smallest alignment of the loadable segments; null when it isn't an ELF file, or it has none. */
export function loadAlignment(bytes: Uint8Array): number | null {
  const loads = segments(bytes)?.filter((s) => s.type === PT_LOAD)
  return loads?.length ? Math.min(...loads.map((s) => s.align)) : null
}

/**
 * Whether a library loads on pages of `page` bytes: every PT_LOAD segment aligned to `page` or more. Null when it isn't
 * an ELF file we can read, or has no loads.
 */
export function fitsPages(bytes: Uint8Array, page = PAGE_16KB): boolean | null {
  const alignment = loadAlignment(bytes)
  return alignment === null ? null : alignment >= page
}

/**
 * Whether each PT_GNU_RELRO of a library ends on a page boundary, or fills the rest of its LOAD segment: the loader makes
 * the whole last page read-only, so writable data after it on that page would fault. Null when it can't be read, or a
 * RELRO is outside every load.
 */
export function relroFits(bytes: Uint8Array, page = PAGE_16KB): boolean | null {
  const all = segments(bytes)
  if (!all) return null
  for (const relro of all.filter((s) => s.type === PT_GNU_RELRO)) {
    const end = relro.vaddr + relro.memsz
    if (end % page === 0) continue
    const load = all.find((s) => s.type === PT_LOAD && s.vaddr <= relro.vaddr && relro.vaddr < s.vaddr + s.memsz)
    if (!load) return null
    if ((load.flags & PF_W) !== 0 && load.vaddr + load.memsz > end) return false
  }
  return true
}
