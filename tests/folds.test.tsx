import { expect, test } from 'claude-code/testing'

import { findRanges } from '../hooks/highlight'
import { countMatches, leadTail, parse } from '../hooks/parse'

const REPLY = [
  '設定を直しました。',
  '',
  '原因は古いキャッシュでした。',
  '',
  '<details>',
  '<summary>補足</summary>',
  '',
  '- キャッシュの場所：`~/.cache/app`',
  '- コミット abc123 で消しました。',
  '',
  '</details>',
  '',
  'アプリを開き直してください。',
].join('\n')

const message = (text: string) =>
  ({
    plugin: 'reply-folds',
    component: 'AssistantMessage',
    requestId: 'm1',
    props: { text, isFirstOfReply: true },
  }) as const

const BESIDE = {
  plugin: 'reply-folds',
  component: 'BesidePrompt',
  props: { maxColumns: 20, floatRows: 5, floatColumns: 40, isWorking: false, view: {} },
} as const

const BAND = {
  plugin: 'reply-folds',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

// Stands for the app beneath the mod and counts each call. A reply with a
// fold must not reach it: the desktop app draws only the first piece handed
// to it and drops the rest, so the mod draws every piece itself.
const pieces: string[] = []
const appDrawsMarkdown = (on: Parameters<Parameters<typeof test>[1]>[1]) => {
  pieces.length = 0
  on('ui.render', { component: 'AssistantMessage' }, async ($, e) => {
    pieces.push(e.props.text)
    const { Markdown } = $.ui.resolve(e)
    return <Markdown text={e.props.text} />
  })
}

test('parse: the paragraph before a fold is its lead; the summary is dropped', () => {
  const parts = parse(REPLY)
  expect(parts.map(p => p.kind)).toEqual(['text', 'fold', 'text'])
  const fold = parts[1]
  if (fold?.kind !== 'fold') throw new Error('no fold')
  expect(fold.lead).toBe('原因は古いキャッシュでした。')
  expect(fold.body).toContain('コミット abc123')
  expect(fold.body).not.toContain('summary')
  expect(parts[0]).toEqual({ kind: 'text', text: '設定を直しました。' })
})

test('parse: tags inside a code fence are left alone', () => {
  const text = ['例：', '', '```html', '<details>', 'x', '</details>', '```'].join('\n')
  expect(parse(text).every(p => p.kind === 'text')).toBe(true)
})

test('parse: a fold still streaming shows as text; a fold first has no lead', () => {
  expect(parse(['<details>', '', '途中まで'].join('\n'))).toEqual([{ kind: 'text', text: '途中まで' }])
  const done = parse(['<details>', '', '全部', '', '</details>'].join('\n'))
  expect(done).toEqual([{ kind: 'fold', index: 0, lead: '', body: '全部', startsOpen: false }])
})

test('parse: search ignores width and case', () => {
  expect(countMatches([REPLY], 'ＡＢＣ123')).toBe(1)
  expect(countMatches([REPLY], 'キャッシュの場所')).toBe(1)
  expect(countMatches([REPLY], '原因')).toBe(0) // the lead is not hidden, so it is not counted
})

test('findRanges: width and case ignored, indices in the original text', () => {
  expect(findRanges('コミット ABC123 です', 'abc123')).toEqual([[5, 11]])
  expect(findRanges('ａｂｃ と abc', 'ABC')).toEqual([[0, 3], [6, 9]])
  expect(findRanges('なし', 'abc')).toEqual([])
  expect(findRanges('なし', '  ')).toEqual([])
})

test('a reply with no fold is drawn by the engine', async $ => {
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...message('ふつうの返事です。'), surface })
    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    await ui.unmount()
  }
})

