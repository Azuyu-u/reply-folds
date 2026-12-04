// Splits a reply's markdown into plain parts and folds.
//
// A fold is a `<details>` ... `</details>` block whose tags stand on lines of
// their own (indented three spaces at most), outside code fences. Its
// `<summary>`, on one line or several, is dropped: the opener is a chevron in
// the margin, never a heading. The paragraph (or list) just before the block
// becomes the fold's lead, the text the chevron sits beside. `<details open>`
// starts open.
//
// Nothing is hidden by mistake: a block never closed (a reply still
// streaming, or a closing tag forgotten) or with nothing inside is shown as
// plain text, a `<summary>` never closed is kept as text, and a code fence
// left open inside a fold ends at the fold's closing tag.

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'fold'; index: number; lead: string; body: string; startsOpen: boolean }

const FENCE = /^\s*(`{3,}|~{3,})/
const SHALLOW = /^ {0,3}\S/
const OPEN = /^ {0,3}<details(\s[^>]*)?>\s*(<summary>.*<\/summary>\s*)?$/i
const OPEN_ATTR = /\sopen(\s|=|>|$)/i
const SUMMARY = /^ {0,3}<summary>.*<\/summary>\s*$/i
const SUMMARY_START = /^ {0,3}<summary>(?!.*<\/summary>)/i
const SUMMARY_END = /<\/summary>/i
const CLOSE = /^ {0,3}<\/details>\s*$/i
const TAG_LINE = /^ {0,3}<\/?details[\s>]/im

// The run of backticks or tildes a line starts with, if any, at any depth.
function fenceOf(line: string): string | null {
  return FENCE.exec(line)?.[1] ?? null
}

// Whether a line closes the fence that `open` started: the same character,
// at least as many, and nothing after it but spaces.
function closes(line: string, open: string): boolean {
  const f = fenceOf(line)
  return f !== null && f[0] === open[0] && f.length >= open.length && line.trim() === f
}

// Per fence character, the longest bare fence from each line to the end: a
// fence of length n closes at or after line k exactly when the value at k is
// n or more. Built once per array of lines, so asking line by line stays
// linear; scanning to the end for each line made long replies quadratic.
const closerTables = new WeakMap<readonly string[], Record<string, Int32Array>>()

function closerTable(lines: readonly string[]): Record<string, Int32Array> {
  const known = closerTables.get(lines)
  if (known !== undefined) return known
  const backtick = new Int32Array(lines.length + 1)
  const tilde = new Int32Array(lines.length + 1)
  for (let k = lines.length - 1; k >= 0; k--) {
    const l = lines[k] ?? ''
    const f = fenceOf(l)
    const n = f !== null && l.trim() === f ? f.length : 0
    backtick[k] = Math.max(backtick[k + 1] ?? 0, f?.[0] === '`' ? n : 0)
    tilde[k] = Math.max(tilde[k + 1] ?? 0, f?.[0] === '~' ? n : 0)
  }
  const table = { '`': backtick, '~': tilde }
  closerTables.set(lines, table)
  return table
}

// Whether any line from `from` on closes the fence `open`.
function closedLater(lines: readonly string[], from: number, open: string): boolean {
  if (from >= lines.length) return false
  return (closerTable(lines)[open[0] ?? '`']?.[from] ?? 0) >= open.length
}

// Whether the fence `open`, still open when a fold's closing tag stands at
// line `i`, runs on past that tag: a code example that shows the tag. It does
// when a later line closes it and the next fold tag after that line, outside
// any fence, is a closing tag (the fold's own end). Gives the closing line,
// or -1 when the fence was left open: the tag then ends it with the fold, and
// a closer further on belongs to some other code block.
function fenceRunsTo(lines: readonly string[], i: number, open: string): number {
  let close = i + 1
  while (close < lines.length && !closes(lines[close] ?? '', open)) close++
  if (close >= lines.length) return -1
  let fence: string | null = null
  for (let k = close + 1; k < lines.length; k++) {
    const l = lines[k] ?? ''
    if (fence !== null) {
      if (closes(l, fence)) fence = null
      continue
    }
    const m = opensAt(lines, k)
    if (m !== null) fence = m
    else if (OPEN.test(l)) return -1
    else if (CLOSE.test(l)) return close
  }
  return -1
}

