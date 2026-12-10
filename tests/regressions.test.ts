// Defects an independent review found, each pinned by a test that failed first.
import type { On, SessionRateLimit } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { cardSvg, fmtWhen, pricesSvg, ticksSvg, usageColour, USAGE_SCALE, WARN } from '../hooks/cache-art'
import { contextPanelSvg } from '../hooks/context-art'

import { applyPlan, etaMs } from '../hooks/plan'
import { runningLabel } from '../hooks/running'
import type { Plan } from '../types'

const NOW = Date.parse('2098-12-31T22:00:00Z')
const MIN = 60_000
const MODEL = 'claude-opus-5-5'
const UPDATE = 'mcp__ccd_turn__update_plan'
const ITEMS = [
  { content: 'Read the code', status: 'in_progress' },
  { content: 'Ship it', status: 'pending' },
]
const HIT = { input_tokens: 100_000, output_tokens: 500, cache_read_input_tokens: 300_000, cache_creation_input_tokens: 0 }
const TWO = [
  { kind: 'seven_day', percentUsed: 64, resetsAt: '2099-01-02T00:00:00Z' },
  { kind: 'five_hour', percentUsed: 18, resetsAt: '2099-01-01T01:00:00Z' },
]
const props = (isWorking: boolean, bodyColumns = 120) =>
  ({ hasSurvey: false, isCollapsed: false, isWorking, maxRows: 8, bodyColumns, scroll: { offset: 0, bodyRows: 8 }, view: {} }) as const

type Options = { tokens?: number; usage?: typeof HIT | null; rateLimits?: SessionRateLimit[]; cost?: number; categories?: object[]; hold?: Promise<void>; toolResult?: (e: { tool: string }) => object; agentId?: () => string | undefined; turnEnd?: Promise<void> }

let uses: object[] = []
const start = async ($: Engine, on: On, o: Options = {}) => {
  uses = []
  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  const sent: string[] = []
  const usage = o.usage === undefined ? HIT : o.usage
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'agents-panel' } }))
  on('session.cwd', () => ({ value: '/home/k/demo' }) as never)
  on('session.model', () => ({ value: MODEL }) as never)
  const asked: unknown[] = []
  on('session.usage', (_, e) => {
    asked.push(e?.breakdown)
    return {
      value: {
        startedAt: 0,
        context: { window: 1_000_000, tokens: o.tokens ?? 300_000, breakdown: e?.breakdown && o.categories ? { categories: o.categories } : undefined },
        rateLimits: o.rateLimits ?? [],
        cost: o.cost === undefined ? undefined : { usd: o.cost },
      },
    } as never
  })
  on('ui.notify', (_, e) => {
    sent.push(e.text)
    return { value: { isSent: true, channel: 'test' } } as never
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  const redraws: string[] = []
  on('ui.invalidate', (_, e) => {
    redraws.push(String(e))
    return { value: undefined } as never
  })
  const panes = new Set<string>()
  on('ui.panes', () => ({ value: [...panes].map(id => ({ id, title: '', isShown: true, isFocused: false, isPlaced: true })) }) as never)
  on('ui.open', (_, e) => {
    panes.add(e.id)
    return { value: { isPlaced: true } } as never
  })
  on('ui.close', (_, e) => {
    panes.delete(e.id)
    return { value: undefined } as never
  })
  on('tool.call', async (_, e) => {
    await o.hold
    return { result: o.toolResult?.(e) ?? {} } as never
  })
  on('classic.Stop', () => ({}) as never)
  on('classic.SubagentStop', () => ({}) as never)
  on('classic.SessionStart', () => ({}) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', async () => {
    await o.turnEnd
    return { text: '' } as never
  })
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: o.agentId ? o.agentId() : 'a1' }) as never)
  on('turn.step', async function* () {
    return {
      turnId: 't',
      index: 0,
      answer: '',
      toolUses: uses,
      stopReason: usage ? 'end_turn' : null,
      usage: usage ? { model: MODEL, ...usage } : null,
    } as never
  })
  await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/home/k/demo' })
  return { clock, sent, asked, panes, redraws }
}
const step = async ($: Engine, agentId?: string) => {
  const stream = ($.turn.step as (e: unknown) => AsyncIterable<unknown>)({ turnId: 't', index: 0, model: MODEL, messageCount: 1, agentId })
  for await (const _ of stream) void _
}
const say = async ($: Engine, input: object, agentId?: string) => {
  uses = [{ name: UPDATE, input }]
  await step($, agentId)
  uses = []
}
const end = ($: Engine, reason: string, agentId?: string, usage?: object) =>
  ($.turn.complete as (e: unknown) => Promise<unknown>)({ reason, answer: '', durationMs: 1000, isAborted: reason === 'aborted', turnId: 't', agentId, usage })
const turnStart = ($: Engine, agentId?: string) =>
  ($.turn.start as (e: unknown) => Promise<unknown>)({ turnId: 't', text: 'x', agentId })
const reply = async ($: Engine) => {
  await step($)
  await end($, 'answer', undefined, { model: MODEL, ...HIT })
}
const band = ($: Engine, isWorking = false, bodyColumns = 120) =>
  $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'AbovePrompt', props: props(isWorking, bodyColumns) })
/** What the helpers below read of a mount, on any surface. */
type Found = Pick<Mounted, 'find' | 'findAll'>
/** Whether the band shows this, as text or in the bar's alt. */
const planSeen = async (ui: Found, re: RegExp): Promise<boolean> =>
  (await ui.find({ type: 'Text', text: re })) !== undefined || (await ui.findAll({ type: 'Svg' })).some(s => re.test(String(s.props.alt)))
/** The plan bar's drawing, told from the tick bars by its steps' hover areas. */
const planBar = async (ui: Found) => (await ui.findAll({ type: 'Svg' })).find(s => String(s.props.source).includes('class="seg'))

// The app keeps its list until wrap_up or a new list; a woken turn sends only progress.
for (const reason of ['aborted', 'error', 'answer']) {
  test(`a turn that ends with ${reason} keeps the list for the next turn's progress`, async ($, on) => {
    await start($, on)
    await say($, { items: ITEMS, scope: 'first_task' })
    await end($, reason)
    await say($, { advance: true })

    const ui = await band($, true)
    expect(await planSeen(ui, /2\/2 · Ship it/)).toBe(true)
    expect(await planSeen(ui, /1 of 2 steps done/)).toBe(true)
    await ui.unmount()
  })
}

test('a list wrapped up stays done on later turns', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  uses = [{ name: 'mcp__ccd_turn__wrap_up', input: { recap: 'Done.' } }]
  await step($)
  uses = []
  await end($, 'answer')
  await say($, { advance: true })

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code|Ship it/)).toBe(false)
  await ui.unmount()
})

const submit = ($: Engine, extra: object = {}) =>
  ($.prompt.submit as (e: unknown) => Promise<unknown>)({ text: 'next', wait: false, origin: { kind: 'composer' }, ...extra })
const spawnOne = ($: Engine) =>
  ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', background: true })

// A typed prompt never ends the list, whatever its origin: the app's own turns come as the
// SDK host's, Remote Control as the bridge, and each kind keeps the list alike.
for (const kind of ['composer', 'sdk', 'bridge', 'slack-ping']) {
  test(`a prompt the person sends (${kind}) keeps the list, as the app does`, async ($, on) => {
    await start($, on)
    await say($, { items: ITEMS, scope: 'first_task' })
    await end($, 'aborted')
    await submit($, { origin: { kind } })
    await say($, { advance: true })

    const ui = await band($, true)
    expect(await planSeen(ui, /Ship it/)).toBe(true)
    await ui.unmount()
  })
}

const NOT_THE_PERSON = [
  ['a wake', { isMeta: true }],
  ['a slash command', { command: { name: 'keep-warm' } }],
  ['a finished agent\'s notification', { origin: { kind: 'task-notification' } }],
  ['a scheduled trigger', { origin: { kind: 'scheduled-trigger' } }],
] as const
for (const [what, extra] of NOT_THE_PERSON) {
  test(`${what} keeps the list: the person did not start a new request`, async ($, on) => {
    await start($, on)
    await say($, { items: ITEMS, scope: 'first_task' })
    await end($, 'answer')
    await submit($, extra)

    const ui = await band($, true)
    expect(await planSeen(ui, /Read the code/)).toBe(true)
    await ui.unmount()
  })
}

test('a prompt typed while subagents run keeps the list', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await spawnOne($)
  await end($, 'answer')
  await submit($)

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

test('a prompt typed while background work runs keeps the list', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await end($, 'answer')
  await ($.classic.Stop as (e: unknown) => Promise<unknown>)({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'Suite' }] })
  await submit($)

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

// Typed over a running turn, the prompt carries that turn's id; the band reads no id, since
// a typed prompt never ends the list, so this pins only that the list stays.
test('a prompt typed over a running turn keeps that turn\'s list', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await submit($, { turnId: 't' })

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

test('/clear drops the list: it is a new conversation', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await end($, 'answer')
  await ($.classic.SessionStart as (e: unknown) => Promise<unknown>)({ source: 'clear' })

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(false)
  await ui.unmount()
})

// The list now shows between turns in any case; what the running work still decides is the motion.
test('between turns the bar moves while subagents run, and stills when they end', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', background: true })
  await end($, 'answer')

  const ui = await band($, false)
  expect(String((await planBar(ui))?.props.source)).toContain('@keyframes')
  await end($, 'answer', 'a1')
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  expect(String((await planBar(ui))?.props.source)).not.toContain('@keyframes')
  await ui.unmount()
})

test('between turns the bar moves while background work runs', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await end($, 'answer')
  await ($.classic.Stop as (e: unknown) => Promise<unknown>)({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'Suite' }] })

  const ui = await band($, false)
  expect(String((await planBar(ui))?.props.source)).toContain('@keyframes')
  await ($.classic.Stop as (e: unknown) => Promise<unknown>)({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [] })
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  expect(String((await planBar(ui))?.props.source)).not.toContain('@keyframes')
  await ui.unmount()
})

test('a subagent ending its own turn leaves the main plan alone', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await end($, 'answer', 'a1')

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

test('a subagent update_plan does not replace the main plan', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { items: [{ content: 'Sub step', status: 'in_progress' }] }, 'a1')

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

test('a failed request does not turn a cold cache warm', async ($, on) => {
  const { clock } = await start($, on, { usage: null })
  // Seed a real exchange through turn.complete, then let the cache lapse.
  await end($, 'answer', undefined, { model: MODEL, ...HIT })
  await clock.advance(70 * MIN)
  await step($)
  await end($, 'error')

  const ui = await band($)
  // A cold cache opens its card, which takes the place of the inline chip.
  const alts = (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  expect(alts.some(alt => alt.startsWith('Cache cold.'))).toBe(true)
  await ui.unmount()
})

test('a subagent request does not restart the main cache clock', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await clock.advance(20 * MIN)
  await step($, 'a1')

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /^ 40m$/ })).toBeDefined()
  await ui.unmount()
})

test('the hit share counts uncached input', async ($, on) => {
  await start($, on)
  await reply($)

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /75% hit/ })).toBeDefined()
  await ui.unmount()
})

test('the countdown stays its usual colour outside the warning window', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await clock.advance(20 * MIN)

  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /^ 40m$/ }))?.props.color).not.toBe('#d0a85c')
  await ui.unmount()
})

test('warnings resume once a turn has ended', async ($, on) => {
  const { clock, sent } = await start($, on)
  await turnStart($)
  await reply($)

  await clock.advance(52 * MIN)
  expect(sent.length).toBe(1)
})

test('a subagent turn does not hold back a warning', async ($, on) => {
  const { clock, sent } = await start($, on)
  await reply($)
  await turnStart($, 'a1')

  await clock.advance(52 * MIN)
  expect(sent.length).toBe(1)
})

test('a cache already cold does not warn', async ($, on) => {
  const { clock, sent } = await start($, on)
  await reply($)
  await turnStart($)
  await clock.advance(65 * MIN)
  await end($, 'aborted')

  await clock.advance(MIN)
  expect(sent).toEqual([])
})

