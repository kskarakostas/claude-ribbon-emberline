import { expect, test } from 'claude-code/testing'

import { agentRowsSvg, MAX_ROWS, modelName, ROW_GAP, ROW_H, ROWS_FOOT, SOFT, stateWord } from '../hooks/agents-art'
import { ACCENT, ERROR, MUTED, TEXT, USAGE_SCALE, WARN } from '../hooks/cache-art'
import { textPx } from '../hooks/plan-art'
import type { AgentRun } from '../types'

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: 'a1',
  description: 'Review the diff',
  model: 'claude-opus-5-5',
  status: 'running',
  startedAt: 0,
  runAt: 0,
  tokens: 0,
  costUsd: 0,
  ...over,
})
const many = (n: number, over: Partial<AgentRun> = {}): AgentRun[] => Array.from({ length: n }, (_, i) => run({ id: `a${i}`, ...over }))

const count = (source: string, cls: string): number => source.split(`class="${cls}"`).length - 1
/** What the drawing says in this class of text, with where it starts. */
const textsOf = (source: string, cls: string): { x: number; text: string }[] =>
  [...source.matchAll(new RegExp(`<text class="${cls}" x="([\\d.]+)"[^>]*>(.*?)</text>`, 'g'))].map(m => ({ x: Number(m[1]), text: m[2]! }))
const only = (source: string, cls: string): { x: number; text: string } => {
  const all = textsOf(source, cls)
  expect(all.length).toBe(1)
  return all[0]!
}
/** The part of the drawing from one row's rectangle to the next. */
const rowParts = (source: string): string[] => source.split(/(?=<rect class="row")/).slice(1).map(p => p.split('<rect class="rest"')[0]!)
const fillOf = (part: string, tag: string, cls: string): string => part.match(new RegExp(`<${tag} class="${cls}"[^>]*? fill="([^"]*)"`))![1]!

const LEFT = ['desc', 'model', 'state'] as const
/** Where what is drawn on the left ends, and where the time begins. */
const leftEnd = (source: string): number => Math.max(...LEFT.flatMap(c => textsOf(source, c)).map(t => t.x + textPx(t.text, 12)))
const timeStart = (source: string, w: number): number => w - 12 - textPx(only(source, 'time').text, 12)

test('a model reads as its name', async () => {
  for (const [id, name] of [
    ['claude-opus-5-5', 'Opus 5.5'],
    ['claude-opus-5', 'Opus 5'],
    ['claude-haiku-4-5-20251001', 'Haiku 4.5'],
    ['claude-fable-5-1', 'Fable 5.1'],
    ['claude-sonnet-5-5[1m]', 'Sonnet 5.5'],
    ['anthropic.claude-opus-4-8-v1:0', 'Opus 4.8'],
    ['claude-opus-4-7@20260101', 'Opus 4.7'],
    // A date straight after the major version is not a minor version.
    ['claude-opus-5-20260101', 'Opus 5'],
    ['claude-sonnet-4-20250514', 'Sonnet 4'],
    ['my-model', 'my-model'],
    ['', ''],
  ] as const) {
    expect(modelName(id)).toBe(name)
  }
})

test('a state reads as a word', async () => {
  expect(stateWord(run())).toBe('Starting')
  expect(stateWord(run({ tool: 'Bash' }))).toBe('Bash')
  expect(stateWord(run({ tool: 'mcp__dd72da63__getJiraIssue' }))).toBe('getJiraIssue')
  expect(stateWord(run({ tool: 'Bash', isWaiting: true }))).toBe('Needs approval')
  expect(stateWord(run({ status: 'failed', endedAt: 1 }))).toBe('Failed')
  expect(stateWord(run({ status: 'stopped', endedAt: 1 }))).toBe('Stopped')
  expect(stateWord(run({ status: 'done', endedAt: 1 }))).toBe('Done')
})