test('a fold starts closed, opens on a press, and closes again', async ($, on) => {
  appDrawsMarkdown(on)
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const openerKey = 'fold-0'
    const ui = await $.ui.mount({ ...message(REPLY), surface, requestId: `m-${surface}` })
    expect(await ui.find({ type: 'Markdown', text: /原因は古いキャッシュ/ })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: /abc123/ })).toBeUndefined()
    expect(await ui.find({ type: 'Markdown', text: /開き直して/ })).toBeDefined()

    await ui.press({ key: openerKey })
    expect(await ui.find({ type: 'Markdown', text: /abc123/ })).toBeDefined()

    await ui.press({ key: openerKey })
    expect(await ui.find({ type: 'Markdown', text: /abc123/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('the band opens matching folds and emptying it puts them back', async ($, on) => {
  on('session.messages', () => ({ value: [{ role: 'assistant', text: REPLY, toolUses: [] }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const icon = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const reply = await $.ui.mount({ ...message(REPLY), surface: 'desktop' })

  // Nothing above the prompt until the magnifier is clicked.
  expect(await band.find({ key: 'fold-search' })).toBeUndefined()
  expect(await icon.find({ type: 'Text', text: '🔎︎', in: 'fold-search-icon' })).toBeDefined()
  await icon.pointer({ type: 'down', x: 0, y: 0, button: 'left' })
  await icon.pointer({ type: 'up', x: 0, y: 0, button: 'left' })
  expect(await band.find({ key: 'fold-search' })).toBeDefined()
  await band.input({ key: 'fold-search', text: 'ABC123', kind: 'change' })
  // The opened fold is drawn with the word on a highlight, not as Markdown.
  expect(await reply.find({ type: 'Markdown', text: /abc123/ })).toBeUndefined()
  const hits = await reply.findAll({ type: 'Text', text: 'abc123' })
  expect(hits.some(t => t.text === 'abc123' && t.props.backgroundColor === 'warning')).toBe(true)
  expect(await reply.find({ type: 'Text', text: /キャッシュの場所/ })).toBeDefined()
  expect((await band.find({ type: 'Text', text: /件/ }))?.text).toBe('1件')

  await band.input({ key: 'fold-search', text: 'ない言葉', kind: 'change' })
  expect(await reply.find({ type: 'Markdown', text: /abc123/ })).toBeUndefined()
  expect((await band.find({ type: 'Text', text: /見つかりません/ }))?.text).toBe('見つかりません')

  await band.input({ key: 'fold-search', text: '', kind: 'change' })
  expect(await reply.find({ type: 'Markdown', text: /abc123/ })).toBeUndefined()

  // Closing the band with a word in it empties the search too.
  await band.input({ key: 'fold-search', text: 'abc123', kind: 'change' })
  expect((await reply.findAll({ type: 'Text', text: 'abc123' })).some(t => t.props.backgroundColor === 'warning')).toBe(true)
  await icon.pointer({ type: 'up', x: 0, y: 0, button: 'left' })
  expect(await band.find({ key: 'fold-search' })).toBeUndefined()
  expect(await reply.find({ type: 'Markdown', text: /abc123/ })).toBeUndefined()

  await icon.unmount()
  await band.unmount()
  await reply.unmount()
})

test('the band stays away until a reply holds a fold', async ($, on) => {
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'ふつう', toolUses: [] }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const icon = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
  expect(await icon.find({ key: 'fold-search-icon' })).toBeUndefined()
  await icon.unmount()
})

const MODEL = { model: 'claude-sonnet-5-5', promptModel: 'claude-sonnet-5-5', tools: [], outputStyle: null, traits: [] } as const

test('the writing rule is added where a surface draws, once, and not headless', async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'engine', scope: 'shared' as const }] }))
  const drawn = await $.prompt.compose({ ...MODEL, surfaces: ['desktop'] })
  const rules = drawn.sections.filter(s => s.id === 'reply-folds:rule')
  expect(rules.length).toBe(1)
  expect(rules[0]?.scope).toBe('session')
  expect(rules[0]?.text).toContain('<details>')
  expect(drawn.sections[drawn.sections.length - 1]?.id).toBe('reply-folds:rule')

  const headless = await $.prompt.compose({ ...MODEL, surfaces: [] })
  expect(headless.sections.some(s => s.id === 'reply-folds:rule')).toBe(false)
})