// The fence line `k` opens, if any. Indented three spaces at most, it is a
// fence; deeper (a fence inside a list item), only where a later line closes
// it, so an indented code line that merely starts with backticks is not.
function opensAt(lines: readonly string[], k: number): string | null {
  const l = lines[k] ?? ''
  const m = fenceOf(l)
  if (m === null) return null
  return SHALLOW.test(l) || closedLater(lines, k + 1, m) ? m : null
}

// Splits plain lines at the last blank line outside a code fence: what comes
// before, and the block after it (the lead of a fold that follows).
function splitLead(lines: readonly string[]): { head: string; lead: string } {
  // Blank lines at the end belong to neither side.
  let end = lines.length
  while (end > 0 && (lines[end - 1] ?? '').trim() === '') end--
  const within = lines.slice(0, end)
  let fence: string | null = null
  let cut = -1
  for (let k = 0; k < end; k++) {
    const l = within[k] ?? ''
    if (fence !== null) {
      if (closes(l, fence)) fence = null
      continue
    }
    const m = opensAt(within, k)
    if (m !== null) fence = m
    else if (l.trim() === '') cut = k
  }
  const head = cut === -1 ? '' : lines.slice(0, cut).join('\n')
  const lead = lines.slice(cut + 1, end).join('\n').trim()
  return { head, lead }
}

// Skips a `<summary>` that starts at line `i`. One on a line of its own goes
// whole; one over several lines goes up to its `</summary>`, what follows
// that tag on its line staying as body. One never closed before the fold's
// end is kept: it is text, and dropping it would drop everything after it.
function skipSummary(lines: readonly string[], i: number, body: string[]): number {
  const l = lines[i] ?? ''
  if (SUMMARY.test(l)) return i + 1
  if (!SUMMARY_START.test(l)) return i
  for (let k = i + 1; k < lines.length; k++) {
    const m = lines[k] ?? ''
    if (CLOSE.test(m)) return i
    const end = SUMMARY_END.exec(m)
    if (end !== null) {
      const tail = m.slice(end.index + end[0].length).trim()
      if (tail !== '') body.push(tail)
      return k + 1
    }
  }
  return i
}

export function parse(markdown: string): Part[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const parts: Part[] = []
  let plain: string[] = []
  let fence: string | null = null
  let foldCount = 0

  const flushPlain = () => {
    const text = plain.join('\n')
    plain = []
    if (text.trim() !== '') parts.push({ kind: 'text', text })
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (fence !== null) {
      if (closes(line, fence)) fence = null
      plain.push(line)
      i++
      continue
    }
    const mark = opensAt(lines, i)
    if (mark !== null) {
      fence = mark
      plain.push(line)
      i++
      continue
    }
    if (!OPEN.test(line)) {
      plain.push(line)
      i++
      continue
    }

    // A fold opens here. Its lead is the last block of the plain text before it.
    const { head, lead } = splitLead(plain)
    plain = []
    const startsOpen = OPEN_ATTR.test(line.slice(0, line.indexOf('>') + 1))

    const body: string[] = []
    let inner: string | null = null
    // The line where the open fence is known to close, once a closing tag
    // inside it was found to be code; -1 when not yet asked.
    let innerRunsTo = -1
    let depth = 0
    let isClosed = false
    i = skipSummary(lines, i + 1, body)
    while (i < lines.length) {
      const l = lines[i] ?? ''
      if (inner !== null) {
        if (closes(l, inner)) {
          inner = null
          innerRunsTo = -1
        } else if (depth === 0 && CLOSE.test(l) && i > innerRunsTo && (innerRunsTo = fenceRunsTo(lines, i, inner)) === -1) {
          // A fence left open: the fold's closing tag ends it too.
          inner = null
          isClosed = true
          i++
          break
        }
        body.push(l)
        i++
        continue
      }
      const m = opensAt(lines, i)
      if (m !== null) {
        inner = m
        body.push(l)
      } else if (OPEN.test(l)) {
        depth++ // a nested fold is shown flat inside its parent
        i = skipSummary(lines, i + 1, body)
        continue
      } else if (CLOSE.test(l)) {
        if (depth === 0) {
          isClosed = true
          i++
          break
        }
        depth--
      } else {
        body.push(l)
      }
      i++
    }

    const inside = body.join('\n').trim()
    if (!isClosed || inside === '') {
      // Never closed, or nothing inside: shown as it is, without the tags.
      const text = [head, lead, inside].map(s => s.trim()).filter(s => s !== '').join('\n\n')
      if (text !== '') parts.push({ kind: 'text', text })
      continue
    }
    if (head.trim() !== '') parts.push({ kind: 'text', text: head })
    parts.push({ kind: 'fold', index: foldCount++, lead, body: inside, startsOpen })
  }
  flushPlain()
  return parts
}

