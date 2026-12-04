import { atom, memberOf, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { renderHighlighted } from './highlight'
import { hasFold, hasTagLine, leadTail, listHits, matches, parse } from './parse'
import { RULE, RULE_ID } from './rule'

const query = atom({ plugin: 'reply-folds', key: 'query' } as const, '')
const searchOpen = atom({ plugin: 'reply-folds', key: 'searchOpen' } as const, false)
const hasFolds = atom({ plugin: 'reply-folds', key: 'hasFolds' } as const, false)
const open = atom({ plugin: 'reply-folds', key: 'open' } as const, [] as readonly number[])

// The margin the chevron sits in, in cells.
const GUTTER = 2

// The chevron and the guide line are drawn as pictures where the surface has
// `Svg` (desktop, editor, phone): no font draws a downward › cleanly. A
// picture is an image and takes no press, so an invisible Button lies over it.
// The terminal has no Svg and keeps text and a bar border.
const INK = '#8b8b8b' // the dim text of the dark theme
const LINE = '#4a4a4a'
const chevron = (isOpen: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 12 12">` +
  `<path d="${isOpen ? 'M2.5 4.5 6 8l3.5-3.5' : 'M4.5 2.5 8 6l-3.5 3.5'}" fill="none" stroke="${INK}" ` +
  `stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
// Taller than any fold; the column it sits in clips it to the fold's height.
const GUIDE =
  `<svg xmlns="http://www.w3.org/2000/svg" width="2" height="4000">` +
  `<rect x="0.5" width="1" height="4000" fill="${LINE}"/></svg>`

// Opens or closes the search band. Closing also empties the search, so the
// folds go back to how the person left them.
async function toggleSearch($: EngineInterface) {
  if (await read($, searchOpen)) await update($, query, () => '')
  await update($, searchOpen, v => !v)
}

// Shows the band once any reply of the session holds a fold.
async function scanSession($: EngineInterface) {
  if (await read($, hasFolds)) return
  const rows = await $.session.messages()
  if ('deny' in rows) return
  if (rows.some(r => r.role === 'assistant' && hasFold(r.text))) {
    await update($, hasFolds, () => true)
  }
}

// The folds holding the query, oldest first.
async function hitsFor($: EngineInterface, q: string): Promise<string[]> {
  if (q.trim() === '') return []
  const rows = await $.session.messages()
  if ('deny' in rows) return []
  return listHits(
    rows.filter(r => r.role === 'assistant').map(r => r.text),
    q,
  )
}

export const register: Register = on => {
  // Tells Claude to wrap supplements in <details>, the only thing the mod
  // draws. Left out where nothing draws the conversation (`claude -p`, the
  // SDK), where the tags would reach a script as they are.
  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    if (e.surfaces.length === 0) return result
    // A teammate's reply goes to its lead, not to a screen that folds it.
    if (e.traits.includes('teammate')) return result
    if (result.sections.some(s => s.id === RULE_ID)) return result
    return { sections: [...result.sections, { id: RULE_ID, text: RULE, scope: 'session' as const }] }
  })

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await scanSession($)
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await scanSession($)
    return result
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const parts = parse(e.props.text)
    // With no fold and no tag line, the reply is the app's own. A tag line
    // with no fold (a block never closed) is drawn without its tags.
    if (!parts.some(p => p.kind === 'fold') && !hasTagLine(e.props.text)) return next(e)

    const els = $.ui.resolve(e)
    const { Box, Button, Markdown, Text } = els
    const Svg = e.surface === 'terminal' ? null : $.ui.resolve({ ...e, surface: e.surface }).Svg
    const mine = memberOf(open, e)
    const opened = await read($, mine)
    const q = await read($, query)
    // The terminal draws the guide as a bar border; the others as a picture.
    const isTerminal = e.surface === 'terminal'

    const toggle = (index: number) =>
      update($, mine, list => (list.includes(index) ? list.filter(n => n !== index) : [...list, index]))

    // Every piece is drawn with the mod's own Markdown. Handing pieces to the
    // app one by one (next() per piece) kept its Run buttons in tests, but the
    // desktop app draws only the first such piece and drops the rest.
    return (
      <Box flexDirection="column" gap="sm">
        {parts.map((p, n) => {
          if (p.kind === 'text') {
            return (
              <Box key={`t${n}`} flexDirection="row" alignItems="flex-start">
                <Box width={GUTTER} flexShrink={0} />
                <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                  <Markdown text={p.text} />
                </Box>
              </Box>
            )
          }
          const name = `fold-${p.index}`
          const isHit = matches(p.body, q)
          // A press flips the fold from how it starts (`<details open>` starts open).
          const isOpen = opened.includes(p.index) !== p.startsOpen || isHit
          const press = () => toggle(p.index)
          const opener =
            Svg === null ? (
              <Button key={name} plain onPress={press}>
                <Text dimColor>{isOpen ? 'v' : '›'}</Text>
              </Button>
            ) : (
              <Box position="relative" width={GUTTER} flexShrink={0}>
                <Svg source={chevron(isOpen)} alt={isOpen ? '補足を閉じる' : '補足を開く'} width={14} height={14} />
                {/* Clipped to the margin, so the Button's hover color stays out of the text. */}
                <Box position="absolute" top={0} left={0} width={GUTTER} overflow="hidden">
                  <Button key={name} plain onPress={press}>
                    {/* An em space: invisible even where a color is not applied. */}
                    <Text>{' '}</Text>
                  </Button>
                </Box>
              </Box>
            )
          // In a lead ending in a list, the chevron sits by the last item.
          const { rest, last } = leadTail(p.lead)
          return (
            <Box key={`f${p.index}`} flexDirection="column" gap="sm">
              {/* No gap here: the last item stays as close as the items above it. */}
              <Box flexDirection="column">
                {rest === '' ? null : (
                  <Box flexDirection="row" alignItems="flex-start">
                    <Box width={GUTTER} flexShrink={0} />
                    <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                      <Markdown text={rest} />
                    </Box>
                  </Box>
                )}
                <Box flexDirection="row" alignItems="flex-start">
                  <Box width={GUTTER} flexShrink={0}>
                    {opener}
                  </Box>
                  <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                    {last === '' ? <Text dimColor>補足</Text> : <Markdown text={last} />}
                  </Box>
                </Box>
              </Box>
              {isOpen && p.body !== '' ? (
                <Box flexDirection="row" alignItems="stretch">
                  <Box width={GUTTER} flexShrink={0} position="relative" overflow="hidden">
                    {Svg === null ? null : (
                      <Box position="absolute" top={0} left={0}>
                        <Svg source={GUIDE} alt="" width={2} height={4000} />
                      </Box>
                    )}
                  </Box>
                  <Box
                    flexDirection="column"
                    flexGrow={1}
                    flexShrink={1}
                    paddingLeft={1}
                    {...(isTerminal ? { borderStyle: 'quote', borderDimColor: true } : {})}
                  >
                    {isHit ? renderHighlighted(els, p.body, q) : <Markdown text={p.body} />}
                  </Box>
                </Box>
              ) : null}
            </Box>
          )
        })}
      </Box>
    )
  })

  // The magnifier beside the message box, once any reply holds a fold.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'terminal') return next(e)
    if (e.props.maxColumns < 2 || !(await read($, hasFolds))) return next(e)
    const { Client } = $.ui.resolve({ ...e, surface: e.surface })
    const isOpen = await read($, searchOpen)
    return <Client key="fold-search-icon" module="./search-icon.ts" props={{ isOpen }} width={2} />
  })

  on('ui.message', async ($, e, next) => {
    if (e.element !== 'fold-search-icon') return next(e)
    const data = e.data as { toggle?: unknown } | null
    if (data !== null && typeof data === 'object' && data.toggle === true) await toggleSearch($)
    return {}
  })

  // The search band, only while the magnifier has opened it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, searchOpen))) return next(e)

    const { Box, Input, Text } = $.ui.resolve(e)
    const q = await read($, query)
    const count = (await hitsFor($, q)).length
    // Moving between hits is left to the app's Ctrl+F: the desktop does not
    // let a mod scroll the conversation ("transcript not scrollable here").
    const status = q.trim() === '' ? null : count === 0 ? '見つかりません' : `${count}件`

    return (
      <Box flexDirection="row" alignItems="center" gap="sm">
        <Box flexGrow={1} flexShrink={1}>
          <Input
            key="fold-search"
            placeholder="検索"
            value={q}
            autoFocus
            onInput={v => update($, query, () => v)}
            onSubmit={v => update($, query, () => v)}
          />
        </Box>
        {status === null ? null : <Text dimColor>{status}</Text>}
      </Box>
    )
  })
}