test('a resumed agent keeps its tokens and start time', async ($, on) => {
  const { clock } = await start($, on)
  const spawn = (resume?: object) =>
    $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'Verify', subagentType: 'general-purpose', resume } as never)
  await spawn()
  await step($, 'a1')
  await end($, 'answer', 'a1')
  await clock.settle()
  await spawn({ agentId: 'a1' })

  const ui = await $.ui.mount({
    plugin: 'emberline',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'emberline-agents',
    props: { title: 'Running', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect(await ui.find({ type: 'Text', text: /401k/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /▸/ })).toBeDefined()
  await ui.unmount()
})

test('the stacked layout still shows hit share and context fill', async ($, on) => {
  await start($, on)
  await reply($)

  const ui = await band($, false, 60)
  expect(await ui.find({ type: 'Text', text: /75% hit/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /300k · 30%/ })).toBeDefined()
  await ui.unmount()
})

test('the tight layout still shows context fill', async ($, on) => {
  await start($, on)
  await reply($)

  const ui = await band($, false, 36)
  expect(await ui.find({ type: 'Text', text: /300k · 30%/ })).toBeDefined()
  await ui.unmount()
})

test('a wide row with room puts tokens and fill beside the usage', async ($, on) => {
  await start($, on)
  await reply($)

  const ui = await band($, false, 140)
  expect(await ui.find({ type: 'Text', text: /^300k · 30%$/ })).toBeDefined()
  await ui.unmount()
})

test('a wide row short of room keeps tokens and drops the hit share first', async ($, on) => {
  await start($, on)
  await reply($)

  // The row needs about 71 cells at the measured widths, its hit share about 8 more; under 78 the band stacks whatever it needs.
  const ui = await band($, false, 78)
  expect(await ui.find({ type: 'Text', text: /^300k · 30%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /% hit/ })).toBeUndefined()
  await ui.unmount()
})

test('a wide row without room keeps the tokens and drops the extras', async ($, on) => {
  await start($, on, { rateLimits: TWO, categories: CATEGORIES })
  await reply($)

  // Two windows make the row about 101 cells; the hit share would take it past 109.
  const ui = await band($, false, 104)
  expect(await ui.find({ type: 'Text', text: /^300k · 30%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /% hit/ })).toBeUndefined()
  expect((await ui.findAll({ type: 'Svg' })).some(s => String(s.props.alt).startsWith('Context mix'))).toBe(false)
  expect(await ui.find({ key: 'cache-fold' })).toBeDefined()
  await ui.unmount()
})

test('a tightened row shows no hit share, colour bar or cost: those go before the row tightens', async ($, on) => {
  await start($, on, { rateLimits: TWO, categories: CATEGORIES, cost: 18.2 })
  await reply($)

  // The full row needs about 101 cells, tightened about 88; what tightening saves is not room for extras.
  const ui = await band($, false, 98)
  expect((await ui.findAll({ type: 'Svg' })).find(s => String(s.props.alt).startsWith('7D'))?.props.width).toBe(60)
  expect(await ui.find({ type: 'Text', text: /% hit/ })).toBeUndefined()
  expect((await ui.findAll({ type: 'Svg' })).some(s => String(s.props.alt).startsWith('Context mix'))).toBe(false)
  expect(await ui.find({ type: 'Text', text: /\$18/ })).toBeUndefined()
  await ui.unmount()
})

test('the estimate holds the steps still ahead once a step overruns', async () => {
  let p = applyPlan(null, { items: [...ITEMS, { content: 'Third', status: 'pending' }] }, 0)
  p = applyPlan(p, { advance: true }, 60_000)
  // Two steps left at a 60s median, 150s into the current one: one whole step remains.
  expect(etaMs(p, 210_000)).toBe(60_000)
})

test('the estimate uses the median, not the latest step', async () => {
  const items = [1, 2, 3, 4].map((n, i) => ({ content: `S${n}`, status: i ? 'pending' : 'in_progress' }))
  let p = applyPlan(null, { items }, 0)
  p = applyPlan(p, { advance: true }, 10_000)
  p = applyPlan(p, { advance: true }, 30_000)
  p = applyPlan(p, { advance: true }, 120_000)
  // Durations 10s, 20s, 90s: median 20s, one step left, none of it spent.
  expect(etaMs(p, 120_000)).toBe(20_000)
})

const CATEGORIES = [
  { name: 'Messages', tokens: 120_000, kind: 'used' },
  { name: 'System tools', tokens: 22_000, kind: 'used' },
  { name: 'Skills', tokens: 400, kind: 'used' },
  { name: 'Free space', tokens: 800_000, kind: 'free' },
  { name: 'MCP tools', tokens: 9000, kind: 'deferred' },
  { name: 'Agents', tokens: 0, kind: 'used' },
]
const tool = ($: Engine, name: string, agentId?: string) =>
  ($.tool.call as (e: unknown) => Promise<unknown>)({ tool: name, input: {}, agentId })

// Seen 2026-12-09 in a new session's long first turn: the size was drawn, the price was not.
test('the card prices the next message during a new session\'s first turn', async ($, on) => {
  await start($, on)
  await step($) // a reply, with the turn still running

  const ui = await band($, true)
  await ui.press({ key: 'cache-fold' })
  const card = (await ui.findAll({ type: 'Svg' })).find(s => String(s.props.alt).startsWith('Cache warm'))
  expect(String(card?.props.alt)).toContain('400k tokens cached')
  expect(String(card?.props.source)).toContain('>$0.08 next<')
  await ui.unmount()
})

test('the details draw what fills the context, counted without an API call', async ($, on) => {
  const { asked } = await start($, on, { categories: CATEGORIES })
  await reply($)

  const ui = await band($)
  const alts = async () => (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  expect((await alts()).some(a => a.startsWith('Context panel'))).toBe(false)

  await ui.press({ key: 'cache-fold' })
  const panel = (await alts()).find(a => a.startsWith('Context panel'))
  expect(panel).toBe('Context panel: Messages 120k, System tools 22k, Skills 400')
  expect(asked).toContain('summary')
  expect(asked).not.toContain('full')
  await ui.unmount()
})

const MIX = {
  window: 1_000_000,
  rows: [
    { name: 'Messages', tokens: 281_000 },
    { name: 'System tools', tokens: 30_000 },
    { name: 'Skills', tokens: 10_000 },
    { name: 'MCP server instructions', tokens: 1000 },
    { name: 'Agents', tokens: 900 },
  ],
}
const textsOf = (source: string) => [...source.matchAll(/<text[^>]*>([^<]*)</g)].map(m => m[1])

test('the panel folds categories under 1% into Other', async () => {
  const texts = textsOf(contextPanelSvg(MIX).source)
  expect(texts).toContain('Skills')
  expect(texts).not.toContain('MCP server instructions')
  expect(texts).not.toContain('Agents')
  expect(texts).toContain('Other')
  expect(texts).toContain('2k')
})

// The desktop draws a drawing that is not interactive as an image, and since 2026-12-08 shows its alt text
// instead when it embeds a font: the context panel keeps the system font.
test('the context panel embeds no font, and still sets its text in a sans', async () => {
  for (const part of ['header', 'table', undefined] as const) {
    const src = contextPanelSvg(MIX, part ? { part } : undefined).source
    expect(src).not.toContain('@font-face')
    expect(src).not.toContain('data:')
    expect(src).toContain('font-family:system-ui')
  }
  // The price strip draws only with the context table open, so it is checked here rather than on the band.
  const view = { mode: 'warm', idle: '1m', idleMin: 1, tokens: 358_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  for (const src of [pricesSvg(view).source, cardSvg(view).source]) {
    expect(src).not.toContain('@font-face')
    expect(src).not.toContain('data:')
    expect(src).toContain('font-family:system-ui')
  }
})

test('folded, the panel draws only its bar and total, a row high; the alt keeps every category', async () => {
  const folded = contextPanelSvg(MIX, { part: 'header' })
  const texts = textsOf(folded.source)
  expect(texts).toContain('CONTEXT')
  expect(texts).not.toContain('Messages')
  expect(folded.h).toBeLessThan(30)
  expect(folded.alt).toBe(contextPanelSvg(MIX).alt)
  expect(contextPanelSvg(MIX, { part: 'header', width: 690 }).w).toBe(690)
  // The table alone keeps the full width, so its cells match the whole panel's.
  const table = contextPanelSvg(MIX, { part: 'table' })
  expect(table.w).toBe(contextPanelSvg(MIX).w)
  expect(textsOf(table.source)).toContain('Messages')
  expect(textsOf(table.source)).not.toContain('CONTEXT')
})

test('the expanded view starts with the context folded; the triangle opens its table and folds it again', async ($, on) => {
  await start($, on, { categories: CATEGORIES })
  await reply($)
  const ui = await band($)
  await ui.press({ key: 'cache-fold' })
  const drawn = async () => (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.source)).join('')
  expect(textsOf(await drawn())).toContain('CONTEXT')
  expect(textsOf(await drawn())).not.toContain('Messages')
  expect((await ui.find({ key: 'context-fold' }))?.props.label).toBe('▸')

  await ui.press({ key: 'context-fold' })
  expect(textsOf(await drawn())).toContain('Messages')
  expect((await ui.find({ key: 'context-fold' }))?.props.label).toBe('▾')
  await ui.press({ key: 'context-fold' })
  expect(textsOf(await drawn())).not.toContain('Messages')
  await ui.unmount()
})

test('the panel draws no Other when every category shows', async () => {
  const texts = textsOf(contextPanelSvg({ window: 1000, rows: MIX.rows.slice(0, 3) }).source)
  expect(texts).not.toContain('Other')
})

test('the details are short enough to fit together', async () => {
  const card = cardSvg({ mode: 'warm', idle: '1m', idleMin: 1, tokens: 358_000, window: 1_000_000, mine: 'opus' })
  expect(contextPanelSvg(MIX).h + card.h).toBeLessThan(160)
  expect(card.w).toBe(611) // the settings column takes the rest of the slot
})

test('the details drawings set no height, so they take the height they are drawn at', async ($, on) => {
  await start($, on, { categories: CATEGORIES })
  await reply($)

  const ui = await band($)
  await ui.press({ key: 'cache-fold' })
  const big = (await ui.findAll({ type: 'Svg' })).filter(s => /^(Context panel|Cache)/.test(String(s.props.alt)))
  expect(big.length).toBe(2)
  expect(big.some(s => s.props.height !== undefined)).toBe(false)
  await ui.unmount()
})

test('the ribbon draws the context mix when there is room, and not when short of it', async ($, on) => {
  await start($, on, { categories: CATEGORIES })
  await reply($)
  const mix = async (columns: number) => {
    const ui = await band($, false, columns)
    const found = (await ui.findAll({ type: 'Svg' })).some(s => String(s.props.alt).startsWith('Context mix'))
    await ui.unmount()
    return found
  }
  expect(await mix(140)).toBe(true)
  expect(await mix(88)).toBe(false) // the mix needs about 91 cells, after the hit share
})

test('a plan update moves the row when the model asks, not when the tool runs', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { done: [1], start: 2 })

  const ui = await band($, true)
  expect(await planSeen(ui, /2\/2 · Ship it, 1 of 2 steps done/)).toBe(true)
  await ui.unmount()
})

const wrapUp = async ($: Engine) => {
  uses = [{ name: 'mcp__ccd_turn__wrap_up', input: { recap: 'Done.' } }]
  await step($)
  uses = []
}

test('finishing the turn ticks every step, as the app does', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await wrapUp($)

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code/)).toBe(false)
  expect(await planSeen(ui, /2 of 2 steps done/)).toBe(true)
  await ui.unmount()
})

// BrandGuard, 2026-12-09: a step handed to a side session, wrap_up while it runs, and the
// turn its report wakes advances to the last step. The app showed that step; the row was gone.
const HANDED_OFF = [
  { content: 'Write the brief', status: 'completed' },
  { content: 'Session fixes C1 to C4', status: 'in_progress', session: 'bg-code-fixes' },
  { content: 'Verify the branch, merge', status: 'pending' },
]