const kinds = (text: string) => parse(text).map(p => p.kind)
const allText = (text: string) =>
  parse(text)
    .map(p => (p.kind === 'text' ? p.text : `${p.lead}\n${p.body}`))
    .join('\n')

test('parse: a fold never closed is shown as text, tags dropped, nothing hidden', () => {
  const text = ['intro', '', '<details>', '', 'secret warning', '', 'more'].join('\n')
  expect(kinds(text)).toEqual(['text'])
  expect(allText(text)).toContain('secret warning')
  expect(allText(text)).toContain('more')
  expect(allText(text)).not.toContain('<details>')
})

test('parse: a fence left open inside a fold ends at the closing tag', () => {
  const text = ['p', '', '<details>', '```', 'code', '</details>', 'after text'].join('\n')
  const parts = parse(text)
  expect(parts.map(p => p.kind)).toEqual(['fold', 'text'])
  expect(parts[1]).toEqual({ kind: 'text', text: 'after text' })
})

test('parse: a closed fence inside a fold may show a closing tag as code', () => {
  const text = ['p', '', '<details>', '```html', '</details>', '```', '</details>', 'after'].join('\n')
  const parts = parse(text)
  expect(parts.map(p => p.kind)).toEqual(['fold', 'text'])
  const fold = parts[0]
  if (fold?.kind !== 'fold') throw new Error('no fold')
  expect(fold.body).toContain('</details>')
})

test('parse: <details open> starts open; a plain one starts closed', () => {
  const [a] = parse(['p', '', '<details open>', 'body', '</details>'].join('\n')).filter(p => p.kind === 'fold')
  const [b] = parse(['p', '', '<details>', 'body', '</details>'].join('\n')).filter(p => p.kind === 'fold')
  expect(a?.kind === 'fold' && a.startsOpen).toBe(true)
  expect(b?.kind === 'fold' && b.startsOpen).toBe(false)
})

test('parse: a summary over several lines is dropped', () => {
  const [f] = parse(['<details>', '<summary>', 'Title', '</summary>', 'body', '</details>'].join('\n'))
  expect(f?.kind === 'fold' && f.body).toBe('body')
})

test('parse: a blank line inside a code fence does not split the lead', () => {
  const text = ['before', '', '```', 'a', '', 'b', '```', '<details>', 'x', '</details>'].join('\n')
  const parts = parse(text)
  expect(parts.map(p => p.kind)).toEqual(['text', 'fold'])
  const fold = parts[1]
  expect(fold?.kind === 'fold' && fold.lead).toBe(['```', 'a', '', 'b', '```'].join('\n'))
})

test('parse: tags indented four spaces are code, not a fold', () => {
  const text = ['    <details>', '    code', '    </details>'].join('\n')
  expect(parse(text)).toEqual([{ kind: 'text', text }])
  // Four spaces in: indented code, not a fence, so the fold after it is found.
  const indented = ['    ```', '', 'q', '', '<details>', 'x', '</details>'].join('\n')
  expect(parse(indented).map(p => p.kind)).toEqual(['text', 'fold'])
})

test('parse: a fence line with words after it does not close the fence', () => {
  const text = ['```', '```js', '<details>', '```', '', 'p', '', '<details>', 'x', '</details>'].join('\n')
  expect(kinds(text)).toEqual(['text', 'fold'])
})

test('the writing rule is left out of a teammate prompt', async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'engine', scope: 'shared' as const }] }))
  const r = await $.prompt.compose({ ...MODEL, surfaces: ['desktop'], traits: ['teammate'] })
  expect(r.sections.some(s => s.id === 'reply-folds:rule')).toBe(false)
})

test('a fold written open starts open and closes on a press', async ($, on) => {
  appDrawsMarkdown(on)
  const text = ['p', '', '<details open>', '', 'ひらいた中身', '', '</details>'].join('\n')
  const ui = await $.ui.mount({ ...message(text), surface: 'terminal', requestId: 'm-open' })
  expect(await ui.find({ type: 'Markdown', text: /ひらいた中身/ })).toBeDefined()
  await ui.press({ key: 'fold-0' })
  expect(await ui.find({ type: 'Markdown', text: /ひらいた中身/ })).toBeUndefined()
  await ui.unmount()
})

