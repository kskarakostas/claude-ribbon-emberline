import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { rowsOf } from '../hooks/agents'
import { WARN } from '../hooks/cache-art'
import { allRows, nestedFrom, sameNested, sessionsIn } from '../hooks/nested'
import type { AgentRun, NestedRun } from '../types'

const MODEL = 'claude-sonnet-5-5'
const agent = (id: string, o: Partial<AgentRun> = {}): AgentRun => ({
  id,
  description: `task ${id}`,
  model: MODEL,
  status: 'running',
  startedAt: 0,
  tokens: 0,
  costUsd: 0,
  ...o,
})
const nest = (id: string, seenAt: number, isWaiting = false): NestedRun => ({ id, title: `Session ${id}`, isWaiting, seenAt })
/** A session as the app lists it, nested under `p`. */
const listed = (id: string, o: Record<string, unknown> = {}) => ({
  sessionId: id,
  title: `Session ${id}`,
  isRunning: false,
  state: 'working',
  nestedUnder: 'p',
  startedBy: 'p',
  ...o,
})
const text = (body: string) => [{ type: 'text', text: body }]
const ids = (list: readonly { id: string }[]) => list.map(x => x.id)

test('a nested session that works or waits shows', async () => {
  const list = ['working', 'needs_input', 'idle', 'unread', 'failed'].map(state => listed(state, { state }))
  expect(nestedFrom(list, 'p', [], 900)).toStrictEqual([
    { id: 'needs_input', title: 'Session needs_input', isWaiting: true, seenAt: 900 },
    { id: 'working', title: 'Session working', isWaiting: false, seenAt: 900 },
  ])
})

test('the waiting come first, then the newest seen', async () => {
  const held = [nest('a', 100), nest('b', 200), nest('c', 50)]
  const list = [listed('a'), listed('b'), listed('c', { state: 'needs_input' }), listed('d')]
  expect(ids(nestedFrom(list, 'p', held, 900))).toEqual(['c', 'd', 'b', 'a'])
})

test('only those directly under this session', async () => {
  const list = [
    listed('sibling', { nestedUnder: 'q', startedBy: 'q' }),
    listed('q', { nestedUnder: undefined, startedBy: undefined }),
    listed('grandchild', { nestedUnder: 'child', startedBy: 'child' }),
  ]
  expect(nestedFrom(list, 'p', [], 900)).toEqual([])
})

test('startedBy stands in where the app cannot say what nests where', async () => {
  // Its window then gives neither the parent nor the state.
  expect(ids(nestedFrom([listed('a', { nestedUnder: undefined, state: undefined, isRunning: true })], 'p', [], 900))).toEqual(['a'])
  expect(nestedFrom([listed('a', { nestedUnder: 'q' })], 'p', [], 900)).toEqual([])
})

test('one moved to the top level no longer counts', async () => {
  for (const state of ['working', 'needs_input']) expect(nestedFrom([listed('a', { nestedUnder: undefined, state })], 'p', [nest('a', 100)], 900)).toEqual([])
})

test('two first seen together keep their order, however the app lists them', async () => {
  const [a, b] = [listed('a'), listed('b')]
  const one = nestedFrom([a, b], 'p', [], 900)
  expect(nestedFrom([b, a], 'p', [], 900)).toEqual(one)
  expect(sameNested(one, nestedFrom([b, a], 'p', one, 910))).toBe(true)
})

test('a side chat does not count', async () => {
  expect(nestedFrom([listed('a', { sideChat: true })], 'p', [], 900)).toEqual([])
})

test('with no state, isRunning stands in', async () => {
  expect(nestedFrom([listed('a', { state: undefined, isRunning: true })], 'p', [], 900)).toEqual([nest('a', 900)])
  expect(nestedFrom([listed('a', { state: undefined })], 'p', [], 900)).toEqual([])
  // A state the app does give is the one read.
  expect(nestedFrom([listed('a', { state: 'idle', isRunning: true })], 'p', [], 900)).toEqual([])
})

test('the time counts from when it was first seen', async () => {
  const waiting = nestedFrom([listed('a', { state: 'needs_input' })], 'p', [nest('a', 100)], 900)
  expect(waiting).toEqual([nest('a', 100, true)])
  const gone = nestedFrom([listed('a', { state: 'idle' })], 'p', waiting, 900)
  expect(gone).toEqual([])
  expect(nestedFrom([listed('a')], 'p', gone, 950)).toEqual([nest('a', 950)])
})

test('an entry of another shape is passed over', async () => {
  const list = [null, 7, {}, listed('x', { sessionId: undefined }), listed('a')]
  expect(ids(nestedFrom(list, 'p', [], 900))).toEqual(['a'])
})