test('a step handed to a session survives the wrap_up, and the woken turn moves on from it', async ($, on) => {
  await start($, on)
  await say($, { items: HANDED_OFF, scope: 'continuation' })
  await wrapUp($)
  await end($, 'answer')
  await say($, { advance: true })

  const ui = await band($, true)
  expect(await planSeen(ui, /Verify the branch, merge/)).toBe(true)
  expect(await planSeen(ui, /2 of 3 steps done/)).toBe(true)
  await ui.unmount()
})

test('a session on a step not yet started does not hold the list at wrap_up', async ($, on) => {
  await start($, on)
  await say($, { items: [ITEMS[0], { ...ITEMS[1], session: 'later' }], scope: 'first_task' })
  await wrapUp($)

  const ui = await band($, true)
  expect(await planSeen(ui, /Read the code|Ship it/)).toBe(false)
  await ui.unmount()
})

test('a handed-off last step survives the wrap_up too', async ($, on) => {
  await start($, on)
  await say($, { items: HANDED_OFF.slice(0, 2), scope: 'continuation' })
  await wrapUp($)

  const ui = await band($, true)
  expect(await planSeen(ui, /Session fixes C1 to C4/)).toBe(true)
  expect(await planSeen(ui, /1 of 2 steps done/)).toBe(true)
  await ui.unmount()
})

test('once past the handed-off step, a prompt typed while nothing runs keeps the list', async ($, on) => {
  await start($, on)
  await say($, { items: HANDED_OFF, scope: 'continuation' })
  await say($, { advance: true })
  await end($, 'answer')
  await submit($)

  const ui = await band($, true)
  expect(await planSeen(ui, /Verify the branch, merge/)).toBe(true)
  await ui.unmount()
})

test('a prompt typed while a step waits on a session keeps the list', async ($, on) => {
  await start($, on)
  await say($, { items: HANDED_OFF, scope: 'continuation' })
  await wrapUp($)
  await end($, 'answer')
  await submit($)
  await say($, { advance: true })

  const ui = await band($, true)
  expect(await planSeen(ui, /Verify the branch, merge/)).toBe(true)
  await ui.unmount()
})

test('another tool with a plan-shaped input leaves the row alone', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  uses = [{ name: 'Read', input: { items: [{ content: 'Not a plan', status: 'in_progress' }] } }]
  await step($)
  uses = []

  const ui = await band($, true)
  expect(await planSeen(ui, /Not a plan/)).toBe(false)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

test('the mix fits before the cost does', async ($, on) => {
  await start($, on, { cost: 18.2, categories: CATEGORIES })
  await reply($)

  const ui = await band($, false, 103) // the mix fits from about 100 cells, the cost from about 107
  expect((await ui.findAll({ type: 'Svg' })).some(s => String(s.props.alt).startsWith('Context mix'))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /\$18/ })).toBeUndefined()
  await ui.unmount()
})

const stop = ($: Engine, tasks: object[]) =>
  ($.classic.Stop as (e: unknown) => Promise<unknown>)({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: tasks })
const SHELL = { id: 'b1', type: 'shell', status: 'running', description: 'Run the test suite', command: 'bun test' }

test('background work shows on the upper row until a turn ends without it', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await stop($, [SHELL, { id: 'a9', type: 'subagent', status: 'running', description: 'Review' }])
  await clock.advance(180_000)

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Run the test suite 3m/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Review/ })).toBeUndefined()

  await stop($, [SHELL])
  expect(await ui.find({ type: 'Text', text: /Run the test suite 3m/ })).toBeDefined()
  await stop($, [])
  expect(await ui.find({ type: 'Text', text: /Run the test suite/ })).toBeUndefined()
  await ui.unmount()
})

/** What a tool call returns when it sends work to the background, by tool. */
const BACKGROUNDED = (e: { tool: string }): object =>
  e.tool === 'Bash' ? { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' }
    : e.tool === 'Monitor' ? { taskId: 'm1', timeoutMs: 300_000 }
      : e.tool === 'TaskStop' ? { message: 'stopped', task_id: 'b1', task_type: 'shell' }
        : {}
const call = ($: Engine, e: object, agentId?: string) => ($.tool.call as (e: unknown) => Promise<unknown>)({ ...e, agentId })
const subagentStop = ($: Engine, tasks: object[]) =>
  ($.classic.SubagentStop as (e: unknown) => Promise<unknown>)({ hook_event_name: 'SubagentStop', stop_hook_active: false, agent_id: 'a1', agent_transcript_path: '', agent_type: 'general-purpose', background_tasks: tasks })

test('a shell sent to the background shows at once, and keeps its age when the turn ends', async ($, on) => {
  const { clock } = await start($, on, { toolResult: BACKGROUNDED })
  await reply($)
  await turnStart($)
  await call($, { tool: 'Bash', command: 'bun test', description: 'Run the test suite', run_in_background: true })
  await clock.advance(120_000)

  let ui = await band($, true)
  expect(await ui.find({ type: 'Text', text: /Run the test suite 2m/ })).toBeDefined()
  await ui.unmount()
  await stop($, [SHELL])
  await clock.advance(60_000)
  ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Run the test suite 3m/ })).toBeDefined()
  await stop($, [])
  expect(await ui.find({ type: 'Text', text: /Run the test suite/ })).toBeUndefined()
  await ui.unmount()
})

test('a monitor shows at once; a stopped task leaves at once', async ($, on) => {
  await start($, on, { toolResult: BACKGROUNDED })
  await reply($)
  await turnStart($)
  await call($, { tool: 'Monitor', description: 'Watch the deploy', timeout_ms: 300_000, command: 'tail -f log' })
  await call($, { tool: 'Bash', command: 'bun test', description: 'Run the test suite', run_in_background: true })

  const ui = await band($, true)
  expect(await ui.find({ type: 'Text', text: /Watch the deploy 0s/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Run the test suite 0s/ })).toBeDefined()
  await call($, { tool: 'TaskStop', task_id: 'b1' })
  expect(await ui.find({ type: 'Text', text: /Run the test suite/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Watch the deploy/ })).toBeDefined()
  await ui.unmount()
})

test('a shell that runs in the foreground, or a subagent\'s in the background, adds nothing live', async ($, on) => {
  await start($, on, { toolResult: e => (e as { agentId?: string }).agentId ? BACKGROUNDED(e) : {} })
  await reply($)
  await turnStart($)
  await call($, { tool: 'Bash', command: 'ls', description: 'List files' })
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose' })
  await call($, { tool: 'Bash', command: 'bun test', description: 'Run the test suite', run_in_background: true }, 'a1')

  const ui = await band($, true)
  expect(await ui.find({ type: 'Text', text: /List files|Run the test suite/ })).toBeUndefined()
  await ui.unmount()
})

test('where no stop list ever comes, a live entry ends with the turn; where one does, it stays', async ($, on) => {
  await start($, on, { toolResult: BACKGROUNDED })
  await reply($)
  await turnStart($)
  await call($, { tool: 'Bash', command: 'bun test', description: 'Run the test suite', run_in_background: true })
  await end($, 'answer')
  let ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Run the test suite/ })).toBeUndefined()
  await ui.unmount()

  await stop($, [])
  await turnStart($)
  await call($, { tool: 'Bash', command: 'bun test', description: 'Run the test suite', run_in_background: true })
  await end($, 'answer')
  ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Run the test suite/ })).toBeDefined()
  await ui.unmount()
})

test('a subagent ending refreshes the background list mid-turn', async ($, on) => {
  await start($, on)
  await reply($)
  await turnStart($)
  await subagentStop($, [SHELL])

  const ui = await band($, true)
  expect(await ui.find({ type: 'Text', text: /Run the test suite 0s/ })).toBeDefined()
  await subagentStop($, [])
  expect(await ui.find({ type: 'Text', text: /Run the test suite/ })).toBeUndefined()
  await ui.unmount()
})

test('background work counts second on the Act button, and lights it', async ($, on) => {
  await start($, on, { rateLimits: TWO })
  await reply($)
  let ui = await band($)
  expect((await ui.find({ key: 'agents-toggle' }))?.text).toBe('Act 0·0')
  await ui.unmount()

  await stop($, [SHELL, { ...SHELL, id: 'b2', description: 'Lint' }])
  ui = await band($)
  const button = await ui.find({ key: 'agents-toggle' })
  expect(button?.text).toBe('Act 0·2') // subagents first, background tasks second
  expect(button?.props.label).toBe('Act 0·2')
  expect(button?.props.dimColor).toBe(false)
  await ui.unmount()

  // A tight row (from about 95 to 116 cells here) shortens it as it shortens the agent count; the label still names it.
  const tight = await band($, false, 104)
  expect((await tight.findAll({ type: 'Svg' })).find(s => String(s.props.alt).startsWith('7D'))?.props.width).toBe(60)
  expect((await tight.find({ key: 'agents-toggle' }))?.text).toBe('0·2')
  expect((await tight.find({ key: 'agents-toggle' }))?.props.label).toBe('0·2')
  await tight.unmount()
})

test('the Running panel lists background work with its kind and age, after the subagents', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await stop($, [SHELL, { id: 'm1', type: 'monitor', status: 'running', description: 'Watch the deploy' }])
  await clock.advance(120_000)

  const pane = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'Pane', requestId: 'emberline-agents', props: { title: 'Running', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } })
  expect(await pane.find({ text: /No subagents/ })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: 'Subagents' })).toBeUndefined() // a section shows only with rows
  expect(await pane.find({ type: 'Text', text: 'Background tasks · 2' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Run the test suite/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'shell · 2m' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'monitor · 2m' })).toBeDefined()
  await pane.unmount()
})

test('the Running panel heads subagents and background tasks apart, each with its count', async ($, on) => {
  await start($, on)
  await reply($)
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review the diff', subagentType: 'general-purpose', background: true })
  await stop($, [SHELL])

  const pane = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'Pane', requestId: 'emberline-agents', props: { title: 'Running', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } })
  const texts = (await pane.findAll({ type: 'Text' })).map(t => t.text)
  const at = (t: string) => texts.findIndex(x => x === t || x?.includes(t))
  expect(at('Subagents · 1')).toBeGreaterThan(-1)
  expect(at('Background tasks · 1')).toBeGreaterThan(at('Review the diff'))
  expect(at('Run the test suite')).toBeGreaterThan(at('Background tasks · 1'))
  await pane.unmount()
})

test('the Act button reads pressed while its panel is open, however the panel closes', async ($, on) => {
  const { panes, redraws } = await start($, on)
  await reply($)
  await stop($, [SHELL])
  // The app redraws on the invalidate each press sends; here a fresh mount reads the redraw.
  const pressed = async (press?: boolean) => {
    const ui = await band($)
    const before = redraws.length
    if (press) await ui.press({ key: 'agents-toggle' })
    if (press) expect(redraws.length).toBeGreaterThan(before) // the press asks for the redraw
    await ui.unmount()
    const again = await band($)
    const variant = (await again.find({ key: 'agents-toggle' }))?.props.variant
    await again.unmount()
    return variant
  }
  expect(await pressed()).toBeUndefined()
  expect(await pressed(true)).toBe('primary')
  expect(await pressed(true)).toBeUndefined()

  // Closed from the panel's own control: the button lets go too.
  expect(await pressed(true)).toBe('primary')
  panes.delete('emberline-agents') // as the engine's record reads after the person's close
  expect(await pressed()).toBeUndefined()
})

test('a narrow band draws the Act button as its counts alone', async ($, on) => {
  await start($, on, { rateLimits: TWO })
  for (const columns of [36, 53]) {
    const waiting = await band($, false, columns)
    expect((await waiting.find({ key: 'agents-toggle' }))?.text).toBe('0·0')
    await waiting.unmount()
  }
  await reply($)
  for (const columns of [36, 53]) {
    const ui = await band($, false, columns)
    expect((await ui.find({ key: 'agents-toggle' }))?.text).toBe('0·0')
    expect((await ui.find({ key: 'agents-toggle' }))?.props.label).toBe('0·0')
    await ui.unmount()
  }
})

test('a shell with no description shows its kind, not its command line', async ($, on) => {
  await start($, on)
  await reply($)
  await stop($, [{ id: 'b2', type: 'shell', status: 'running', description: '', command: 'F=/tmp/claude-1000/x; cd $F && npm run dev' }])

  const ui = await band($)
  expect((await ui.find({ type: 'Text', text: /^shell 0s$/ }))?.text).toBe('shell 0s')
  expect(await ui.find({ type: 'Text', text: /npm run dev|\/tmp/ })).toBeUndefined()
  await ui.unmount()
})

