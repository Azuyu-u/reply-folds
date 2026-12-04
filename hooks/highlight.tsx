import type { ElementTable, RenderElement } from 'claude-code'

import { norm } from './parse'

// Draws a fold's body with the search word on a highlight, for the folds the
// search band opened. The surfaces' Markdown has no highlight, so this draws
// the common markdown itself: paragraphs, list items, headings, code fences,
// inline code and bold. Links show their words; anything rarer shows as text.

const HIGHLIGHT = { backgroundColor: 'warning', color: 'inverseText' } as const

// The ranges of `text` (in its own indices) where the query occurs, matched
// with width and case ignored, as the search band matches.
export function findRanges(text: string, query: string): Array<[number, number]> {
  const q = norm(query).trim()
  if (q === '') return []
  let folded = ''
  const starts: number[] = [] // folded index -> original index
  let i = 0
  for (const ch of text) {
    const f = norm(ch)
    for (let k = 0; k < f.length; k++) starts.push(i)
    folded += f
    i += ch.length
  }
  starts.push(text.length)
  const ranges: Array<[number, number]> = []
  let at = folded.indexOf(q)
  while (at !== -1) {
    const from = starts[at] ?? text.length
    const end = at + q.length
    // Extend to the end of the original character the match ends in.
    let to = starts[end] ?? text.length
    if (to <= from) to = from + 1
    ranges.push([from, to])
    at = folded.indexOf(q, end)
  }
  return ranges
}

type Els = ElementTable

// One run of text with its matches highlighted.
function marked(T: Els['Text'], text: string, query: string, key: string, style: { mono?: boolean; bold?: boolean }) {
  const ranges = findRanges(text, query)
  if (ranges.length === 0) return [<T key={key} {...style}>{text}</T>]
  const out: RenderElement[] = []
  let pos = 0
  ranges.forEach(([from, to], n) => {
    if (from > pos) out.push(<T key={`${key}-${n}a`} {...style}>{text.slice(pos, from)}</T>)
    out.push(
      <T key={`${key}-${n}b`} {...style} {...HIGHLIGHT}>
        {text.slice(from, to)}
      </T>,
    )
    pos = to
  })
  if (pos < text.length) out.push(<T key={`${key}-end`} {...style}>{text.slice(pos)}</T>)
  return out
}

// A line's inline markdown: `code`, **bold**, [words](link).
function inline(T: Els['Text'], line: string, query: string, key: string) {
  const out: RenderElement[] = []
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\([^)]*\)/g
  let pos = 0
  let n = 0
  for (let m = re.exec(line); m !== null; m = re.exec(line)) {
    if (m.index > pos) out.push(...marked(T, line.slice(pos, m.index), query, `${key}-${n++}`, {}))
    if (m[1] !== undefined) out.push(...marked(T, m[1], query, `${key}-${n++}`, { mono: true }))
    else if (m[2] !== undefined) out.push(...marked(T, m[2], query, `${key}-${n++}`, { bold: true }))
    else if (m[3] !== undefined) out.push(...marked(T, m[3], query, `${key}-${n++}`, {}))
    pos = m.index + m[0].length
  }
  if (pos < line.length) out.push(...marked(T, line.slice(pos), query, `${key}-${n++}`, {}))
  return out
}

export function renderHighlighted(els: Els, body: string, query: string) {
  const { Box, Text } = els
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  const blocks: RenderElement[] = []
  let fence = false
  let para: string[] = []

  const flush = () => {
    if (para.length === 0) return
    const k = `p${blocks.length}`
    blocks.push(<Text key={k}>{inline(Text, para.join(' '), query, k)}</Text>)
    para = []
  }

  lines.forEach((line, n) => {
    const k = `l${n}`
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      flush()
      fence = !fence
      return
    }
    if (fence) {
      blocks.push(<Text key={k}>{marked(Text, line === '' ? ' ' : line, query, k, { mono: true })}</Text>)
      return
    }
    if (line.trim() === '') {
      flush()
      return
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (item) {
      flush()
      const depth = Math.floor((item[1] ?? '').replace(/\t/g, '  ').length / 2)
      const mark = /\d/.test(item[2] ?? '') ? (item[2] ?? '') : '•'
      blocks.push(
        <Box key={k} flexDirection="row" paddingLeft={depth * 2}>
          <Box width={mark.length + 1} flexShrink={0}>
            <Text>{mark}</Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text>{inline(Text, item[3] ?? '', query, k)}</Text>
          </Box>
        </Box>,
      )
      return
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      blocks.push(<Text key={k} bold>{inline(Text, heading[1] ?? '', query, k)}</Text>)
      return
    }
    para.push(line.trim())
  })
  flush()

  return <Box flexDirection="column">{blocks}</Box>
}