test('a run that has ended is read by how it ended, even if it still waits', async () => {
  const gone = run({ status: 'failed', isWaiting: true, endedAt: 1, tool: 'Bash' })
  expect(stateWord(gone)).toBe('Failed')
  const part = rowParts(agentRowsSvg([gone], 590, 5000).source)[0]!
  expect(fillOf(part, 'rect', 'row')).toBe(ERROR)
  expect(part).not.toContain(WARN)
})

test('one row per subagent up to three, then the rest', async () => {
  const three = agentRowsSvg(many(3), 590, 0).source
  expect(count(three, 'row')).toBe(3)
  expect(count(three, 'rest')).toBe(0)

  const twelve = agentRowsSvg(many(12), 590, 0).source
  expect(count(twelve, 'row')).toBe(MAX_ROWS)
  expect(count(twelve, 'rest')).toBe(1)
  expect(only(twelve, 'more').text).toBe('9 more')

  const five = agentRowsSvg([...many(3), run({ status: 'done', endedAt: 1 }), run({ status: 'done', endedAt: 1 })], 590, 0).source
  expect(only(five, 'more').text).toBe('2 more, 2 finished')

  expect(only(agentRowsSvg(many(4), 590, 0).source, 'more').text).toBe('1 more')
})

test('the rest counts what no longer runs, whichever way it ended', async () => {
  const hidden = [
    run({ status: 'done', endedAt: 1 }),
    run({ status: 'failed', endedAt: 1 }),
    run({ status: 'stopped', endedAt: 1 }),
    run({ status: 'done', isWaiting: true, endedAt: 1 }),
    run({ isWaiting: true }),
    run(),
  ]
  expect(only(agentRowsSvg([...many(3), ...hidden], 590, 0).source, 'more').text).toBe('6 more, 4 finished')
})

test('the rows are drawn in the order given', async () => {
  const rows = [run({ description: 'First', status: 'done', endedAt: 1 }), run({ description: 'Second', isWaiting: true }), run({ description: 'Third' })]
  expect(textsOf(agentRowsSvg(rows, 590, 0).source, 'desc').map(t => t.text)).toEqual(['First', 'Second', 'Third'])
})

test('the height follows the rows', async () => {
  expect(MAX_ROWS).toBe(3)
  expect(ROW_H).toBe(22)
  expect(ROW_GAP).toBe(3)
  // The room under them keeps them clear of the ribbon's button.
  expect(ROWS_FOOT).toBe(8)
  for (const [n, h] of [[1, 30], [2, 55], [3, 80], [4, 105], [12, 105]] as const) {
    const drawn = agentRowsSvg(many(n), 590, 0)
    expect(drawn.h).toBe(h)
    expect(drawn.w).toBe(590)
    expect(drawn.source).toContain(`width="590" height="${h}" viewBox="0 0 590 ${h}"`)
  }
})

test('each state has its colour', async () => {
  for (const [over, colour] of [
    [{}, ACCENT],
    [{ isWaiting: true }, WARN],
    [{ status: 'failed', endedAt: 1 }, ERROR],
    [{ status: 'stopped', endedAt: 1 }, MUTED],
    [{ status: 'done', endedAt: 1 }, USAGE_SCALE.green],
  ] as const) {
    const part = rowParts(agentRowsSvg([run(over)], 590, 0).source)[0]!
    expect(fillOf(part, 'rect', 'row')).toBe(colour)
    expect(fillOf(part, 'circle', 'dot')).toBe(colour)
    expect(fillOf(part, 'text', 'state')).toBe(colour)
  }
  // Side by side, each row keeps its own.
  const parts = rowParts(agentRowsSvg([run({ isWaiting: true }), run(), run({ status: 'failed', endedAt: 1 })], 590, 0).source)
  expect(parts.map(p => fillOf(p, 'rect', 'row'))).toEqual([WARN, ACCENT, ERROR])
})