test('three or more background tasks fold into a count with the oldest age', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await stop($, [SHELL])
  await clock.advance(180_000)
  await stop($, [SHELL, { ...SHELL, id: 'b2', description: 'Lint' }, { ...SHELL, id: 'b3', description: 'Types' }])

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /^3 background, oldest 3m$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Lint|Types/ })).toBeUndefined()
  await ui.unmount()
})

test('a subagent call stays off the upper row; the agent count covers it', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await reply($)
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', background: true })
  calls.push(tool($, 'Bash', 'a1'))
  calls.push(tool($, 'mcp__dd72da63__getJiraIssue', 'a1'))
  await clock.advance(31_000)

  const ui = await band($, false, 60)
  expect(await ui.find({ type: 'Text', text: /^1 agent 31s$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Bash|getJiraIssue/ })).toBeUndefined()
  await ui.unmount()
  release()
  await Promise.all(calls)
})

test('a forked skill has no agent count, so its slow call still shows', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await reply($)
  calls.push(tool($, 'Bash', 'fork-1'))
  await clock.advance(31_000)

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /^Bash 31s$/ })).toBeDefined()
  await ui.unmount()
  release()
  await Promise.all(calls)
})

test('a row too narrow for one part and +N more still says how many more', () => {
  const runs = Array.from({ length: 8 }, (_, i) => ({ id: i, name: 'Bash', startedAt: NOW - 31_000 }))
  const text = runningLabel(runs, [], [], NOW, 16) ?? ''
  expect(text).toMatch(/ · \+7 more$/)
  expect(text.length).toBeLessThanOrEqual(16)
})

test('a lone part too long for the row clips, with no count of nothing more', () => {
  const text = runningLabel([], [], [{ id: 'b1', label: 'Run the full integration test suite', kind: 'shell', seenAt: NOW }], NOW, 20) ?? ''
  expect(text).toBe('Run the full integr…')
})

test('a row too narrow even for one clipped part and the count says how many run, within its width', () => {
  const runs = Array.from({ length: 11 }, (_, i) => ({ id: i, name: 'Bash', startedAt: NOW - 31_000 }))
  expect(runningLabel(runs, [], [], NOW, 12)).toBe('11 running')
})

test('the upper row stays on one line: what does not fit becomes +N more', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await reply($)
  for (let i = 0; i < 8; i++) calls.push(tool($, 'Bash'))
  await clock.advance(31_000)

  // 52 columns leave 50 for the row: four calls and +4 more take 51, so a cap of 52 would show.
  const ui = await band($, false, 52)
  const text = (await ui.find({ type: 'Text', text: /^Bash 31s/ }))?.text ?? ''
  expect(text).toBe('Bash 31s · Bash 31s · Bash 31s · +5 more')
  await ui.unmount()
  release()
  await Promise.all(calls)
})

test('beside a plan step the upper row takes at most a third of the band', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await say($, { items: ITEMS, scope: 'first_task' })
  for (let i = 0; i < 8; i++) calls.push(tool($, 'Bash'))
  await clock.advance(31_000)

  // The text row: under the drawn bar the label sits beside the step's title instead.
  const ui = await textBand($, true, 120)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  const text = (await ui.find({ type: 'Text', text: /^Bash 31s/ }))?.text ?? ''
  expect(text).toMatch(/\+\d more$/)
  expect(text.length).toBeLessThanOrEqual(40)
  await ui.unmount()
  release()
  await Promise.all(calls)
})

const LONG = [{ content: 'Settle every open detail the code seams leave, one by one, before the builders start', status: 'in_progress' }, ITEMS[1]]

// The terminal, which always draws the text row; a desktop band too narrow for the bar has its own tests.
const textBand = ($: Engine, isWorking = false, bodyColumns = 120) =>
  $.ui.mount({ plugin: 'emberline', surface: 'terminal', component: 'AbovePrompt', props: props(isWorking, bodyColumns) })

test('beside the upper row the plan step gives up its room, so the line does not wrap', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await say($, { items: LONG, scope: 'first_task' })
  for (let i = 0; i < 8; i++) calls.push(tool($, 'Bash'))
  await clock.advance(31_000)

  const ui = await textBand($, true, 120)
  const busy = (await ui.find({ type: 'Text', text: /^Bash 31s/ }))?.text ?? ''
  const step = (await ui.find({ type: 'Text', text: /^Settle/ }))?.text ?? ''
  expect(busy).not.toBe('')
  expect(step.trimEnd().length).toBeLessThanOrEqual(120 - 34 - busy.length - 5)
  await ui.unmount()
  release()
  await Promise.all(calls)
})

test('too narrow for both, the upper row moves under the plan step instead of wrapping', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await say($, { items: ITEMS, scope: 'first_task' })
  for (let i = 0; i < 8; i++) calls.push(tool($, 'Bash'))
  await clock.advance(31_000)

  const narrow = await textBand($, true, 60)
  expect(await narrow.find({ key: 'busy-row' })).toBeDefined()
  expect((await narrow.find({ type: 'Text', text: /^Bash 31s/ }))?.text).toMatch(/\+\d more$/)
  expect(await narrow.find({ type: 'Text', text: /Read the code/ })).toBeDefined()
  await narrow.unmount()
  const wide = await textBand($, true, 120)
  expect(await wide.find({ key: 'busy-row' })).toBeUndefined()
  await wide.unmount()
  release()
  await Promise.all(calls)
})

// A drawn cell is 7.85 px and drawn text 0.82 cells a character (register.tsx, DRAWN_PX and DRAWN_TEXT);
// the percentage's slot is 7 characters, whatever it reads: ` 100%` is five, but digits and % run wide.
const SLOT = 7 * 0.82
test('the running label sits beside the title, or under it on a narrow band, and the bar spans the band less the percentage', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  await say($, { items: ITEMS, scope: 'first_task' })
  for (let i = 0; i < 8; i++) calls.push(tool($, 'Bash'))
  await clock.advance(31_000)

  // 120 cells: the label takes the room that a short title leaves, here enough for all eight calls.
  const wide = await band($, true, 120)
  const busy = (await wide.find({ key: 'busy' }))?.text ?? ''
  expect(busy).toBe(Array(8).fill('Bash 31s').join(' · '))
  expect((await wide.find({ key: 'plan-title-row' }))?.text).toContain(busy)
  expect(await wide.find({ key: 'busy-row' })).toBeUndefined()
  expect(Math.abs(Number((await planBar(wide))?.props.width) - (120 - 2 - SLOT) * 7.85)).toBeLessThanOrEqual(1)
  await wide.unmount()
  // 34 cells: a third is under 12, so the label has a row of its own under the title's.
  const narrow = await band($, true, 34)
  expect((await narrow.find({ key: 'busy-row' }))?.text).toMatch(/^Bash 31s/)
  expect((await narrow.find({ key: 'plan-title-row' }))?.text).toBe('Read the code')
  expect(await planBar(narrow)).toBeDefined()
  expect(Math.abs(Number((await planBar(narrow))?.props.width) - (34 - 2 - SLOT) * 7.85)).toBeLessThanOrEqual(1)
  await narrow.unmount()
  release()
  await Promise.all(calls)
})

test('what runs takes the room that the title and the time left leave, and at least a third of the band', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const calls: Promise<unknown>[] = []
  const { clock } = await start($, on, { hold })
  const texts = async () => {
    const ui = await band($, true, 120)
    const [title, busy, eta] = await Promise.all(['plan-title', 'busy', 'plan-eta'].map(async key => (await ui.find({ key }))?.text ?? ''))
    await ui.unmount()
    return { title: title!, busy: busy!, eta: eta! }
  }
  const step = { content: 'Run the whole suite on both of the engines', status: 'pending' }
  await say($, { items: [ITEMS[0], step, LONG[0]].map((s, i) => ({ ...s, status: i === 0 ? 'in_progress' : 'pending' })), scope: 'first_task' })
  await clock.advance(5 * MIN)
  await say($, { advance: true })
  for (let i = 0; i < 12; i++) calls.push(tool($, 'Bash'))
  await clock.advance(31_000)

  const some = await texts()
  expect(some.title).toBe(step.content)
  expect(some.eta).toMatch(/^~\d+m left$/)
  expect(some.busy).toMatch(/\+\d more$/)
  expect(some.busy.length).toBeGreaterThan(40)
  // Two cells at the band's edges, and two between one text and the next.
  expect(some.title.length + some.busy.length + some.eta.length).toBeLessThanOrEqual(120 - 2 - 3 * 2)

  await say($, { advance: true })
  await clock.advance(2_000)
  const long = await texts()
  expect(long.title).toMatch(/^Settle every open detail.*…$/)
  expect(long.busy).toMatch(/\+\d more$/)
  expect(long.busy.length).toBeLessThanOrEqual(40)
  expect(long.busy.length).toBeGreaterThan(25)
  release()
  await Promise.all(calls)
})

test('no time left shows while neither the session nor a subagent works', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await clock.advance(5 * MIN)
  await say($, { advance: true })
  await clock.advance(2_000)
  const seen = async (isWorking: boolean) => {
    const found: boolean[] = []
    for (const mount of [band, textBand]) {
      const ui = await mount($, isWorking)
      found.push((await ui.find({ key: 'plan-eta' })) !== undefined || (await ui.find({ type: 'Text', text: /~\d+m left/ })) !== undefined)
      await ui.unmount()
    }
    return found
  }
  expect(await seen(true)).toEqual([true, true])
  expect(await seen(false)).toEqual([false, false])
  await spawnOne($)
  expect(await seen(false)).toEqual([true, true])
})

test('the title row holds the step, what runs and the time left', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await say($, { items: ITEMS, scope: 'first_task' })
  await clock.advance(5 * MIN)
  await say($, { advance: true })
  const call = tool($, 'Bash')
  await clock.advance(6_000)

  const ui = await band($, true, 120)
  expect((await ui.find({ key: 'plan-title' }))?.text).toBe('Ship it')
  expect((await ui.find({ key: 'busy' }))?.text).toMatch(/^Bash/)
  expect((await ui.find({ key: 'plan-eta' }))?.text).toMatch(/^~\d+m left$/)
  expect((await ui.find({ key: 'plan-pct' }))?.text).toBe(' 50%')
  expect((await ui.find({ key: 'plan-title-row' }))?.text).toMatch(/^Ship itBash 6s~5m left$/)
  expect(await ui.find({ key: 'busy-row' })).toBeUndefined()
  await ui.unmount()
  release()
  await call
})

test('a finished list keeps its title row', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await wrapUp($)

  const ui = await band($, false)
  expect((await ui.find({ key: 'plan-title' }))?.text).toBe('All 2 steps done')
  expect((await ui.find({ key: 'plan-pct' }))?.text).toBe(' 100%')
  await ui.unmount()
  await say($, { items: [ITEMS[0]], scope: 'new_task' })
  await wrapUp($)
  const one = await band($, false)
  expect((await one.find({ key: 'plan-title' }))?.text).toBe('All 1 step done')
  await one.unmount()
})

test('a long title is clipped beside a label', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await say($, { items: [{ content: 'Settle it '.repeat(20), status: 'in_progress' }, ITEMS[1]], scope: 'first_task' })
  const call = tool($, 'Bash')
  await clock.advance(6_000)

  const ui = await band($, true, 120)
  const title = (await ui.find({ key: 'plan-title' }))?.text ?? ''
  const busy = (await ui.find({ key: 'busy' }))?.text ?? ''
  expect(busy).toBe('Bash 6s')
  expect(title).toMatch(/^Settle.*…$/)
  expect(title.length).toBeLessThanOrEqual(120 - 2 - busy.length)
  await ui.unmount()
  release()
  await call
})