test('a session with no title reads as untitled', async () => {
  for (const title of [undefined, '', 7]) expect(nestedFrom([listed('a', { title })], 'p', [], 900)[0]!.title).toBe('Untitled session')
})

test('the list is read from the first text block', async () => {
  expect(sessionsIn(text('[]'))).toEqual([])
  expect(sessionsIn(text('[{"sessionId":"a"}]'))).toEqual([{ sessionId: 'a' }])
  expect(sessionsIn([{ type: 'image' }, ...text('[1]')])).toEqual([1])
  // What the app answers in place of an empty list.
  expect(sessionsIn(text('No other sessions found.'))).toEqual([])
})

test('an answer that is no list is none', async () => {
  for (const content of [text('oops'), text('{}'), text(''), [], [{ type: 'image' }], [{ type: 'text' }]]) expect(sessionsIn(content)).toBeNull()
})

test('an unchanged list is told from a changed one', async () => {
  const one = [nest('a', 100), nest('b', 50)]
  expect(sameNested([], [])).toBe(true)
  expect(sameNested(one, [nest('a', 100), nest('b', 50)])).toBe(true)
  expect(sameNested(one, [nest('a', 100)])).toBe(false)
  expect(sameNested(one, [nest('b', 50), nest('a', 100)])).toBe(false)
  expect(sameNested(one, [nest('a', 100, true), nest('b', 50)])).toBe(false)
  expect(sameNested(one, [{ ...nest('a', 100), title: 'renamed' }, nest('b', 50)])).toBe(false)
  expect(sameNested(one, [nest('a', 101), nest('b', 50)])).toBe(false)
})

test('a changed progress is a changed list', async () => {
  const at = (done: number): NestedRun[] => [{ ...nest('a', 100), progress: { list: { done, total: 8, step: 4 } } }]
  expect(sameNested(at(3), at(3))).toBe(true)
  expect(sameNested(at(3), at(4))).toBe(false)
  expect(sameNested(at(3), [nest('a', 100)])).toBe(false)
})

test("a row carries its session's progress", async () => {
  const progress = { tool: 'Bash', list: { done: 3, total: 8, step: 4 } }
  expect(allRows([], [{ ...nest('a', 100), progress }])[0]!.progress).toEqual(progress)
})

test('what waits comes first, whoever it is', async () => {
  const crew = [agent('r1', { runAt: 10 }), agent('r2', { runAt: 400 }), agent('w', { runAt: 5, isWaiting: true }), agent('d', { status: 'done', runAt: 20, endedAt: 900 })]
  const rows = allRows(crew, [nest('sw', 300, true), nest('s', 200)])
  expect(ids(rows)).toEqual(['sw', 'w', 'r2', 's', 'r1', 'd'])
})

test('a nested session shows with no subagent running', async () => {
  expect(allRows([], [nest('a', 100)])).toStrictEqual([
    { id: 'a', description: 'Session a', model: 'Session', status: 'running', startedAt: 100, runAt: 100, isSession: true, isWaiting: false, tokens: 0, costUsd: null },
  ])
})

test("without nested sessions the rows are the subagents'", async () => {
  const crew = [agent('a', { runAt: 10 }), agent('b', { runAt: 20, isWaiting: true }), agent('c', { status: 'failed', runAt: 30, endedAt: 40 }), agent('d', { status: 'done', runAt: 20, endedAt: 40 })]
  expect(allRows(crew, [])).toEqual(rowsOf(crew))
})

type Session = ReturnType<typeof listed>
const said = (body: string, isError = false) => ({ value: { content: text(body), isError } })
/** The app's answer: the sessions under `local_p`, this one. */
const lists = (...sessions: Session[]) => said(JSON.stringify(sessions))
const under = (id: string, o: Record<string, unknown> = {}) => listed(id, { nestedUnder: 'local_p', startedBy: 'local_p', ...o })
const NONE = said('No other sessions found.')
const HOST = { HOME: '/home/k', CLAUDE_CODE_HOST_SESSION_ID: 'local_p' }
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 8, bodyColumns: 100, scroll: { offset: 0, bodyRows: 8 }, view: {} } as const
const PANE = { title: 'Running', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } as const

/** What the app says of this session itself. */
const self = (o: object = {}) => said(JSON.stringify({ sessionId: 'local_p', state: 'working', ...o }))
const NESTED = self({ nestedUnder: 'local_top', parentSessionId: 'local_top' })
type Call = { server: string; tool: string; args: unknown }