test('a row is a faint tint across the width, its text in the main colour with the model muted and the time a lighter grey', async () => {
  const part = rowParts(agentRowsSvg([run()], 590, 5000).source)[0]!
  const rect = part.match(/^<rect[^>]*>/)![0]
  expect(Number(rect.match(/fill-opacity="([\d.]+)"/)![1])).toBeLessThan(0.3)
  expect(rect).toContain('width="590" height="22"')
  expect(rect).toMatch(/ rx="\d+"/)
  expect(fillOf(part, 'text', 'desc')).toBe(TEXT)
  expect(fillOf(part, 'text', 'model')).toBe(MUTED)
  expect(fillOf(part, 'text', 'time')).toBe(SOFT)
})

test('a long description is clipped and markup is escaped', async () => {
  const long = 'x'.repeat(200)
  const drawn = agentRowsSvg([run({ description: long })], 590, 0)
  const text = only(drawn.source, 'desc').text
  expect(text.endsWith('…')).toBe(true)
  expect(text.length).toBeLessThan(100)
  expect(drawn.source).not.toContain(long)
  // The alt is read aloud, so it carries the whole of it.
  expect(drawn.alt).toContain(long)

  const marked = agentRowsSvg([run({ description: 'a <b> & c' })], 590, 0).source
  expect(only(marked, 'desc').text).toBe('a &lt;b&gt; &amp; c')
  expect(marked).not.toContain('<b>')
})

test('the clip keeps whole letters and leaves no space before the dots', async () => {
  const emoji = only(agentRowsSvg([run({ description: '🙂'.repeat(100) })], 400, 0).source, 'desc').text
  expect(emoji.endsWith('…')).toBe(true)
  expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u)
  // Each width cuts the text at another place, some just after a space.
  for (let w = 400; w < 430; w++) {
    const text = only(agentRowsSvg([run({ description: 'a '.repeat(100) })], w, 0).source, 'desc').text
    expect(text.endsWith('…') && !text.endsWith(' …')).toBe(true)
  }
})

test('the time runs from this run, and stops when it ends', async () => {
  const time = (over: Partial<AgentRun>, now: number): string => only(agentRowsSvg([run(over)], 590, now).source, 'time').text
  expect(time({}, 120_000)).toBe('2m')
  expect(time({ status: 'done', endedAt: 60_000 }, 120_000)).toBe('1m')
  // A resumed run counts from its resume, not its first start.
  expect(time({ startedAt: 0, runAt: 100_000 }, 130_000)).toBe('30s')
  // A list stored before runAt existed counts from startedAt.
  expect(time({ runAt: undefined, startedAt: 0 }, 120_000)).toBe('2m')
  // A clock a moment behind the run's own start does not go negative.
  expect(time({ runAt: 5000 }, 4000)).toBe('0s')
})

test('the time ends 12 px from the right', async () => {
  for (const w of [400, 590, 1100]) {
    const t = agentRowsSvg([run()], w, 120_000).source.match(/<text class="time"[^>]*>/)![0]
    expect(t).toContain(`x="${w - 12}"`)
    expect(t).toContain('text-anchor="end"')
  }
})