test('the slide plays once', async ($, on) => {
  const { clock, redraws } = await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { advance: true })

  const ui = await band($, true)
  const source = async () => String((await planBar(ui))?.props.source)
  expect(await source()).toContain('class="slide"')
  const before = redraws.length
  await clock.advance(1_000)
  expect(redraws.length).toBeGreaterThan(before)
  await ui.redraw() // start() answers the timer's invalidate, so the test draws in its place
  expect(await source()).not.toContain('class="slide"')
  await end($, 'answer')
  await ui.redraw()
  expect(await source()).toContain('class="seg"')
  expect(await source()).not.toContain('class="slide"')
  await ui.unmount()
})

// The turn's end stills the twinkle; inside the slide's second that would change the source and slide the bar again.
const MOVES = [
  ['a step finishing', ($: Engine) => say($, { advance: true })],
  ['wrap_up', ($: Engine) => wrapUp($)],
] as const
for (const [what, move] of MOVES) {
  test(`a turn ending right after ${what} does not replay the slide`, async ($, on) => {
    const { clock } = await start($, on)
    await say($, { items: ITEMS, scope: 'first_task' })
    await move($)
    const sourceOf = async (isWorking: boolean) => {
      const ui = await band($, isWorking)
      const source = String((await planBar(ui))?.props.source)
      await ui.unmount()
      return source
    }
    const before = await sourceOf(true)
    expect(before).toContain('class="slide"')
    await end($, 'answer')
    expect(await sourceOf(false)).toBe(before)
    await clock.advance(1_000)
    const after = await sourceOf(false)
    expect(after).toContain('class="seg"')
    expect(after).not.toContain('class="slide"')
    expect(after).not.toContain('@keyframes')
  })
}

// A title with a line break, or in full-width letters, must not take a second row and push the ribbon down.
test('the title keeps to one row', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })

  const ui = await band($, true)
  const title = await ui.find({ type: 'Text', text: /^Read the code$/ })
  expect(title?.props.maxLines).toBe(1)
  await ui.unmount()
})

test('the ribbon row is unchanged by the bar', async ($, on) => {
  await start($, on, { rateLimits: TWO as SessionRateLimit[] })
  await reply($)
  const rows = async () => {
    const texts: string[] = []
    // Wide, stacked and narrow.
    for (const columns of [140, 90, 40]) {
      const ui = await band($, false, columns)
      for (const key of ['row', 'cache']) texts.push((await ui.find({ key }))?.text ?? '')
      await ui.unmount()
    }
    return texts
  }
  const without = await rows()
  expect(without.filter(text => text.includes('64%')).length).toBe(3)
  await say($, { items: ITEMS, scope: 'first_task' })
  await reply($) // the same last reading as before, so only the list differs
  const ui = await band($, false)
  expect(await planBar(ui)).toBeDefined()
  await ui.unmount()
  expect(await rows()).toEqual(without)
})

// The label's age ticks (31s, then 1m): the bar above it must keep its width and drawing, or the frame reloads.
test('the bar keeps its width and drawing as the running label under it ages', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await say($, { items: ITEMS, scope: 'first_task' })
  const call = tool($, 'Bash')
  await clock.advance(31_000)

  const ui = await band($, true, 120)
  expect(await ui.find({ type: 'Text', text: /^Bash 31s$/ })).toBeDefined()
  expect(await ui.find({ key: 'busy' })).toBeDefined()
  const a = await planBar(ui)
  await clock.advance(30_000)
  await ui.redraw() // the tick at 60 s: start() answers its invalidate, so the test draws in its place
  expect(await ui.find({ type: 'Text', text: /^Bash 1m$/ })).toBeDefined()
  const b = await planBar(ui)
  expect(a).toBeDefined()
  expect(b?.props.width).toBe(a?.props.width)
  expect(b?.props.source).toBe(a?.props.source)
  await ui.unmount()
  release()
  await call
})

test('a running bar keeps its width when a label appears under it, and is as wide as a still one', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await say($, { items: ITEMS, scope: 'first_task' })

  const still = await band($, false, 120)
  const s = await planBar(still)
  await still.unmount()
  const ui = await band($, true, 120)
  expect(await ui.find({ type: 'Text', text: /^Bash/ })).toBeUndefined()
  const a = await planBar(ui)
  expect(a?.props.width).toBe(s?.props.width)
  const call = tool($, 'Bash')
  await clock.advance(31_000)
  await ui.redraw() // the tick, as above
  expect((await ui.find({ key: 'busy' }))?.text).toBe('Bash 31s')
  const b = await planBar(ui)
  expect(a).toBeDefined()
  expect(b?.props.width).toBe(a?.props.width)
  expect(b?.props.source).toBe(a?.props.source)
  await ui.unmount()
  release()
  await call
})

test('the ribbon shows the session cost when there is room', async ($, on) => {
  await start($, on, { cost: 18.2 })
  await reply($)

  const ui = await band($, false, 140)
  expect(await ui.find({ type: 'Text', text: /^ · \$18\.20$/ })).toBeDefined()
  await ui.unmount()
})

test('a short row drops the cost before anything else', async ($, on) => {
  await start($, on, { cost: 18.2 })
  await reply($)

  const ui = await band($, false, 95) // the cost needs about 99 cells
  expect(await ui.find({ type: 'Text', text: /\$18/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /% hit/ })).toBeDefined()
  await ui.unmount()
})

test('a slow connector call shows on the upper row, even between turns', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await reply($)

  const call = tool($, 'mcp__dd72da63__getJiraIssue')
  await clock.advance(31_000)
  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /getJiraIssue 31s/ })).toBeDefined()

  release()
  await call
  expect(await ui.find({ type: 'Text', text: /getJiraIssue/ })).toBeUndefined()
  await ui.unmount()
})

test('a quick call and the app own tools stay off the upper row', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await reply($)

  const calls = [tool($, 'Bash'), tool($, 'mcp__ccd_turn__wrap_up'), tool($, 'Read')]
  await clock.advance(2000)
  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Bash/ })).toBeUndefined()
  await clock.advance(30_000)
  await ui.unmount()
  const later = await band($)
  expect(await later.find({ type: 'Text', text: /Bash 32s/ })).toBeDefined()
  expect(await later.find({ type: 'Text', text: /wrap_up/ })).toBeUndefined()
  expect(await later.find({ type: 'Text', text: /Read/ })).toBeUndefined()
  release()
  await Promise.all(calls)
  await later.unmount()
})

test('a call that fails still leaves the upper row', async ($, on) => {
  const hold = Promise.reject(new Error('boom'))
  hold.catch(() => {})
  const { clock } = await start($, on, { hold })
  await reply($)

  await tool($, 'Bash').catch(() => null)
  await clock.advance(31_000)
  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Bash/ })).toBeUndefined()
  await ui.unmount()
})

test('a main turn ending clears any tool row left behind', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await reply($)
  const call = tool($, 'Bash')
  await clock.advance(31_000)
  await end($, 'answer')

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Bash/ })).toBeUndefined()
  await ui.unmount()
  release() // a call still held as the test ends can fail the file
  await call
})

test('a failed first usage read still starts the band', async ($, on) => {
  const registered: string[] = []
  mock.store(on)
  mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => {
    throw new Error('not ready')
  })
  on('command.register', (_, e) => {
    registered.push(e.name)
    return { value: { command: e.name } }
  })
  await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/w' })
  expect(registered).toContain('keep-warm')
})

test('a category name cannot break the panel drawing', async () => {
  const { source } = contextPanelSvg({ window: 1000, rows: [{ name: 'Tools & <plugins>', tokens: 100 }] })
  expect(source).toContain('Tools &amp; &lt;plugins&gt;')
})

test('a long category name is cut before it reaches the figures', async () => {
  const texts = textsOf(contextPanelSvg({ window: 1000, rows: [{ name: 'Memory files (CLAUDE.md, rules and more)', tokens: 100 }] }).source)
  expect(texts.some(t => t?.startsWith('Memory files') && t.length <= 26)).toBe(true)
})

test('one minute left reads as one minute', async () => {
  const card = cardSvg({ mode: 'warm', idle: '59m', idleMin: 59, tokens: 1000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 })
  expect(card.alt).toContain('in 1 minute.')
})

test('the tokens stay on the ribbon at the width the app really uses, with agents running', async ($, on) => {
  await start($, on)
  await reply($)
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', background: true })

  const ui = await band($, false, 95)
  expect(await ui.find({ type: 'Text', text: /^300k · 30%$/ })).toBeDefined()
  await ui.unmount()
})

test('the Act button counts running subagents first, lit while they run and dimmed after', async ($, on) => {
  await start($, on)
  await reply($)
  const ui = await band($)
  expect((await ui.find({ key: 'agents-toggle' }))?.props.dimColor).toBe(true)

  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', background: true })
  expect((await ui.find({ key: 'agents-toggle' }))?.text).toBe('Act 1·0')
  expect((await ui.find({ key: 'agents-toggle' }))?.props.label).toBe('Act 1·0')
  expect((await ui.find({ key: 'agents-toggle' }))?.props.dimColor).toBe(false)

  await end($, 'answer', 'a1')
  const after = await ui.find({ key: 'agents-toggle' })
  expect(after?.text).toBe('Act 0·0')
  expect(after?.props.label).toBe('Act 0·0')
  expect(after?.props.dimColor).toBe(true)
  await ui.unmount()
})

test('the full ribbon shows from the first reply, before any turn has ended', async ($, on) => {
  await start($, on, { categories: CATEGORIES })
  await step($)

  const ui = await band($, true, 140)
  expect(await ui.find({ type: 'Text', text: /^400k · 40%$/ })).toBeDefined()
  expect(await ui.find({ key: 'warm-pick' })).toBeDefined()
  expect((await ui.findAll({ type: 'Svg' })).some(s => String(s.props.alt).startsWith('Context mix'))).toBe(true)
  await ui.unmount()
})

test('the token count follows each reply during a turn', async ($, on) => {
  await start($, on)
  await reply($)
  await step($)

  const ui = await band($, true)
  expect(await ui.find({ type: 'Text', text: /^400k · 40%$/ })).toBeDefined()
  await ui.unmount()
})

test('the sections sit left, the controls right, with roomy separators between sections', async ($, on) => {
  await start($, on, { rateLimits: [TWO[0]!] })
  await reply($)

  const ui = await band($, false, 140)
  expect((await ui.find({ key: 'row' }))?.props.justifyContent).toBeUndefined()
  expect(await ui.find({ key: 'grow' })).toBeDefined()
  for (const key of ['usage', 'context', 'inline', 'controls']) expect(await ui.find({ key })).toBeDefined()
  expect((await ui.findAll({ type: 'Text', text: /^  │  $/ })).length).toBe(2)
  await ui.unmount()
})

const litTicks = (source: string, colour: string) => source.split(`fill="${colour}"`).length - 1

test('a tick bar lights its share of the ticks', async () => {
  expect(ticksSvg(0, 100, '#fff').w).toBe(100)
  expect(litTicks(ticksSvg(50, 100, '#abc').source, '#abc')).toBe(10)
  expect(litTicks(ticksSvg(100, 100, '#abc').source, '#abc')).toBe(20)
  expect(litTicks(ticksSvg(0, 100, '#abc').source, '#abc')).toBe(0)
})

test('anything above zero lights at least one tick', async () => {
  expect(litTicks(ticksSvg(1, 100, '#abc').source, '#abc')).toBe(1)
})

test('usage and progress draw as tick bars in the app', async ($, on) => {
  await start($, on, { rateLimits: [TWO[0]!] })
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { done: [1], start: 2 })
  await reply($)
  await say($, { items: ITEMS, scope: 'first_task' })

  const ui = await band($, true)
  const alts = (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  expect(alts).toContain('7D 64% used')
  expect(alts).toContain('1/2 · Read the code, 0 of 2 steps done')
  expect(await ui.find({ type: 'Text', text: /●/ })).toBeUndefined()
  await ui.unmount()
})

test('the usage bar fills with what is used, beside the share used, in its colour', async ($, on) => {
  await start($, on, { rateLimits: [TWO[0]!] })
  await reply($)

  const ui = await band($)
  const usage = (await ui.findAll({ type: 'Svg' })).find(s => String(s.props.alt).startsWith('7D'))
  expect(litTicks(String(usage?.props.source), USAGE_SCALE.yellow)).toBe(13)
  const share = await ui.find({ type: 'Text', text: /^ 64%$/ })
  expect(share?.props.color).toBe(USAGE_SCALE.yellow)
  expect(await ui.find({ type: 'Text', text: /left|LOW/ })).toBeUndefined()
  await ui.unmount()
})