/**
 * A session in the app, whose list answers as `app.answer` does at the time and which is as `app.self` says; with every
 * call made, every write of what shows, and the store: what it holds, the progress saves tried, and whether it fails.
 */
const start = async ($: Engine, on: On, answer: () => unknown, vars: Record<string, string> = HOST, o: { self?: unknown; seed?: Record<string, unknown> } = {}) => {
  const app = {
    answer,
    self: o.self ?? self(),
    calls: [] as Call[],
    lists: () => app.calls.filter(c => c.tool === 'list_sessions').length,
    writes: 0,
    uses: [] as object[],
    store: new Map<string, unknown>(Object.entries(o.seed ?? {})),
    saves: 0,
    fails: 'never' as 'never' | 'refuses' | 'hangs',
  }
  /** What the store answers, unless it fails just now. */
  const stored = (key: string, value: () => unknown) => {
    if (key.startsWith('progress:') && app.fails === 'refuses') throw new Error('locked')
    if (key.startsWith('progress:') && app.fails === 'hangs') return new Promise(() => {}) as never
    return { value: value() } as never
  }
  on('store.get', (_, e) => stored(e.key, () => app.store.get(e.key)))
  on('store.set', (_, e) => {
    if (e.key.startsWith('progress:')) app.saves++
    return stored(e.key, () => void app.store.set(e.key, JSON.parse(JSON.stringify(e.value))))
  })
  on('store.delete', (_, e) => stored(e.key, () => void app.store.delete(e.key)))
  on('store.keys', () => ({ value: [...app.store.keys()] }) as never)
  mock.env(on, vars)
  const clock = mock.clock(on, { now: 1_000_000 })
  on('mcp.call', async (_, e) => {
    app.calls.push({ server: e.server, tool: e.tool, args: e.args })
    return (e.tool === 'list_sessions' ? await app.answer() : app.self) as never
  })
  on('state.set', (_, e, next) => {
    if (e.plugin === 'emberline' && e.key === 'nested') app.writes++
    return next(e)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'agents-panel' } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.step', async function* () {
    return {
      turnId: 't',
      index: 0,
      answer: '',
      toolUses: app.uses,
      stopReason: 'tool_use',
      usage: { model: MODEL, input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    } as never
  })
  await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/work' })
  await clock.settle()
  /** Ten seconds at a time, as the polls come. */
  const pass = async (seconds: number) => {
    for (let t = 0; t < seconds; t += 10) {
      await clock.advance(10_000)
      await clock.settle()
    }
  }
  return { clock, app, pass }
}
const UPDATE = 'mcp__ccd_turn__update_plan'
/** A request of the turn, which calls what `app.uses` says. */
const step = async ($: Engine) => {
  const stream = ($.turn.step as (e: unknown) => AsyncIterable<unknown>)({ turnId: 't', index: 0, model: MODEL, messageCount: 1 })
  for await (const _ of stream) void _
}
const callTool = ($: Engine, tool: string, agentId?: string) => ($.tool.call as (e: unknown) => Promise<unknown>)({ tool, agentId })
const look = async ($: Engine) => {
  const ui = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  const button = await ui.find({ key: 'agents-toggle' })
  const rows = (await ui.find({ key: 'agent-rows' }))?.children[0] as { props: Record<string, unknown> } | undefined
  const sources = (await ui.findAll({ type: 'Svg' })).map(x => String(x.props.source))
  await ui.unmount()
  return { act: button?.text, isDim: button?.props.dimColor === true, rows: rows && String(rows.props.alt), sources }
}
const panel = async ($: Engine) => {
  const ui = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'Pane', requestId: 'emberline-agents', props: PANE })
  const texts = (await ui.findAll({ type: 'Text' })).map(x => x.text)
  await ui.unmount()
  return texts
}

test('a nested session shows on the ribbon', async ($, on) => {
  const { pass } = await start($, on, () => lists(under('a')))
  await pass(10)
  const seen = await look($)
  expect(seen.act).toBe('Act 0·0·1')
  expect(seen.isDim).toBe(false)
  expect(seen.rows).toBe('Running: Session a, Session, Working, 10s')
})

test("it asks for this session's family and for itself, and nothing else", async ($, on) => {
  const { app } = await start($, on, () => NONE)
  expect(app.calls).toEqual([
    { server: 'ccd_session_mgmt', tool: 'list_sessions', args: { linked: true, limit: 100 } },
    { server: 'ccd_session_mgmt', tool: 'get_session', args: { session_id: 'self' } },
  ])
})

