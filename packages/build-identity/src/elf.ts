/**
 * The alignment of a native library's loadable segments, from its ELF header and program headers: what Google's
 * `check_elf_alignment.sh` reads with `objdump -p` (https://developer.android.com/guide/practices/page-sizes). A library
 * works with 16 KB memory pages when every PT_LOAD segment is aligned to 2^14 bytes or more.
 *
 *   ELF header   e_ident[4] class (1: 32-bit, 2: 64-bit), e_ident[5] data (1: little-endian, 2: big-endian)
 *                64-bit: e_phoff u64 @0x20, e_phentsize u16 @0x36, e_phnum u16 @0x38
 *                32-bit: e_phoff u32 @0x1c, e_phentsize u16 @0x2a, e_phnum u16 @0x2c
 *   Program hdr  p_type u32 @0; p_align u64 @0x30 (64-bit) or u32 @0x1c (32-bit). PT_LOAD = 1.
 *
 * The guide has the RELRO rule (PT_GNU_RELRO) beside it, a check of its own: when it shares a writable LOAD segment with
 * data after it, its end (p_vaddr + p_memsz) should be 16 KB aligned too.
 */

/** Bytes that hold either kind of ELF header. */
export const ELF_HEADER_SIZE = 64

/** What we read first: the header and, in the libraries linkers write, the program headers right after it. */
export const ELF_PROBE_SIZE = 4096

/** 16 KB pages: the alignment every loadable segment needs. */
export const PAGE_16KB = 16384

/** The furthest we read into a library for its program headers (they sit right after the 64-byte header). */
const MAX_HEADERS_END = 64 * 1024

interface Layout {
  is64: boolean
  little: boolean
  phoff: number
  phentsize: number
  phnum: number
}

function layout(head: Uint8Array): Layout | null {
  if (head.length < ELF_HEADER_SIZE || head[0] !== 0x7f || head[1] !== 0x45 || head[2] !== 0x4c || head[3] !== 0x46) return null
  const is64 = head[4] === 2
  if (!is64 && head[4] !== 1) return null
  if (head[5] !== 1 && head[5] !== 2) return null
  const little = head[5] === 1
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const phoff = is64 ? Number(view.getBigUint64(0x20, little)) : view.getUint32(0x1c, little)
  const phentsize = view.getUint16(is64 ? 0x36 : 0x2a, little)
  const phnum = view.getUint16(is64 ? 0x38 : 0x2c, little)
  // 0xffff: the count is in the first section header instead, which no library we read needs.
  if (phnum === 0 || phnum === 0xffff || phentsize < (is64 ? 56 : 32)) return null
  return { is64, little, phoff, phentsize, phnum }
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

/**
 * Every program header: p_type @0 in both; 64-bit p_flags @4, p_vaddr @0x10, p_memsz @0x28, p_align @0x30; 32-bit
 * p_vaddr @8, p_memsz @0x14, p_flags @0x18, p_align @0x1c. Null when it isn't an ELF file we can read.
 */
function segments(bytes: Uint8Array): Segment[] | null {
  const l = layout(bytes)
  const end = programHeadersEnd(bytes)
  if (!l || end === null || end > bytes.length) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (at: number) => (l.is64 ? Number(view.getBigUint64(at, l.little)) : view.getUint32(at, l.little))
  const out: Segment[] = []
  for (let i = 0; i < l.phnum; i++) {
    const at = l.phoff + i * l.phentsize
    const segment = l.is64
      ? { type: view.getUint32(at, l.little), flags: view.getUint32(at + 4, l.little), vaddr: word(at + 0x10), memsz: word(at + 0x28), align: word(at + 0x30) }
      : { type: view.getUint32(at, l.little), flags: view.getUint32(at + 0x18, l.little), vaddr: word(at + 8), memsz: word(at + 0x14), align: word(at + 0x1c) }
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