test('usage colours green, then yellow from 40%, orange from 70%, red from 85%', () => {
  expect(usageColour(0)).toBe(USAGE_SCALE.green)
  expect(usageColour(39.9)).toBe(USAGE_SCALE.green)
  expect(usageColour(40)).toBe(USAGE_SCALE.yellow)
  expect(usageColour(69.9)).toBe(USAGE_SCALE.yellow)
  expect(usageColour(70)).toBe(USAGE_SCALE.orange)
  expect(usageColour(84.9)).toBe(USAGE_SCALE.orange)
  expect(usageColour(85)).toBe(USAGE_SCALE.red)
  expect(usageColour(100)).toBe(USAGE_SCALE.red)
  expect(new Set(Object.values(USAGE_SCALE)).size).toBe(4)
})

test('a stacked window shows the share used in its colour, with no word after it', async ($, on) => {
  await start($, on, { rateLimits: [{ kind: 'seven_day', percentUsed: 91, resetsAt: '2099-01-02T00:00:00Z' }] })
  await reply($)

  const ui = await band($, false, 36)
  const share = await ui.find({ type: 'Text', text: /^91%$/ })
  expect(share?.props.color).toBe(USAGE_SCALE.red)
  expect(await ui.find({ type: 'Text', text: /left|LOW/ })).toBeUndefined()
  await ui.unmount()
})

test('the progress bar fills with the steps done', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { done: [1], start: 2 })

  const ui = await band($, true)
  const plan = (await ui.findAll({ type: 'Svg' })).find(s => s.props.alt === '2/2 · Ship it, 1 of 2 steps done')
  const fill = Number(String(plan?.props.source).match(/<rect class="fill"[^>]* width="([^"]*)"/)?.[1])
  expect(fill).toBe(Number(plan?.props.width) / 2)
  await ui.unmount()
})

test('the bar shows between turns while a list is open', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await end($, 'answer')

  const ui = await band($, false)
  expect(await planSeen(ui, /Read the code/)).toBe(true)
  await ui.unmount()
})

test('the finish shows, then leaves after 30 s', async ($, on) => {
  const { clock } = await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await wrapUp($)

  const ui = await band($, false)
  expect(await planSeen(ui, /Done · 2 steps in/)).toBe(true)
  await ui.unmount()
  await clock.advance(30_000)
  const later = await band($, false)
  expect(await planSeen(later, /Done/)).toBe(false)
  expect(await planSeen(later, /Read the code/)).toBe(false)
  await later.unmount()
  // The timer dropped the list itself, not only the drawing: a stray progress call finds none to reopen.
  await say($, { start: 1 })
  const after = await band($, false)
  expect(await planSeen(after, /Read the code/)).toBe(false)
  await after.unmount()
})

test('the finish timer leaves a list that replaced the finished one', async ($, on) => {
  const { clock } = await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await wrapUp($)
  await clock.advance(10_000)
  await say($, { items: [{ content: 'Next task', status: 'in_progress' }], scope: 'new_task' })
  await clock.advance(30_000)

  const ui = await band($, false)
  expect(await planSeen(ui, /Next task/)).toBe(true)
  await ui.unmount()
})

// A reload loses the finish timer and keeps the list: one finished long ago, as the render hides it.
const DONE_STEPS = ITEMS.map(s => ({ content: s.content, status: 'completed' as const }))
const STALE: Plan = { steps: DONE_STEPS, startedAt: NOW - 20 * MIN, stepStartedAt: NOW - 10 * MIN, durations: [10 * MIN, 10 * MIN], finishedAt: NOW - 10 * MIN }
/** A list held before a reload: the band reads it until the band first writes the list. */
const seedPlan = (on: On, value: unknown) => {
  let isHeld = true
  on('state.get', (_, e, next) => (isHeld && e.plugin === 'emberline' && e.key === 'plan' ? ({ value: { value, version: 0 } } as never) : next(e)))
  on('state.set', (_, e, next) => {
    if (e.plugin === 'emberline' && e.key === 'plan') isHeld = false
    return next(e)
  })
}

test('a finished list whose timer was lost is not reopened by a stray progress call', async ($, on) => {
  seedPlan(on, STALE)
  await start($, on)
  await say($, { start: 1 })
  await say($, { advance: true })
  const ui = await band($, false)
  expect(await planSeen(ui, /Read the code|Ship it|Done/)).toBe(false)
  await ui.unmount()
})

test('a continuation re-send after a lost timer starts a list of its own', async ($, on) => {
  seedPlan(on, STALE)
  const { clock } = await start($, on)
  await say($, { items: ITEMS, scope: 'continuation' })
  await clock.advance(2 * MIN)
  await say($, { advance: true })
  await say($, { advance: true })
  const ui = await band($, false)
  expect(await planSeen(ui, /^Done · 2 steps in 2m/)).toBe(true)
  await ui.unmount()
})

// A list stored by v1.8.7 has no startedAt: after a hot reload its finish times from its last step.
test('a finish stored without a start reads a time, as text and as the bar', async ($, on) => {
  const { startedAt: _, ...old } = { ...STALE, finishedAt: NOW, stepStartedAt: NOW - 5 * MIN }
  seedPlan(on, old)
  await start($, on)
  const text = await textBand($, false)
  expect((await text.find({ type: 'Text', text: /^✓ All 2 steps done in/ }))?.text).toBe('✓ All 2 steps done in 5m')
  await text.unmount()
  const drawn = await band($, false)
  expect(await planSeen(drawn, /^Done · 2 steps in 5m/)).toBe(true)
  await drawn.unmount()
})

// Finished 10 s in, so the timer fires at 40 s, between the 30-second ticks: only its own redraw can clear the mount.
test('an open band loses the finish when the timer fires', async ($, on) => {
  const { clock, redraws } = await start($, on)
  const ui = await band($, false)
  await say($, { items: ITEMS, scope: 'first_task' })
  await clock.advance(10_000)
  await wrapUp($)
  expect(await planSeen(ui, /Done · 2 steps in/)).toBe(true)
  await clock.advance(20_000) // the tick at 30 s: still inside the finish's 30 s
  expect(await planSeen(ui, /Done/)).toBe(true)
  const before = redraws.length
  await clock.advance(10_000)
  expect(redraws.length).toBeGreaterThan(before)
  expect(await planSeen(ui, /Done/)).toBe(false)
  await ui.unmount()
})

// The bar's source must not change as the estimate ticks, or the frame reloads and the dots start their twinkle again.
test('the bar keeps its width and drawing as the estimate changes length', async ($, on) => {
  const { clock } = await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await clock.advance(20 * MIN)
  await say($, { advance: true }) // one 20-minute step: the last step's estimate counts down from 20m
  await clock.advance(2_000) // past the slide, the one second the drawing depends on the clock

  const first = await band($, true)
  expect(await first.find({ type: 'Text', text: /^~20m left$/ })).toBeDefined()
  const a = await planBar(first)
  await first.unmount()
  await clock.advance(15 * MIN)
  const second = await band($, true)
  expect(await second.find({ type: 'Text', text: /^~5m left$/ })).toBeDefined()
  const b = await planBar(second)
  await second.unmount()
  expect(a).toBeDefined()
  expect(b?.props.width).toBe(a?.props.width)
  expect(b?.props.source).toBe(a?.props.source)
})

test('the bar is drawn interactive on the desktop', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })

  const desktop = await band($, true)
  expect((await planBar(desktop))?.props.isInteractive).toBe(true)
  // Interactive, it may carry Outfit; a drawing that is not interactive shows its alt text if it embeds a font.
  expect(String((await planBar(desktop))?.props.source)).toContain('@font-face')
  await desktop.unmount()
  const mobile = await $.ui.mount({ plugin: 'emberline', surface: 'mobile', component: 'AbovePrompt', props: props(true) })
  const bar = await planBar(mobile)
  expect(bar).toBeDefined()
  expect(bar?.props.isInteractive).toBeFalsy()
  expect(String(bar?.props.source)).not.toContain('@font-face')
  expect(String(bar?.props.source)).not.toContain('data:')
  await mobile.unmount()
})

test('the bar moves only while something runs', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })

  const working = await band($, true)
  expect(String((await planBar(working))?.props.source)).toContain('@keyframes')
  await working.unmount()
  const idle = await band($, false)
  expect(await planBar(idle)).toBeDefined()
  expect(String((await planBar(idle))?.props.source)).not.toContain('@keyframes')
  await idle.unmount()
  await spawnOne($)
  const crew = await band($, false)
  expect(String((await planBar(crew))?.props.source)).toContain('@keyframes')
  await crew.unmount()
})

test('a narrow band keeps the text row', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })

  const ui = await band($, true, 20)
  expect(await ui.find({ type: 'Text', text: /^Read the/ })).toBeDefined()
  expect(await planBar(ui)).toBeUndefined()
  await ui.unmount()
})

test('a list with more steps than the bar can split keeps the text row', async ($, on) => {
  await start($, on)
  const many = Array.from({ length: 100 }, (_, i) => ({ content: `Step ${i + 1}`, status: i === 0 ? 'in_progress' : 'pending' }))
  await say($, { items: many, scope: 'first_task' })

  // 29 cells give the bar 166 px, past the 160 px minimum: 100 steps would be 1.7 px each, under 2 px.
  const ui = await band($, true, 29)
  expect(await ui.find({ type: 'Text', text: /^Step 1/ })).toBeDefined()
  expect(await planBar(ui)).toBeUndefined()
  await ui.unmount()
  // 120 cells give 881 px: 8.8 px a step, so the bar draws.
  const wide = await band($, true, 120)
  expect(await planBar(wide)).toBeDefined()
  await wide.unmount()
})

test('the terminal finish', async ($, on) => {
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })
  await wrapUp($)

  const ui = await textBand($, false)
  const done = await ui.find({ type: 'Text', text: /✓ All 2 steps done in/ })
  expect(done).toBeDefined()
  expect(done?.props.color).toBe(USAGE_SCALE.green)
  await ui.unmount()
})

test('the terminal draws the bars as text', async ($, on) => {
  await start($, on, { rateLimits: [TWO[0]!] })
  await reply($)

  const ui = await $.ui.mount({ plugin: 'emberline', surface: 'terminal', component: 'AbovePrompt', props: props(false) })
  expect(await ui.find({ type: 'Text', text: /^⣿+$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^⣀+$/ })).toBeDefined()
  await ui.unmount()
})

test('the context mix refreshes during a turn, at most every 30 seconds', async ($, on) => {
  const { clock, asked } = await start($, on, { categories: CATEGORIES })
  const counts = () => asked.filter(a => a === 'summary').length

  await step($)
  const first = counts()
  expect(first).toBeGreaterThan(0)

  await step($)
  expect(counts()).toBe(first)

  await clock.advance(31_000)
  await step($)
  expect(counts()).toBe(first + 1)
})

test('running subagents show on the upper row and leave when they end', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)

  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', background: true })
  await clock.advance(120_000)
  const ui = await band($, false, 60)
  expect(await ui.find({ type: 'Text', text: /1 agent 2m/ })).toBeDefined()

  await end($, 'answer', 'a1')
  expect(await ui.find({ type: 'Text', text: /1 agent/ })).toBeUndefined()
  await ui.unmount()
})

/** The subagents as drawn, and the Act button's words. */
const agentRows = async (ui: Found) => {
  // A Svg carries no key, so its Box does.
  const box = await ui.find({ key: 'agent-rows' })
  return box?.children[0] as { type: string; props: Record<string, unknown> } | undefined
}
const actOf = async ($: Engine) => {
  const ui = await band($)
  const text = (await ui.find({ key: 'agents-toggle' }))?.text
  await ui.unmount()
  return text
}
const rowsSeen = async ($: Engine) => {
  const ui = await band($)
  const isSeen = (await agentRows(ui)) !== undefined
  await ui.unmount()
  return isSeen
}