test('no nested session, no third number', async ($, on) => {
  const { pass } = await start($, on, () => NONE)
  await pass(40)
  const seen = await look($)
  expect(seen.act).toBe('Act 0·0')
  expect(seen.isDim).toBe(true)
  expect(seen.rows).toBeUndefined()
})

test('outside the app it never asks', async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a')), { HOME: '/home/k' })
  await pass(300)
  expect(app.calls.length).toBe(0)
})

test('it asks every 30 seconds with none to show', async ($, on) => {
  const { app, pass } = await start($, on, () => NONE)
  await pass(60)
  expect(app.lists()).toBe(3)
})

test('it asks every 10 seconds while one shows', async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a')))
  await pass(60)
  expect(app.lists()).toBe(7)
})

test('it goes when the session finishes', async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a')))
  expect((await look($)).act).toBe('Act 0·0·1')
  app.answer = () => lists(under('a', { state: 'idle' }))
  await pass(10)
  const seen = await look($)
  expect(seen.act).toBe('Act 0·0')
  expect(seen.rows).toBeUndefined()
})

for (const [how, answer] of [
  ['a rejection', () => { throw new Error('gone') }],
  ['an error', () => said('[]', true)],
  ['a text that is no list', () => said('oops')],
  ['no answer', () => new Promise(() => {})],
] as const) {
  test(`${how} keeps the rows, and a minute of it drops them`, async ($, on) => {
    const { app, pass } = await start($, on, () => lists(under('a')))
    app.answer = answer
    await pass(30)
    expect((await look($)).act).toBe('Act 0·0·1')
    await pass(40)
    expect((await look($)).act).toBe('Act 0·0')
  })
}

test('a late answer is ignored', async ($, on) => {
  let release: (v: unknown) => void = () => {}
  const { clock } = await start($, on, () => new Promise(r => { release = r }))
  await clock.advance(5_000)
  release(lists(under('a')))
  await clock.settle()
  expect((await look($)).act).toBe('Act 0·0')
})

test('a hung app holds up nothing', async ($, on) => {
  const { app, pass } = await start($, on, () => new Promise(() => {}))
  expect((await look($)).act).toBe('Act 0·0')
  await pass(30)
  expect(app.lists()).toBe(2)
})

test('one that waits turns the bar amber', async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a')))
  const items = [{ content: 'One', status: 'in_progress' }, { content: 'Two', status: 'pending' }]
  app.uses = [{ name: UPDATE, input: { items, scope: 'first_task' } }]
  await step($)
  const working = await look($)
  expect(working.sources.some(x => x.includes('>? 1/2'))).toBe(false)
  expect(working.sources.some(x => x.includes('>1/2'))).toBe(true)
  // This session itself only waits for the nested one.
  expect(working.sources.some(x => x.includes('>1/2<') && x.includes('>Waiting<'))).toBe(true)
  app.answer = () => lists(under('a', { state: 'needs_input' }))
  await pass(10)
  const waiting = await look($)
  expect(waiting.sources.some(x => x.includes('>? 1/2') && x.includes(WARN))).toBe(true)
  expect(waiting.rows).toContain('Needs you')
})

test('the panel lists them', async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a'), under('b', { state: 'needs_input' })))
  await pass(20)
  const texts = await panel($)
  expect(texts).toContain('Nested sessions · 2')
  expect(texts.filter(t => /^Session [ab] $/.test(t))).toEqual(['Session b ', 'Session a '])
  expect(texts).toContain('needs you · 20s')
  expect(texts).toContain('working · 20s')

  app.answer = () => NONE
  await pass(10)
  expect((await panel($)).join()).toBe('No subagents, nested sessions or background tasks yet.')
})

test('an unchanged answer writes nothing', async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a')))
  await pass(30)
  expect(app.lists()).toBe(4)
  expect(app.writes).toBe(1)
})

const ITEMS = [{ content: 'One', status: 'in_progress' }, { content: 'Two', status: 'pending' }]
/** What this session saved of itself, without when. */
const savedOf = (app: { store: Map<string, unknown> }) => {
  const entry = app.store.get('progress:local_p') as Record<string, unknown> | undefined
  if (!entry) return undefined
  const { at, ...rest } = entry
  expect(typeof at).toBe('number')
  return rest
}

test('a nested session saves its progress', async ($, on) => {
  const { app, pass } = await start($, on, () => NONE, HOST, { self: NESTED })
  app.uses = [{ name: UPDATE, input: { items: ITEMS, scope: 'first_task' } }]
  await step($)
  await callTool($, 'Bash')
  await pass(10)
  expect(savedOf(app)).toEqual({ tool: 'Bash', list: { done: 0, total: 2, step: 1 } })

  app.uses = [{ name: UPDATE, input: { advance: true } }]
  await step($)
  await pass(10)
  expect(savedOf(app)).toEqual({ tool: 'Bash', list: { done: 1, total: 2, step: 2 } })
})