// Whether a reply holds a `<details>` or `</details>` line, folded or not.
export function hasTagLine(markdown: string): boolean {
  return TAG_LINE.test(markdown)
}

const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])\s/

// Splits a lead whose last block is a list into what comes before the last
// item, and the last item: the chevron sits beside that item, right above
// where the fold opens. Only items as far out as the list's first one count,
// so a nested item stays with its parent. A lead that ends in anything else
// stays whole.
export function leadTail(lead: string): { rest: string; last: string } {
  const lines = lead.split('\n')
  let fence: string | null = null
  let at = -1
  let outer = -1
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k] ?? ''
    if (fence !== null) {
      if (closes(l, fence)) fence = null
      continue
    }
    const m = opensAt(lines, k)
    const item = ITEM.exec(l)
    if (m !== null) fence = m
    else if (item !== null) {
      const indent = item[1]?.length ?? 0
      if (outer === -1 || indent <= outer) {
        outer = indent
        at = k
      }
    } else if (!/^\s/.test(l) && l.trim() !== '') {
      at = -1 // a line of its own after the list
      outer = -1
    }
  }
  if (at <= 0) return { rest: '', last: lead }
  return { rest: lines.slice(0, at).join('\n').replace(/\s+$/, ''), last: lines.slice(at).join('\n') }
}

// Folding for search: width and case do not matter (Ａ = A = a).
export function norm(s: string): string {
  return s.normalize('NFKC').toLowerCase()
}

export function matches(body: string, query: string): boolean {
  const q = norm(query).trim()
  return q !== '' && norm(body).includes(q)
}

// How many folds across the given texts contain the query.
export function countMatches(texts: readonly string[], query: string): number {
  let n = 0
  for (const t of texts) {
    if (!t.includes('<details')) continue
    for (const p of parse(t)) if (p.kind === 'fold' && matches(p.body, query)) n++
  }
  return n
}

export function hasFold(text: string): boolean {
  return text.includes('<details') && parse(text).some(p => p.kind === 'fold')
}

// A short, steady name for a fold, from its body: the search band scrolls to
// the fold drawn under this name. Two folds with the same body share it.
export function foldKey(body: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `hit-${h.toString(16)}`
}

// The folds that contain the query, oldest first, by their names.
export function listHits(texts: readonly string[], query: string): string[] {
  const hits: string[] = []
  for (const t of texts) {
    if (!t.includes('<details')) continue
    for (const p of parse(t)) if (p.kind === 'fold' && matches(p.body, query)) hits.push(foldKey(p.body))
  }
  return hits
}