test('a running subagent has a row on a wide desktop band, and the label drops its count', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await clock.advance(120_000)

  const ui = await band($, false, 120)
  const rows = await agentRows(ui)
  expect(rows?.type).toBe('Svg')
  expect(String(rows?.props.alt)).toContain('Review')
  expect(rows?.props.isInteractive).toBeFalsy()
  expect(Math.abs(Number(rows?.props.width) - 118 * 7.85)).toBeLessThanOrEqual(1)
  expect(await ui.find({ type: 'Text', text: /1 agent/ })).toBeUndefined()
  await ui.unmount()
})

test('where no rows show, the count stays', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await clock.advance(120_000)

  for (const [surface, columns] of [['desktop', 60], ['desktop', 77], ['terminal', 120], ['mobile', 120]] as const) {
    const ui = await $.ui.mount({ plugin: 'emberline', surface, component: 'AbovePrompt', props: props(false, columns) })
    expect(await agentRows(ui)).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /1 agent 2m/ })).toBeDefined()
    await ui.unmount()
  }
  const ui = await band($, false, 78)
  expect(await agentRows(ui)).toBeDefined()
  await ui.unmount()
})

test('the rows go when the last subagent ends', async ($, on) => {
  let n = 0
  const { clock } = await start($, on, { agentId: () => `a${++n}` })
  await reply($)
  await spawnOne($)
  await spawnOne($)
  await clock.advance(1_000)
  await end($, 'answer', 'a1')
  await clock.settle()

  const ui = await band($)
  expect(String((await agentRows(ui))?.props.alt)).toContain('Done')
  await end($, 'answer', 'a2')
  await clock.settle()
  expect(await agentRows(ui)).toBeUndefined()
  expect((await ui.find({ key: 'agents-toggle' }))?.text).toBe('Act 0·0')
  await ui.unmount()
})

test('the rows come under the title row, and first with no list', async ($, on) => {
  await start($, on)
  await reply($)
  await stop($, [SHELL])
  await spawnOne($)
  const order = async () => {
    const ui = await band($)
    const all = await ui.findAll({})
    const places = [
      all.findIndex(x => x.key === 'plan-title-row'),
      all.findIndex(x => x.key === 'agent-rows'),
      all.findIndex(x => x.type === 'Text' && /^Run the test suite/.test(x.text)),
      all.findIndex(x => x.key === 'row'),
    ]
    await ui.unmount()
    return places
  }
  const [none, first, label, ribbon] = await order()
  expect(none).toBe(-1)
  expect(first).toBeGreaterThan(-1)
  expect(label).toBeGreaterThan(first!)
  expect(ribbon).toBeGreaterThan(label!)

  await say($, { items: ITEMS, scope: 'first_task' })
  const [title, rows, inTitle, below] = await order()
  expect(title).toBeGreaterThan(-1)
  expect(inTitle).toBeGreaterThan(title!)
  expect(rows).toBeGreaterThan(inTitle!)
  expect(below).toBeGreaterThan(rows!)
})

test('the rows show before the first reply too', async ($, on) => {
  await start($, on)
  await spawnOne($)

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: 'waiting for the first reply' })).toBeDefined()
  expect(String((await agentRows(ui))?.props.alt)).toContain('Review')
  await ui.unmount()
})

/** Where the bar sits: each element on the way down to it, by key, or by place where it has none. */
const pathToBar = async (ui: Found): Promise<string[]> => {
  type Node = { type: string; props: Record<string, unknown>; children: unknown[] }
  const down = (x: Node): string[] | null => {
    if (String(x.props.source).includes('class="seg')) return []
    for (const [i, c] of x.children.entries()) {
      if (typeof c !== 'object' || c === null) continue
      const rest = down(c as Node)
      if (rest) return [`${(c as Node).type} ${(c as Node).props.key ?? i}`, ...rest]
    }
    return null
  }
  return down((await ui.findAll({}))[0] as Node) ?? []
}

test('the bar keeps its drawing and its place as the rows come, change and go', async ($, on) => {
  let release = () => {}
  const hold = new Promise<void>(r => { release = r })
  const { clock } = await start($, on, { hold })
  await reply($)
  await say($, { items: ITEMS, scope: 'first_task' })

  const ui = await band($, true)
  const seen = async () => ({ source: (await planBar(ui))?.props.source, path: await pathToBar(ui), rows: (await agentRows(ui))?.props.source })
  const before = await seen()
  expect(before.path).toEqual(['Box plan-stack', 'Box plan', 'Svg 0'])
  await spawnOne($)
  const started = await seen()
  const call = tool($, 'Bash', 'a1')
  await clock.settle()
  const called = await seen()
  expect([before.rows === undefined, started.rows === called.rows]).toEqual([true, false])
  await end($, 'aborted', 'a1')
  const after = await seen()
  expect(after.rows).toBeUndefined()
  for (const now of [started, called, after]) expect([now.source, now.path]).toEqual([before.source, before.path])
  await ui.unmount()
  release()
  await call
})

test('an approval turns the bar amber', async ($, on) => {
  on('classic.Notification', () => ({}) as never)
  let refuse = (_: object) => {}
  on('tool.check', () => new Promise(answer => { refuse = answer }) as never)
  const { clock } = await start($, on)
  await reply($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await spawnOne($)
  const call = tool($, 'Bash', 'a1')
  await clock.settle()

  // Wide, with the rows, and narrow, without.
  const look = async () => {
    const seen: object[] = []
    for (const columns of [120, 60]) {
      const ui = await band($, true, columns)
      const source = String((await planBar(ui))?.props.source)
      seen.push({ isAmber: source.includes(WARN), isAsking: source.includes('>? 1/2') })
      await ui.unmount()
    }
    return seen
  }
  const PLAIN = { isAmber: false, isAsking: false }
  const AMBER = { isAmber: true, isAsking: true }
  expect(await look()).toEqual([PLAIN, PLAIN])
  await ($.classic.Notification as (e: unknown) => Promise<unknown>)({ message: 'x', notification_type: 'permission_prompt' })
  await clock.settle()
  expect(await look()).toEqual([AMBER, AMBER])
  refuse({ decision: 'deny', reason: 'no' })
  await call
  await clock.settle()
  expect(await look()).toEqual([PLAIN, PLAIN])
})

test('a list left open while neither the session nor a subagent works reads as waiting', async ($, on) => {
  const { clock } = await start($, on)
  await reply($)
  await say($, { items: ITEMS, scope: 'first_task' })
  const isWaiting = async (isWorking: boolean) => {
    const ui = await band($, isWorking)
    const source = String((await planBar(ui))?.props.source)
    await ui.unmount()
    return source.includes('>Waiting<')
  }
  expect(await isWaiting(true)).toBe(false)
  expect(await isWaiting(false)).toBe(true)
  await spawnOne($)
  expect(await isWaiting(false)).toBe(false)
  await end($, 'answer', 'a1')
  await clock.settle()
  expect(await isWaiting(false)).toBe(true)
  // A step that finishes as the turn ends slides first, and reads as waiting once that is over.
  await say($, { advance: true })
  expect(await isWaiting(false)).toBe(false)
  await clock.advance(1_000)
  expect(await isWaiting(false)).toBe(true)
  // Background work goes on by itself.
  await stop($, [SHELL])
  expect(await isWaiting(false)).toBe(true)
  await wrapUp($)
  await clock.advance(1_000)
  expect(await isWaiting(false)).toBe(false)
})

test('a subagent that ended turns no bar amber, though its row still says it waits', async ($, on) => {
  const held = { id: 'a1', description: 'd', model: MODEL, status: 'done', startedAt: 0, endedAt: 1, isWaiting: true, tokens: 0, costUsd: 0 }
  on('state.get', (_, e, next) => (e.plugin === 'emberline' && e.key === 'agents' ? ({ value: { value: [held], version: 0 } } as never) : next(e)))
  await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' })

  const ui = await band($, true)
  expect(await planBar(ui)).toBeDefined()
  expect(String((await planBar(ui))?.props.source)).not.toContain(WARN)
  await ui.unmount()
})

test('the ribbon row is unchanged by the rows', async ($, on) => {
  await start($, on, { rateLimits: TWO as SessionRateLimit[] })
  await reply($)
  const looks = async () => {
    const texts: string[] = []
    for (const columns of [140, 90, 40]) {
      const ui = await band($, false, columns)
      // The Act button's count is meant to change.
      for (const key of ['row', 'cache']) texts.push(((await ui.find({ key }))?.text ?? '').replace('1·0', '0·0'))
      await ui.unmount()
    }
    return texts
  }
  const without = await looks()
  expect(without.filter(text => text.includes('64%')).length).toBe(3)
  await spawnOne($)
  for (const columns of [140, 90]) {
    const ui = await band($, false, columns)
    expect(await agentRows(ui)).toBeDefined()
    await ui.unmount()
  }
  expect(await looks()).toEqual(without)
})

/** One of the engine's own list of subagents. */
const listed = (id: string, status: string) => ({ id, status, description: 'd', type: 'general-purpose', kind: 'local_agent' })
/** The engine's list, and how often it was asked for. */
const listing = (on: On, answer: () => object[] | Promise<object[]>) => {
  const asked = { count: 0 }
  on('agent.list', async () => {
    asked.count++
    return { value: await answer() } as never
  })
  return asked
}

test('a subagent that waits on its own work still runs', async ($, on) => {
  listing(on, () => [listed('a1', 'waiting')])
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await end($, 'answer', 'a1')
  await clock.advance(60_000) // a tick leaves it too
  expect(await actOf($)).toBe('Act 1·0')
  expect(await rowsSeen($)).toBe(true)

  await end($, 'aborted', 'a1')
  expect(await actOf($)).toBe('Act 0·0')
})

test('a subagent the engine does not call waiting ends with its turn', async ($, on) => {
  let status = 'running'
  listing(on, () => (status === '' ? [] : [listed('a1', status), listed('a2', 'waiting')]))
  const { clock } = await start($, on)
  await reply($)
  for (status of ['running', 'completed', '']) {
    await spawnOne($)
    await end($, 'answer', 'a1')
    await clock.settle()
    expect(await actOf($)).toBe('Act 0·0')
    await clock.advance(1_000)
  }
})

test('a subagent that runs no more is not asked about: one not held, or one whose turn was cut short', async ($, on) => {
  const asked = listing(on, () => [listed('a1', 'waiting')])
  const { clock } = await start($, on)
  await reply($)
  await end($, 'answer', 'stranger')
  for (const reason of ['aborted', 'refusal', 'error']) {
    await spawnOne($)
    await end($, reason, 'a1')
    await clock.advance(1_000)
  }
  expect(await actOf($)).toBe('Act 0·0')
  expect(asked.count).toBe(0)
})

test('a list that fails ends a subagent with its turn, as ever', async ($, on) => {
  listing(on, () => Promise.reject(new Error('no list')))
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await end($, 'answer', 'a1')
  await clock.settle()
  expect(await actOf($)).toBe('Act 0·0')
})

test('a list that hangs holds up no turn, and the subagent still ends', async ($, on) => {
  listing(on, () => new Promise(() => {}))
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  expect(await end($, 'answer', 'a1')).toEqual({ text: '' }) // with the clock standing still
  await clock.advance(5_000)
  expect(await actOf($)).toBe('Act 0·0')
})

test('a subagent resumed while its list is out runs on', async ($, on) => {
  listing(on, () => new Promise(() => {}))
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await end($, 'answer', 'a1')
  await clock.advance(1)
  await spawnOne($)
  await clock.advance(5_000)
  expect(await actOf($)).toBe('Act 1·0')
})

for (const reason of ['answer', 'aborted']) {
  test(`a subagent resumed while a slow hook holds its turn's end (${reason}) runs on`, async ($, on) => {
    let release = () => {}
    const turnEnd = new Promise<void>(r => { release = r })
    listing(on, () => [])
    const { clock } = await start($, on, { turnEnd })
    await spawnOne($)
    const ending = end($, reason, 'a1')
    await clock.advance(1_000)
    await spawnOne($)
    await clock.advance(1_000)
    release()
    await ending
    await clock.settle()
    expect(await actOf($)).toBe('Act 1·0')
  })
}

test("a workflow's subagent, which the list never holds, shows until its turn ends", async ($, on) => {
  listing(on, () => [])
  const { clock } = await start($, on)
  await reply($)
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ prompt: 'x', description: 'Review', subagentType: 'general-purpose', workflow: { runId: 'wf_1', agentIndex: 0 } })
  await clock.advance(60_000)
  expect(await actOf($)).toBe('Act 1·0')
  expect(await rowsSeen($)).toBe(true)

  await end($, 'answer', 'a1')
  await clock.settle()
  expect(await actOf($)).toBe('Act 0·0')
  expect(await rowsSeen($)).toBe(false)
})