test('the dot, the description, the model and the state word follow each other 12 px apart', async () => {
  const source = agentRowsSvg([run({ tool: 'Bash' })], 590, 0).source
  const [desc, model, state] = LEFT.map(c => only(source, c))
  expect(Math.abs(model!.x - (desc!.x + textPx(desc!.text, 12) + 12))).toBeLessThanOrEqual(0.02)
  expect(Math.abs(state!.x - (model!.x + textPx(model!.text, 12) + 12))).toBeLessThanOrEqual(0.02)
  const dot = source.match(/<circle class="dot"[^>]*>/)![0]
  expect(Number(dot.match(/ cx="([^"]*)"/)![1])).toBeLessThan(desc!.x)
})

test('nothing meets the time: a long tool or model name is clipped too', async () => {
  const tool = `mcp__server__${'a'.repeat(60)}`
  // A 60-character tool at 590 px: the tool is clipped, and a description of 23 letters is not.
  const wide = agentRowsSvg([run({ tool, description: 'Draft the release notes' })], 590, 120_000).source
  expect(only(wide, 'state').text.endsWith('…')).toBe(true)
  expect(only(wide, 'desc').text).toBe('Draft the release notes')
  expect(leftEnd(wide)).toBeLessThan(timeStart(wide, 590))

  // From 400 px up, however long all three names run, the description keeps room.
  const worst = run({ description: 'Check every claim in the migration guide against the code', model: 'my-own-fine-tuned-model-name', tool })
  for (const w of [400, 480, 590, 800, 1100]) {
    for (const over of [{}, { isWaiting: true }]) {
      const source = agentRowsSvg([{ ...worst, ...over }], w, 400 * 60_000).source
      expect(leftEnd(source)).toBeLessThan(timeStart(source, w))
      expect(textPx(only(source, 'desc').text, 12)).toBeGreaterThanOrEqual(100)
    }
  }
  // Ordinary names leave the description all it needs.
  const easy = agentRowsSvg([run({ description: 'Check every claim in the guide', tool: 'Bash' })], 400, 0).source
  expect(only(easy, 'desc').text).toBe('Check every claim in the guide')
  expect(only(easy, 'state').text).toBe('Bash')
})

test('a width too narrow for the words still never meets the time', async () => {
  for (const w of [60, 120, 200, 300]) {
    const source = agentRowsSvg([run({ tool: `mcp__s__${'a'.repeat(60)}`, description: 'x'.repeat(80) })], w, 0).source
    expect(leftEnd(source)).toBeLessThan(timeStart(source, w))
  }
})

test('it embeds no font', async () => {
  const { source } = agentRowsSvg(many(5), 590, 0)
  expect(source).not.toContain('@font-face')
  expect(source).not.toContain('data:')
  expect(source).not.toContain('<title>')
  expect(source.startsWith('<svg')).toBe(true)
  expect(source.endsWith('</svg>')).toBe(true)
})

test('the alt reads the rows out', async () => {
  const one = agentRowsSvg([run({ tool: 'Bash' })], 590, 120_000)
  expect(one.alt).toBe('Subagents: Review the diff, Opus 5.5, Bash, 2m')

  const rows = [run({ isWaiting: true }), run({ description: 'Second', model: 'claude-haiku-4-5-20251001' }), run({ description: 'Third', status: 'failed', endedAt: 60_000 })]
  expect(agentRowsSvg(rows, 590, 120_000).alt).toBe(
    'Subagents: Review the diff, Opus 5.5, Needs approval, 2m; Second, Haiku 4.5, Starting, 2m; Third, Opus 5.5, Failed, 1m',
  )

  const five = [...many(3), run({ status: 'done', endedAt: 1 }), run({ status: 'stopped', endedAt: 1 })]
  expect(agentRowsSvg(five, 590, 0).alt.endsWith('; 2 more, 2 finished')).toBe(true)
  expect(agentRowsSvg(many(12), 590, 0).alt.endsWith('; 9 more')).toBe(true)
})

test('a run with no description or model still draws its row, and leaves out what is not there', async () => {
  // The types promise strings; a list stored by another version, or an engine that breaks its word, may not hold them.
  const cast = (over: object) => run(over as Partial<AgentRun>)
  const bare = agentRowsSvg([cast({ description: undefined, model: undefined })], 590, 120_000)
  expect(count(bare.source, 'row')).toBe(1)
  expect(bare.source).not.toContain('undefined')
  expect(bare.alt).not.toContain('undefined')
  expect(bare.alt).toBe('Subagents: Starting, 2m')
  expect(count(bare.source, 'desc') + count(bare.source, 'model')).toBe(0)
  // The state word starts where the description does, with no gap kept for the two texts that are not there.
  expect(only(bare.source, 'state').x).toBe(only(agentRowsSvg([run()], 590, 0).source, 'desc').x)

  const noModel = agentRowsSvg([cast({ model: undefined })], 590, 0).source
  const [desc, state] = [only(noModel, 'desc'), only(noModel, 'state')]
  expect(Math.abs(state.x - (desc.x + textPx(desc.text, 12) + 12))).toBeLessThanOrEqual(0.02)
})

test('the same rows draw the same source', async () => {
  const rows = [run({ tool: 'Bash' }), run({ isWaiting: true })]
  expect(agentRowsSvg(rows, 590, 90_000).source).toBe(agentRowsSvg(rows, 590, 90_000).source)
})

const session = (over: Partial<AgentRun> = {}): AgentRun => run({ description: 'Library: fix the branch', model: 'Session', isSession: true, isWaiting: false, costUsd: null, ...over })

test('a session reads as working or needing you', async () => {
  expect(stateWord(session())).toBe('Working')
  expect(stateWord(session({ isWaiting: true }))).toBe('Needs you')
})

test("a session's row names itself one", async () => {
  for (const [isWaiting, word, colour] of [
    [false, 'Working', ACCENT],
    [true, 'Needs you', WARN],
  ] as const) {
    const { source } = agentRowsSvg([session({ isWaiting })], 900, 52_000)
    expect(only(source, 'desc').text).toBe('Library: fix the branch')
    expect(only(source, 'model').text).toBe('Session')
    expect(only(source, 'state').text).toBe(word)
    expect(only(source, 'time').text).toBe('52s')
    expect(fillOf(rowParts(source)[0]!, 'rect', 'row')).toBe(colour)
  }
})

test("a session's title is clipped and escaped", async () => {
  const long = agentRowsSvg([session({ description: 'x'.repeat(200) })], 600, 0).source
  expect(only(long, 'desc').text.endsWith('…')).toBe(true)
  expect(leftEnd(long)).toBeLessThanOrEqual(timeStart(long, 600))
  expect(only(agentRowsSvg([session({ description: 'a <b> & c\nd' })], 900, 0).source, 'desc').text).toBe('a &lt;b&gt; &amp; c d')
})

test('the alt says what runs', async () => {
  expect(agentRowsSvg([run()], 900, 0).alt).toBe('Subagents: Review the diff, Opus 5.5, Starting, 0s')
  expect(agentRowsSvg([session()], 900, 0).alt).toBe('Running: Library: fix the branch, Session, Working, 0s')
  // One among the hidden rows too.
  expect(agentRowsSvg([...many(3), session({ id: 's' })], 900, 0).alt.startsWith('Running: ')).toBe(true)
})

const LIST = { done: 3, total: 8, step: 4, label: 'Evaluation' }
const widthOf = (part: string, cls: string): number => Number(part.match(new RegExp(`<rect class="${cls}"[^>]*? width="([\\d.]+)"`))![1])
/** The words after the title, by their class, in the order they stand. */
const wordsOf = (source: string): string[] =>
  (['model', 'state', 'tail'] as const).flatMap(c => textsOf(source, c).map(t => ({ ...t, c }))).sort((a, b) => a.x - b.x).map(t => `${t.c}:${t.text}`)

test("a session's row fills to the share of its steps done", async () => {
  for (const [isWaiting, colour] of [[false, ACCENT], [true, WARN]] as const) {
    const { source } = agentRowsSvg([session({ isWaiting, progress: { list: LIST } })], 800, 0)
    expect(count(source, 'fill')).toBe(1)
    expect(widthOf(source, 'fill')).toBe(300)
    expect(fillOf(source, 'rect', 'fill')).toBe(colour)
    // Over the row and under its words.
    expect(source.indexOf('class="row"')).toBeLessThan(source.indexOf('class="fill"'))
    expect(source.indexOf('class="fill"')).toBeLessThan(source.indexOf('class="desc"'))
  }
  expect(widthOf(agentRowsSvg([session({ progress: { list: { ...LIST, done: 8 } } })], 800, 0).source, 'fill')).toBe(800)
  for (const progress of [undefined, { tool: 'Bash' }, { list: { ...LIST, done: 0 } }]) {
    expect(count(agentRowsSvg([session(progress ? { progress } : {})], 800, 0).source, 'fill')).toBe(0)
  }
})

test("a session's words", async () => {
  const words = (o: Partial<AgentRun>) => wordsOf(agentRowsSvg([session(o)], 900, 0).source)
  expect(words({ progress: { tool: 'Bash', list: LIST } })).toEqual(['state:4/8 Evaluation', 'tail:Bash'])
  expect(words({ progress: { tool: 'Bash', list: LIST }, isWaiting: true })).toEqual(['state:Needs you', 'tail:4/8 Evaluation'])
  expect(words({ progress: { tool: 'mcp__x__getIssue' } })).toEqual(['model:Session', 'state:Working', 'tail:getIssue'])
  expect(words({ progress: { tool: 'Bash' }, isWaiting: true })).toEqual(['model:Session', 'state:Needs you'])
  expect(words({})).toEqual(['model:Session', 'state:Working'])
  const { source } = agentRowsSvg([session({ progress: { tool: 'Bash', list: LIST } })], 900, 0)
  expect(fillOf(source, 'text', 'state')).toBe(ACCENT)
  expect(fillOf(source, 'text', 'tail')).toBe(SOFT)
})

test('the time is the same grey on every row, one that reads on a fill', async () => {
  const time = (r: AgentRun) => fillOf(agentRowsSvg([r], 900, 0).source, 'text', 'time')
  for (const done of [0, 3, 8]) expect(time(session({ progress: { list: { ...LIST, done } } }))).toBe(SOFT)
  expect(time(session())).toBe(SOFT)
  expect(time(run())).toBe(SOFT)
})

test("a subagent's row has no fill and no last word", async () => {
  const { source } = agentRowsSvg([run({ tool: 'Bash', progress: { tool: 'Read', list: LIST } })], 900, 0)
  expect(count(source, 'fill')).toBe(0)
  expect(wordsOf(source)).toEqual(['model:Opus 5.5', 'state:Bash'])
})

test("a session's words never meet the time", async () => {
  for (const w of [300, 600, 900]) {
    for (const n of [1, 40, 200]) {
      for (const isWaiting of [false, true]) {
        const progress = { tool: 'x'.repeat(n), list: { done: 9, total: 100, step: 100, label: 'W'.repeat(n) } }
        const { source } = agentRowsSvg([session({ description: 'A long title for a session '.repeat(4), isWaiting, progress })], w, 3_600_000)
        const end = Math.max(...(['desc', 'model', 'state', 'tail'] as const).flatMap(c => textsOf(source, c)).map(t => t.x + textPx(t.text, 12)))
        expect(end).toBeLessThanOrEqual(timeStart(source, w))
        // The title keeps its room, and the step shows.
        expect(textsOf(source, 'desc').length).toBe(1)
        expect(textsOf(source, 'state').length).toBe(1)
      }
    }
  }
})

test("a label's markup is escaped", async () => {
  const { source } = agentRowsSvg([session({ progress: { tool: 'a<b>', list: { ...LIST, label: '<i>&' } } })], 900, 0)
  expect(wordsOf(source)).toEqual(['state:4/8 &lt;i&gt;&amp;', 'tail:a&lt;b&gt;'])
})

test('the alt reads the step out', async () => {
  expect(agentRowsSvg([session({ progress: { tool: 'Bash', list: LIST } })], 900, 52_000).alt).toBe('Running: Library: fix the branch, 4/8 Evaluation, Bash, 52s')
})