test('leadTail: a lead ending in a list is split at its last item', () => {
  const lead = ['**見出し**', '1. a', '2. b', '   続き', '3. c'].join('\n')
  expect(leadTail(lead)).toEqual({ rest: ['**見出し**', '1. a', '2. b', '   続き'].join('\n'), last: '3. c' })
  expect(leadTail('ふつうの段落です。')).toEqual({ rest: '', last: 'ふつうの段落です。' })
  expect(leadTail(['- a', '', 'あとの段落'].join('\n'))).toEqual({ rest: '', last: ['- a', '', 'あとの段落'].join('\n') })
  const after = ['見出し', '- a', '- b', '', 'あとの段落'].join('\n')
  expect(leadTail(after)).toEqual({ rest: '', last: after })
  expect(leadTail(['```', '- x', '- y', '```'].join('\n')).rest).toBe('')
})

test('the chevron sits beside the last item of a list lead', async ($, on) => {
  appDrawsMarkdown(on)
  const text = ['**見出し**', '1. いち', '2. に', '', '<details>', '', '中身', '', '</details>'].join('\n')
  const ui = await $.ui.mount({ ...message(text), surface: 'terminal', requestId: 'm-list' })
  // The last item is drawn on its own, beside the chevron.
  expect(await ui.find({ type: 'Markdown', text: /^2\. に$/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /見出し[\s\S]*1\. いち/ })).toBeDefined()
  await ui.press({ key: 'fold-0' })
  expect(await ui.find({ type: 'Markdown', text: /中身/ })).toBeDefined()
  await ui.unmount()
})


test('a reply with a fold is drawn by the mod alone, every piece kept', async ($, on) => {
  appDrawsMarkdown(on)
  const text = ['まえ', '', '<details>', '', '中身', '', '</details>', '', 'あと'].join('\n')
  const ui = await $.ui.mount({ ...message(text), surface: 'desktop', requestId: 'm-app' })
  expect(await ui.find({ type: 'Markdown', text: /まえ/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /あと/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /中身/ })).toBeUndefined()
  await ui.press({ key: 'fold-0' })
  expect(await ui.find({ type: 'Markdown', text: /中身/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /あと/ })).toBeDefined()
  expect(pieces).toEqual([])
  await ui.unmount()
})

test('a reply opening with a fold shows the text after it', async ($, on) => {
  appDrawsMarkdown(on)
  const text = ['<details>', '', '中身', '', '</details>', '', 'あと'].join('\n')
  const ui = await $.ui.mount({ ...message(text), surface: 'desktop', requestId: 'm-first' })
  expect(await ui.find({ type: 'Markdown', text: /あと/ })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /中身/ })).toBeUndefined()
  await ui.press({ key: 'fold-0' })
  expect(await ui.find({ type: 'Markdown', text: /中身/ })).toBeDefined()
  expect(pieces).toEqual([])
  await ui.unmount()
})

test('a block never closed, alone in a reply, is drawn without its tags', async ($, on) => {
  appDrawsMarkdown(on)
  const text = ['原因です。', '', '<details>', '', '- a', '- b'].join('\n')
  const ui = await $.ui.mount({ ...message(text), surface: 'desktop', requestId: 'm-open-tag' })
  const shown = ['原因です。', '', '- a', '- b'].join('\n')
  expect(await ui.find({ type: 'Markdown', text: shown })).toBeDefined()
  expect(await ui.find({ type: 'Markdown', text: /details/ })).toBeUndefined()
  expect(pieces).toEqual([])
  await ui.unmount()
})