test("a workflow's remote subagent, which comes back with no id, goes on a tick", async ($, on) => {
  listing(on, () => [])
  const { clock } = await start($, on, { agentId: () => undefined })
  await reply($)
  await ($.agent.spawn as (e: unknown) => Promise<unknown>)({ tool_use_id: 't1', prompt: 'x', description: 'Review', subagentType: 'general-purpose', workflow: { runId: 'wf_1', agentIndex: 1 } })
  expect(await actOf($)).toBe('Act 1·0')
  await clock.advance(60_000)
  expect(await actOf($)).toBe('Act 0·0')
  expect(await rowsSeen($)).toBe(false)
})

test('a list that comes late ends nothing', async ($, on) => {
  let answer = (_: object[]) => {}
  let isFirst = true
  listing(on, () => {
    if (!isFirst) return [listed('a1', 'running')]
    isFirst = false
    return new Promise(r => { answer = r })
  })
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await clock.advance(35_000) // a tick at 30 s, and 5 s of waiting for it
  expect(isFirst).toBe(false)
  answer([])
  await clock.settle()
  expect(await actOf($)).toBe('Act 1·0')
})

test('the rows come under a list that has finished too', async ($, on) => {
  await start($, on)
  await reply($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await wrapUp($)
  await spawnOne($)

  const ui = await band($)
  expect((await ui.find({ key: 'plan-title' }))?.text).toBe('All 2 steps done')
  const keys = (await ui.findAll({})).map(x => x.key)
  const places = ['plan-title-row', 'agent-rows', 'row'].map(key => keys.indexOf(key))
  expect(places[0]).toBeGreaterThan(-1)
  expect(places).toEqual([...places].sort((a, b) => a - b))
  await ui.unmount()
})

test('the rows stay over the ribbon with the card open', async ($, on) => {
  await start($, on)
  await reply($)
  await spawnOne($)

  const ui = await band($)
  await ui.press({ key: 'cache-fold' })
  const keys = (await ui.findAll({})).map(x => x.key)
  const places = ['agent-rows', 'row', 'card'].map(key => keys.indexOf(key))
  expect(places[0]).toBeGreaterThan(-1)
  expect(places).toEqual([...places].sort((a, b) => a - b))
  await ui.unmount()
})

test('one that never reports its end goes on a tick', async ($, on) => {
  listing(on, () => [])
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  expect(await actOf($)).toBe('Act 1·0')
  await clock.advance(60_000)
  expect(await actOf($)).toBe('Act 0·0')
  expect(await rowsSeen($)).toBe(false)
})

test('a failed list ends nothing', async ($, on) => {
  const asked = listing(on, () => Promise.reject(new Error('no list')))
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  await clock.advance(60_000)
  expect(asked.count).toBeGreaterThan(0)
  expect(await actOf($)).toBe('Act 1·0')
  expect(await rowsSeen($)).toBe(true)
})

test('a tick asks for the list only while a subagent runs, and one that hangs holds up nothing else on it', async ($, on) => {
  const asked = listing(on, () => new Promise(() => {}))
  const { clock, sent } = await start($, on)
  await reply($)
  await clock.advance(60_000)
  expect(asked.count).toBe(0)
  await spawnOne($)
  await clock.advance(51 * MIN)
  expect(asked.count).toBeGreaterThan(0)
  expect(sent.length).toBe(1) // the warning before the cache goes cold
})

test('a tick that finds nothing ended writes nothing', async ($, on) => {
  let writes = 0
  on('state.set', (_, e, next) => {
    if (e.plugin === 'emberline' && e.key === 'agents') writes++
    return next(e)
  })
  const asked = listing(on, () => [listed('a1', 'running')])
  const { clock } = await start($, on)
  await reply($)
  await spawnOne($)
  const before = writes
  expect(before).toBeGreaterThan(0)
  await clock.advance(120_000)
  expect(asked.count).toBeGreaterThan(1)
  expect(writes).toBe(before)
})

test('the card marks its own column as an estimate for a version the price table does not list', async () => {
  const view = { mode: 'warm', idle: '1m', idleMin: 1, tokens: 300_000, window: 1_000_000, mine: 'opus', ttlMin: 60 } as const
  expect(cardSvg({ ...view, model: 'claude-opus-5-6' }).source).toContain('~$0.06 next')
  expect(cardSvg({ ...view, model: 'claude-opus-5-5' }).source).not.toContain('~$')
  expect(pricesSvg({ ...view, model: 'claude-opus-5-6' }).source).toContain('~$0.06')
  expect(pricesSvg({ ...view, model: 'claude-opus-5-5' }).source).not.toContain('~$')
})

const LIMITS = [
  { name: '7D', used: 43, colour: USAGE_SCALE.yellow, resets: 'Fri 14:00', out: null, evenShare: 0.62 },
  { name: '5H', used: 88, colour: USAGE_SCALE.red, resets: '17:30', out: '40m', evenShare: 0.5 },
]

test('the card shows each usage limit: its bar against an even-pace mark, share used, reset and run-out time', async () => {
  const view = { mode: 'warm', idle: '1m', idleMin: 1, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const card = cardSvg(view, null, null, [], LIMITS)
  const texts = textsOf(card.source)
  expect(texts).toContain('USAGE LIMITS')
  expect(texts).toEqual(expect.arrayContaining(['7D', '43%', 'Fri 14:00', '5H', '88%', '17:30', '~40m']))
  expect(texts).not.toContain('NEXT MESSAGE, CACHED') // the models' prices fold under the context
  expect(texts.some(t => /^\$\d+\.\d\d next$/.test(t ?? ''))).toBe(true) // the session's own price stays
  expect((card.source.match(/class="even"/g) ?? []).length).toBe(2)
  expect(card.source).toContain(`fill="${USAGE_SCALE.red}"`)
  expect(card.alt).toContain('7D 43% used, 62% of the window passed, resets Fri 14:00.')
  expect(card.alt).toContain('5H 88% used, 50% of the window passed, resets 17:30, runs out in about 40m.')
  expect(textsOf(cardSvg(view).source)).toContain('No usage reading yet')
})

test('a cold card shows no countdown text: the chip says cold and the idle time takes the room', () => {
  const view = { mode: 'cold', idle: '20h 40m', idleMin: 1240, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const texts = textsOf(cardSvg(view).source)
  expect(texts).toContain('20h 40m')
  expect(texts).not.toContain('cold now')
})

test('the card keeps every drawn part inside its width', async () => {
  const view = { mode: 'cold', idle: '2h', idleMin: 120, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const card = cardSvg(view, null, null, [50, 90], LIMITS)
  const xs = [...card.source.matchAll(/<(?:text|rect) [^>]*?x="([\d.]+)"/g)].map(m => Number(m[1]))
  expect(Math.max(...xs)).toBeLessThanOrEqual(card.w)
  expect(card.source).toContain(`width="${card.w}"`)
})

test('on the desktop Warn and Auto stack in a column beside the card; mobile keeps its row; the triangle centres on the bar', async ($, on) => {
  await start($, on, { rateLimits: TWO, categories: CATEGORIES })
  await reply($)
  const ui = await band($)
  await ui.press({ key: 'cache-fold' })
  expect((await ui.find({ key: 'expanded' }))?.props.flexDirection).toBe('column')
  expect((await ui.find({ key: 'card-row' }))?.props.flexDirection).toBe('row')
  expect((await ui.find({ key: 'context-row' }))?.props.alignItems).toBe('center')
  await ui.unmount()

  // Still open: the fold is one choice across surfaces.
  const phone = await $.ui.mount({ plugin: 'emberline', surface: 'mobile', component: 'AbovePrompt', props: props(false, 120) })
  expect((await phone.find({ key: 'expanded' }))?.props.flexDirection).toBe('row')
  await phone.unmount()
})

test('the models\' prices draw on their own, for the fold', async () => {
  const view = { mode: 'cold', idle: '2h', idleMin: 120, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const prices = pricesSvg(view)
  expect(textsOf(prices.source)).toEqual(expect.arrayContaining(['NEXT MESSAGE COSTS', 'FABLE', 'OPUS', 'SONNET', 'HAIKU']))
  expect(prices.alt).toMatch(/^Next message on each model: Fable \$/)
})

test('a reset today reads as a clock time, a later one with its weekday, a passed one as resetting', () => {
  const now = new Date(2099, 0, 1, 10, 0).getTime() // a Thursday
  expect(fmtWhen(new Date(2099, 0, 1, 17, 30).getTime(), now)).toBe('17:30')
  expect(fmtWhen(new Date(2099, 0, 2, 6, 0).getTime(), now)).toBe('Fri 06:00') // under a day ahead, but not today
  expect(fmtWhen(new Date(2099, 0, 3, 14, 0).getTime(), now)).toBe('Sat 14:00')
  expect(fmtWhen(new Date(2099, 0, 1, 9, 0).getTime(), now)).toBe('resetting')
})

test('three limits fit the card, the text and mark of the third row inside its height', () => {
  const view = { mode: 'warm', idle: '1m', idleMin: 1, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const three = [...LIMITS, { name: 'SPEND', used: 10, colour: USAGE_SCALE.green, resets: '', out: null, evenShare: 0.3 }]
  const card = cardSvg(view, null, null, [], three)
  const ys = [...card.source.matchAll(/<text x="\d+" y="(\d+(?:\.\d+)?)"[^>]*>(7D|5H|SPEND)</g)].map(m => Number(m[1]))
  expect(ys.length).toBe(3)
  expect(Math.max(...ys)).toBeLessThanOrEqual(card.h - 3)
  const marks = [...card.source.matchAll(/class="even" x="[^"]+" y="([\d.]+)" width="1.5" height="(\d+)"/g)].map(m => Number(m[1]) + Number(m[2]))
  expect(Math.max(...marks)).toBeLessThanOrEqual(card.h)
})

test('the expanded view shows the usage limits, and the models\' prices only under the triangle', async ($, on) => {
  await start($, on, { rateLimits: TWO, categories: CATEGORIES })
  await reply($)
  const ui = await band($)
  await ui.press({ key: 'cache-fold' })
  const alts = async () => (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  const cardAlt = (await alts()).find(a => a.startsWith('Cache'))
  expect(cardAlt).toContain('7D 64% used')
  expect(cardAlt).toContain('5H 18% used')
  expect((await alts()).some(a => a.startsWith('Next message on each model'))).toBe(false)
  await ui.press({ key: 'context-fold' })
  expect((await alts()).some(a => a.startsWith('Next message on each model'))).toBe(true)
  await ui.unmount()
})

test('the card draws the cache hit of recent requests, a low one in amber, and says it in words', async () => {
  const view = { mode: 'warm', idle: '1m', idleMin: 1, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const card = cardSvg(view, null, null, [96, 20, 99])
  expect(card.alt).toContain('Cache hit over the last 3 requests: lowest 20%, latest 99%.')
  expect((card.source.match(/class="hit"/g) ?? []).length).toBe(3)
  expect((card.source.match(/class="hit" [^>]*fill="#d0a85c"/g) ?? []).length).toBe(1)
  expect(cardSvg(view, null, null, [96]).alt).not.toContain('Cache hit over')
})

test('the card\'s hit strip holds the last 20 requests', async () => {
  const view = { mode: 'warm', idle: '1m', idleMin: 1, tokens: 300_000, window: 1_000_000, mine: 'opus', model: 'claude-opus-5-5', ttlMin: 60 } as const
  const hits = Array.from({ length: 25 }, (_, i) => (i === 0 ? 10 : 90 + (i % 10)))
  const card = cardSvg(view, null, null, hits)
  expect((card.source.match(/class="hit"/g) ?? []).length).toBe(20)
  expect(card.alt).toContain('Cache hit over the last 20 requests: lowest 90%, latest 94%.')
})