test('an unchanged entry is saved once', async ($, on) => {
  const { app, pass } = await start($, on, () => NONE, HOST, { self: NESTED })
  await callTool($, 'Bash')
  await pass(60)
  expect(app.saves).toBe(1)
})

for (const [what, vars, isSelf] of [
  ['one at the top level', HOST, true],
  ['one the app says nothing of', HOST, false],
  ['one outside the app', { HOME: '/home/k' }, true],
] as const) {
  test(`${what} saves nothing`, async ($, on) => {
    const { app, pass } = await start($, on, () => NONE, vars, { self: isSelf ? self() : said('oops') })
    await callTool($, 'Bash')
    await pass(300)
    expect(app.saves).toBe(0)
  })
}

test("a subagent's tool and the app's own do not count", async ($, on) => {
  const { app, pass } = await start($, on, () => NONE, HOST, { self: NESTED })
  await callTool($, 'Bash')
  await callTool($, 'Read', 'a1')
  await callTool($, UPDATE)
  await pass(10)
  expect(savedOf(app)).toEqual({ tool: 'Bash' })
})

test('a list that is wrapped up leaves the entry', async ($, on) => {
  const { app, pass } = await start($, on, () => NONE, HOST, { self: NESTED })
  app.uses = [{ name: UPDATE, input: { items: ITEMS, scope: 'first_task' } }]
  await step($)
  await pass(10)
  app.uses = [{ name: 'mcp__ccd_turn__wrap_up', input: { recap: 'Done.' } }]
  await step($)
  await pass(10)
  expect(savedOf(app)).toEqual({ list: { done: 2, total: 2, step: 2 } })
  await pass(40)
  expect(savedOf(app)).toEqual({})
})

const ENTRY = { tool: 'Bash', list: { done: 3, total: 8, step: 4, label: 'Evaluation' }, at: 1 }

test("the parent's row shows what its session saved", async ($, on) => {
  const { app, pass } = await start($, on, () => lists(under('a'), under('b')), HOST, { seed: { 'progress:a': ENTRY, 'progress:b': 'damaged' } })
  const seen = await look($)
  expect(seen.rows).toBe('Running: Session a, 4/8 Evaluation, Bash, 0s; Session b, Session, Working, 0s')
  expect(seen.sources.some(x => x.includes('class="fill"'))).toBe(true)
  expect(await panel($)).toContain('4/8 Evaluation · Bash · 0s')

  app.store.set('progress:a', { ...ENTRY, tool: 'Read' })
  await pass(10)
  expect((await look($)).rows).toContain('Session a, 4/8 Evaluation, Read, 10s')
  app.store.delete('progress:a')
  await pass(10)
  expect((await look($)).rows).toContain('Session a, Session, Working, 20s')
})

for (const fails of ['refuses', 'hangs'] as const) {
  test(`a store that ${fails} keeps the progress it held`, async ($, on) => {
    const { app, pass } = await start($, on, () => lists(under('a')), HOST, { seed: { 'progress:a': ENTRY } })
    app.fails = fails
    await pass(30)
    expect((await look($)).rows).toContain('4/8 Evaluation, Bash')
    app.fails = 'never'
    app.store.set('progress:a', { ...ENTRY, tool: 'Read' })
    await pass(20)
    expect((await look($)).rows).toContain('4/8 Evaluation, Read')
  })

  test(`a save that the store ${fails} is tried again`, async ($, on) => {
    const { app, pass } = await start($, on, () => NONE, HOST, { self: NESTED })
    app.fails = fails
    await callTool($, 'Bash')
    await pass(20)
    expect(app.saves).toBe(2)
    app.fails = 'never'
    await pass(10)
    expect(savedOf(app)).toEqual({ tool: 'Bash' })
  })
}

test('old entries go when a session starts', async ($, on) => {
  const HOUR = 3_600_000
  const seed = {
    'progress:old': { ...ENTRY, at: 1_000_000 - 48 * HOUR },
    'progress:undated': { tool: 'Bash' },
    'progress:damaged': null,
    'progress:new': { ...ENTRY, at: 1_000_000 - HOUR },
    pingLog: [],
  }
  const { app } = await start($, on, () => NONE, HOST, { seed })
  expect([...app.store.keys()]).toEqual(['progress:new', 'pingLog'])
})