test('parse: a summary never closed is kept, and so is all after it', () => {
  const text = ['A', '', '<details>', '', 'B', '', '</details>', '', 'C', '', '<details>', '<summary>', 'x', '', 'D', '', '</details>', '', 'E'].join('\n')
  const all = allText(text)
  for (const word of ['A', 'B', 'C', 'x', 'D', 'E']) expect(all).toContain(word)
  // A later fold's </summary> does not close this one's.
  const later = ['C', '', '<details>', '<summary>', 'x', '', 'D', '', '</details>', '', 'E', '', '<details>', '<summary>y</summary>', '', 'F', '', '</details>'].join('\n')
  for (const word of ['D', 'E', 'F']) expect(allText(later)).toContain(word)
  // A fold and its summary both left open: everything stays as text.
  const open = ['A', '', '<details>', '<summary>', 'x', '', 'D'].join('\n')
  for (const word of ['A', 'x', 'D']) expect(allText(open)).toContain(word)
})

test('parse: words after </summary> on its line stay in the body', () => {
  const [f] = parse(['A', '', '<details>', '<summary>', 'x', '</summary> 続き', '', 'D', '', '</details>'].join('\n')).filter(p => p.kind === 'fold')
  expect(f?.kind === 'fold' && f.body).toBe(['続き', '', 'D'].join('\n'))
})

test('parse: a summary in a nested fold is dropped too', () => {
  const text = ['x', '', '<details>', '', '<details>', '<summary>', 'foo', '</summary>', '', 'in', '', '</details>', '', 'out', '', '</details>'].join('\n')
  const [f] = parse(text).filter(p => p.kind === 'fold')
  expect(f?.kind === 'fold' && f.body).not.toContain('summary')
  expect(f?.kind === 'fold' && f.body).toContain('in')
})

test('parse: a fold with nothing inside is shown as text', () => {
  expect(parse(['x', '', '<details>', '</details>'].join('\n'))).toEqual([{ kind: 'text', text: 'x' }])
})

test('parse: a fence indented under a list item keeps its blank lines', () => {
  const text = ['10. step', '    ```', '    a', '', '    b', '    ```', '', '<details>', '', 'B', '', '</details>'].join('\n')
  const parts = parse(text)
  expect(parts.map(p => p.kind)).toEqual(['fold'])
  expect(parts[0]?.kind === 'fold' && parts[0].lead).toContain(['    a', '', '    b'].join('\n'))
})

test('leadTail: a nested item stays with its parent', () => {
  const lead = ['- a', '  - b1', '  - b2'].join('\n')
  expect(leadTail(lead)).toEqual({ rest: '', last: lead })
  const two = ['- a', '  - a1', '- b', '  - b1'].join('\n')
  expect(leadTail(two)).toEqual({ rest: ['- a', '  - a1'].join('\n'), last: ['- b', '  - b1'].join('\n') })
})

test('parse: a code block after a fold does not close a fence left open in it', () => {
  const fold = ['p', '', '<details>', '```', 'code', '</details>', '', 'after']
  const later = [...fold, '', '```sh', 'ls', '```']
  const parts = parse(later.join('\n'))
  expect(parts.map(p => p.kind)).toEqual(['fold', 'text'])
  expect(parts[0]?.kind === 'fold' && parts[0].body).toBe(['```', 'code'].join('\n'))
  expect(parts[1]?.kind === 'text' && parts[1].text).toContain('ls')
  // A later fold after that code block is found too.
  const twoFolds = [...later, '', 'q', '', '<details>', 'y', '</details>']
  expect(kinds(twoFolds.join('\n'))).toEqual(['fold', 'text', 'fold'])
})

test('parse: a closing tag shown as code stays code however many there are', () => {
  const text = ['p', '', '<details>', '```html', '</details>', '</details>', '```', '</details>', 'after'].join('\n')
  const parts = parse(text)
  expect(parts.map(p => p.kind)).toEqual(['fold', 'text'])
  expect(parts[0]?.kind === 'fold' && parts[0].body).toBe(['```html', '</details>', '</details>', '```'].join('\n'))
})

test('parse: many indented fence-like lines stay fast', () => {
  const text = Array.from({ length: 20000 }, () => '    ```js').join('\n')
  const start = performance.now()
  parse(text)
  expect(performance.now() - start).toBeLessThan(1000)
})
