import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { costOf, endRun, reconcile, rowsOf, startRun } from '../hooks/agents'
import { MUTED } from '../hooks/cache-art'
import { newFlights } from '../hooks/flights'
import type { AgentRun } from '../types'

const MODEL = 'claude-sonnet-5-5'
const BAND = {
  hasSurvey: false,
  isWorking: true,
  maxRows: 8,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 8 },
  view: {},
} as const
const PANE = {
  title: 'Running',
  isFocused: false,
  bodyColumns: 80,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 20 },
  view: {},
} as const

const start = async ($: Engine, on: On) => {
  mock.store(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'agents-panel' } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('agent.spawn', () => ({ model: MODEL, agentId: 'a1' }) as never)
  on('classic.SessionStart', () => ({}) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('turn.step', async function* () {
    return {
      turnId: 't',
      index: 0,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { model: MODEL, input_tokens: 1000, output_tokens: 1000, cache_read_input_tokens: 40000, cache_creation_input_tokens: 2000 },
    } as never
  })
  await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/work' })
  return clock
}
const spawn = ($: Engine) =>
  $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'Verify the numbers', subagentType: 'general-purpose' } as never)
const step = async ($: Engine) => {
  const stream = ($.turn.step as (e: unknown) => AsyncIterable<unknown>)({ turnId: 't', index: 0, model: MODEL, messageCount: 1, agentId: 'a1' })
  for await (const _ of stream) void _
}
const pane = ($: Engine) =>
  $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'Pane', requestId: 'emberline-agents', props: PANE })

test('a spawned agent gets a band button and a pane row', async ($, on) => {
  await start($, on)
  await spawn($)

  const band = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect((await band.find({ key: 'agents-toggle' }))?.text).toBe('Act 1·0')
  expect((await band.find({ key: 'agents-toggle' }))?.props.label).toBe('Act 1·0')
  await band.unmount()

  const ui = await pane($)
  expect(await ui.find({ text: /Verify the numbers/ })).toBeDefined()
  await ui.unmount()
})

test('with nothing run the button still shows, Act 0·0, dimmed', async ($, on) => {
  await start($, on)

  const band = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  const button = await band.find({ key: 'agents-toggle' })
  expect(button?.text).toBe('Act 0·0')
  expect(button?.props.label).toBe('Act 0·0')
  expect(button?.props.dimColor).toBe(true)
  await band.unmount()
})

test('a step adds up the agent tokens and cost', async ($, on) => {
  await start($, on)
  await spawn($)
  await step($)

  const ui = await pane($)
  expect(await ui.find({ text: /44k/ })).toBeDefined()
  expect(await ui.find({ text: /≈\$0\.03/ })).toBeDefined()
  await ui.unmount()
})

test('a finished agent shows as done', async ($, on) => {
  await start($, on)
  await spawn($)
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId: 'a1', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, turnId: 't' })

  const ui = await pane($)
  expect(await ui.find({ text: /✔/ })).toBeDefined()
  await ui.unmount()
})

test('a failed agent shows as failed', async ($, on) => {
  await start($, on)
  await spawn($)
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId: 'a1', reason: 'error', answer: '', durationMs: 1, isAborted: false, turnId: 't' })

  const ui = await pane($)
  expect(await ui.find({ text: /✗/ })).toBeDefined()
  await ui.unmount()
})

const MTOK = { input_tokens: 1e6, output_tokens: 0, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 }
const PRICED: readonly (readonly [string, number])[] = [
  ['claude-fable-5-1', 10 + 0.25 + 20],
  ['claude-opus-5-5', 4 + 0.2 + 8],
  ['claude-opus-5', 5 + 0.5 + 10],
  ['claude-sonnet-5-5', 2 + 0.2 + 4],
  ['claude-sonnet-4-6', 3 + 0.3 + 6],
  ['claude-haiku-4-5', 1 + 0.1 + 2],
  ['claude-mythos-5-1', 10 + 0.25 + 20],
  ['claude-fable-5', 10 + 1 + 20],
  ['claude-opus-4-5-20251101', 5 + 0.5 + 10],
  ['anthropic.claude-opus-4-8-v1:0', 5 + 0.5 + 10],
  ['claude-opus-4-7@20260101', 5 + 0.5 + 10],
  ['claude-sonnet-5', 2 + 0.2 + 4],
  ['claude-sonnet-5-5[1m]', 2 + 0.2 + 4],
]
for (const [model, want] of PRICED) {
  test(`list price for ${model}`, async () => {
    expect(Math.abs((costOf(model, MTOK) ?? 0) - want) < 1e-6).toBe(true)
  })
}

test('an unknown model has no price rather than a guess', async () => {
  expect(costOf('some-new-model', MTOK)).toBeNull()
})

test('a version the table does not list has no price, even in a known family', async () => {
  for (const model of ['claude-opus-5-6', 'claude-haiku-5-6', 'claude-sonnet-6', 'claude-fable-5-2', 'claude-opus-4-1', 'claude-mythos-preview']) {
    expect(costOf(model, MTOK)).toBeNull()
  }
})

test('Haiku 5.5 is priced by prompt size: the low rate up to 100k, the high rate above', async () => {
  const small = { input_tokens: 50_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  expect(Math.abs((costOf('claude-haiku-5-5', small) ?? 0) - (0.05 * 0.1 + 0.5)) < 1e-6).toBe(true)
  expect(Math.abs((costOf('claude-haiku-5-5', MTOK) ?? 0) - (0.5 + 0.05 + 1)) < 1e-6).toBe(true)
})

test('/clear empties the Running panel and sets its button back to 0: a new conversation has run no subagents', async ($, on) => {
  await start($, on)
  await spawn($)
  await ($.classic.SessionStart as (e: unknown) => Promise<unknown>)({ source: 'clear' })

  const band = await $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect((await band.find({ key: 'agents-toggle' }))?.text).toBe('Act 0·0')
  await band.unmount()
  const ui = await pane($)
  expect(await ui.find({ text: /No subagents or background tasks yet/ })).toBeDefined()
  await ui.unmount()
})

const run = (id: string, o: Partial<AgentRun> = {}): AgentRun => ({
  id,
  description: `task ${id}`,
  model: MODEL,
  status: 'running',
  startedAt: 0,
  tokens: 0,
  costUsd: 0,
  ...o,
})
const ids = (list: readonly AgentRun[]) => list.map(a => a.id)

test('rows: the running ones, in order', async () => {
  const list = [
    run('d1', { status: 'done', runAt: 5, endedAt: 900 }),
    run('r1', { runAt: 200 }),
    run('s1', { status: 'stopped', runAt: 6, endedAt: 900 }),
    run('f1', { status: 'failed', runAt: 10, endedAt: 900 }),
    run('w1', { runAt: 100, isWaiting: true }),
    run('r2', { runAt: 400 }),
    run('f2', { status: 'failed', runAt: 20, endedAt: 900 }),
    run('w2', { runAt: 300, isWaiting: true }),
  ]
  expect(ids(rowsOf(list))).toEqual(['w2', 'w1', 'r2', 'r1', 'f2', 'f1', 's1', 'd1'])
})

test('rows: a finished one stays while one that began before it ended still runs', async () => {
  const b = run('B', { status: 'done', runAt: 20, endedAt: 30 })
  expect(ids(rowsOf([run('A', { runAt: 10 }), b]))).toEqual(['A', 'B'])
  expect(ids(rowsOf([run('A', { runAt: 40 }), b]))).toEqual(['A'])
})

test('rows: none when none runs', async () => {
  expect(rowsOf([])).toEqual([])
  const ended = [
    run('a', { status: 'done', runAt: 1, endedAt: 50 }),
    run('b', { status: 'failed', runAt: 2, endedAt: 60 }),
    run('c', { status: 'stopped', runAt: 3, endedAt: 70 }),
  ]
  expect(rowsOf(ended)).toEqual([])
})

test('a resumed subagent begins again on the rows', async () => {
  let list: AgentRun[] = []
  for (const id of ['A', 'B', 'C']) list = startRun(list, { id, description: `first ${id}`, model: MODEL }, 0)
  list = list.map(a => (a.id === 'A' ? { ...a, tokens: 401_000, costUsd: 1.5, tool: 'Bash', isWaiting: true } : a))
  list = endRun(list, 'A', 'answer', 50)
  list = endRun(list, 'B', 'error', 80)
  list = endRun(list, 'C', 'aborted', 100)
  expect(rowsOf(list)).toEqual([])

  list = startRun(list, { id: 'A', description: 'again', model: 'claude-opus-5-5' }, 1_000)
  const rows = rowsOf(list)
  expect(ids(rows)).toEqual(['A'])
  expect(rows[0]).toStrictEqual({
    id: 'A',
    description: 'first A',
    model: 'claude-opus-5-5',
    status: 'running',
    startedAt: 0,
    runAt: 1_000,
    tokens: 401_000,
    costUsd: 1.5,
  })
})

test('a new subagent starts running, and no more than 100 are kept', async () => {
  const list = startRun([], { id: 'n', description: 'new', model: MODEL }, 7)
  expect(list).toStrictEqual([{ id: 'n', description: 'new', model: MODEL, status: 'running', startedAt: 7, runAt: 7, tokens: 0, costUsd: 0 }])
  let many: AgentRun[] = []
  for (let i = 0; i < 105; i++) many = startRun(many, { id: `x${i}`, description: 'd', model: MODEL }, i)
  expect(many.length).toBe(100)
  expect(many[0]!.id).toBe('x5')
})

test('a list stored by an older version has no run time', async () => {
  const early = run('early', { startedAt: 10 })
  const late = run('late', { startedAt: 20 })
  expect(ids(rowsOf([early, late]))).toEqual(['late', 'early'])
  const done = run('done', { status: 'done', startedAt: 5, endedAt: 15 })
  expect(ids(rowsOf([early, done]))).toEqual(['early', 'done'])
  expect(ids(rowsOf([late, done]))).toEqual(['late'])
})

test('endRun names the end', async () => {
  const list = [run('a', { isWaiting: true, tool: 'Bash' }), run('b')]
  const want = [
    ['answer', 'done'],
    ['aborted', 'stopped'],
    ['refusal', 'failed'],
    ['error', 'failed'],
  ] as const
  for (const [reason, status] of want) {
    const [a, b] = endRun(list, 'a', reason, 500)
    expect(a!.status).toBe(status)
    expect(a!.endedAt).toBe(500)
    expect(a).not.toHaveProperty('isWaiting')
    expect(b).toBe(list[1])
  }
  expect(list[0]!.isWaiting).toBe(true)
  expect(endRun(list, 'nope', 'answer', 500)).toEqual(list)
})

test('reconcile ends what the engine no longer runs', async () => {
  const NOW = 100_000
  const old = (id: string, o: Partial<AgentRun> = {}) => run(id, { runAt: 0, ...o })
  const list = [
    old('missing'),
    old('completed'),
    old('idle'),
    old('failed'),
    old('killed'),
    old('waiting', { isWaiting: true }),
    old('pending'),
    old('running'),
    old('young', { runAt: NOW - 29_999 }),
    old('edge', { runAt: NOW - 30_000 }),
    old('resumed', { startedAt: 0, runAt: NOW - 1_000 }),
    old('ended', { status: 'done', endedAt: 5 }),
  ]
  const live = [
    { id: 'completed', status: 'completed' },
    { id: 'idle', status: 'idle' },
    { id: 'failed', status: 'failed' },
    { id: 'killed', status: 'killed' },
    { id: 'waiting', status: 'waiting' },
    { id: 'pending', status: 'pending' },
    { id: 'running', status: 'running' },
    { id: 'ended', status: 'failed' },
  ]
  const out = reconcile(list, live, NOW)
  const by = (id: string) => out.find(a => a.id === id)!
  const verdict = (id: string) => [by(id).status, by(id).endedAt]
  expect(verdict('missing')).toEqual(['done', NOW])
  expect(verdict('completed')).toEqual(['done', NOW])
  expect(verdict('idle')).toEqual(['done', NOW])
  expect(verdict('failed')).toEqual(['failed', NOW])
  expect(verdict('killed')).toEqual(['stopped', NOW])
  expect(verdict('edge')).toEqual(['done', NOW])
  for (const id of ['waiting', 'pending', 'running', 'young', 'resumed']) expect(verdict(id)).toEqual(['running', undefined])
  expect(by('waiting').isWaiting).toBe(true)
  expect(by('ended')).toBe(list[11])
  expect(ids(out)).toEqual(ids(list))
})

test('reconcile clears the wait of one it ends, and a list stored by an older version counts from startedAt', async () => {
  const [a, b] = reconcile([run('a', { startedAt: 0, isWaiting: true }), run('b', { startedAt: 80_000 })], [], 100_000)
  expect(a!.status).toBe('done')
  expect(a).not.toHaveProperty('isWaiting')
  expect(b!.status).toBe('running')
})

test('an interrupted subagent shows as stopped', async ($, on) => {
  await start($, on)
  await spawn($)
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId: 'a1', reason: 'aborted', answer: '', durationMs: 1, isAborted: true, turnId: 't' })

  const ui = await pane($)
  const mark = await ui.find({ type: 'Text', text: /✗/ })
  expect(mark).toBeDefined()
  expect(mark?.props.color).toBe(MUTED)
  await ui.unmount()
})

test('an approval belongs to its own call', async () => {
  const f = newFlights()
  f.start('1', 'A', 'Bash')
  f.start('2', 'A', 'Read')
  expect(f.isAsking('A')).toBe(false)
  f.ask('A', 'Bash')
  expect(f.isAsking('A')).toBe(true)
  expect(f.isAsking('B')).toBe(false)
  f.end('2')
  expect(f.isAsking('A')).toBe(true)
  f.settle('1')
  expect(f.isAsking('A')).toBe(false)
})

test('two open prompts need two answers', async () => {
  const f = newFlights()
  f.start('1', 'A', 'Bash')
  f.start('2', 'A', 'Bash')
  f.ask('A', 'Bash')
  f.ask('A', 'Bash')
  f.settle('1')
  expect(f.isAsking('A')).toBe(true)
  f.settle('2')
  expect(f.isAsking('A')).toBe(false)
})

test('a refusal ends it', async () => {
  const f = newFlights()
  f.start('1', 'A', 'Bash')
  f.ask('A', 'Bash')
  f.end('1')
  expect(f.isAsking('A')).toBe(false)
})

test('a call already allowed is not the one asked about', async () => {
  const f = newFlights()
  f.start('1', 'A', 'Bash')
  f.settle('1') // allowed with no question, and still running
  f.ask('A', 'Bash')
  expect(f.isAsking('A')).toBe(false)
  f.start('2', 'A', 'Bash')
  f.ask('A', 'Bash')
  expect(f.isAsking('A')).toBe(true)
  f.settle('2')
  expect(f.isAsking('A')).toBe(false)
})

test('an ask for a tool that is not running changes nothing', async () => {
  const f = newFlights()
  f.ask('A', 'Bash')
  f.start('1', 'A', 'Read')
  f.ask('A', 'Bash')
  f.ask('B', 'Read')
  f.settle('nope')
  f.end('nope')
  expect(f.isAsking('A')).toBe(false)
  expect(f.isAsking('B')).toBe(false)
})

test("clear empties one subagent's calls and not another's", async () => {
  const f = newFlights()
  f.start('1', 'A', 'Bash')
  f.start('2', 'B', 'Bash')
  f.ask('A', 'Bash')
  f.ask('B', 'Bash')
  f.clear('A')
  expect(f.isAsking('A')).toBe(false)
  expect(f.isAsking('B')).toBe(true)
  f.ask('A', 'Bash')
  expect(f.isAsking('A')).toBe(false)
})

type Answer = (result: object) => void
type Watch = { seed?: AgentRun[]; decision?: object; onSet?: (list: AgentRun[]) => Promise<{ deny: string } | void> | void }
/** The engine beneath: each call held at its permission check, then at its run; and the subagent list as last stored. */
const watch = (on: On, o: Watch = {}) => {
  const seen = { list: o.seed ?? [], writes: 0, checks: [] as Answer[], runs: [] as Answer[] }
  let isSeeded = o.seed !== undefined
  on('state.get', (_, e, next) => (isSeeded && e.plugin === 'emberline' && e.key === 'agents' ? ({ value: { value: o.seed, version: 0 } } as never) : next(e)))
  on('state.set', async (_, e, next) => {
    if (e.plugin !== 'emberline' || e.key !== 'agents') return next(e)
    const list = e.value as AgentRun[]
    const refusal = await o.onSet?.(list)
    if (refusal) return refusal as never
    isSeeded = false
    const r = await next(e)
    if (JSON.stringify(r).includes('"isSet":true')) {
      seen.list = list
      seen.writes++
    }
    return r
  })
  on('tool.check', () => new Promise(answer => seen.checks.push(answer)) as never)
  on('tool.run', () => new Promise(answer => seen.runs.push(answer)) as never)
  on('classic.PermissionRequest', () => (o.decision ? { decision: o.decision } : {}) as never)
  return seen
}
const callTool = ($: Engine, tool: string, agentId?: string) =>
  ($.tool.call as (e: unknown) => Promise<unknown>)({ tool, agentId })
const ALLOW = { decision: 'allow' }
const DENY = { decision: 'deny', reason: 'no' }
const askFor = ($: Engine, tool_name: string, agent_id?: string) =>
  ($.classic.PermissionRequest as (e: unknown) => Promise<unknown>)({ tool_name, tool_input: {}, agent_id })
const endTurn = ($: Engine, agentId: string) =>
  ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId, reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, turnId: 't' })

test("a subagent's call names its tool", async ($, on) => {
  const seen = watch(on)
  const clock = await start($, on)
  await spawn($)
  const call = callTool($, 'Bash', 'a1')
  await clock.settle()
  expect(seen.list[0]?.tool).toBe('Bash')
  const { writes } = seen
  seen.checks[0]!(ALLOW)
  await clock.settle()
  seen.runs[0]!({ result: {} })
  await call
  await clock.settle()
  expect(seen.list[0]?.tool).toBe('Bash')
  expect(seen.list[0]?.isWaiting ?? false).toBe(false)
  expect(seen.writes).toBe(writes) // one state change per call, at its start

  const read = callTool($, 'Read', 'a1') // a tool the main session's row does not watch
  await clock.settle()
  expect(seen.list[0]?.tool).toBe('Read')
  seen.checks[1]!(DENY)
  await read
})

test('an approval shows and goes when the call is allowed', async ($, on) => {
  const seen = watch(on)
  const clock = await start($, on)
  await spawn($)
  const call = callTool($, 'Bash', 'a1')
  await clock.settle()
  await askFor($, 'Bash', 'a1')
  await clock.settle()
  expect(seen.list[0]?.isWaiting).toBe(true)
  seen.checks[0]!(ALLOW)
  await clock.settle()
  expect(seen.runs.length).toBe(1) // allowed, and still running
  expect(seen.list[0]?.isWaiting).toBe(false)
  seen.runs[0]!({ result: {} })
  await call
})

test('an approval goes when the call is refused', async ($, on) => {
  const seen = watch(on)
  const clock = await start($, on)
  await spawn($)
  const call = callTool($, 'Bash', 'a1')
  await clock.settle()
  await askFor($, 'Bash', 'a1')
  await clock.settle()
  expect(seen.list[0]?.isWaiting).toBe(true)
  seen.checks[0]!(DENY)
  await call
  await clock.settle()
  expect(seen.runs.length).toBe(0)
  expect(seen.list[0]?.isWaiting).toBe(false)
})

test('a decision made by a hook beneath raises nothing', async ($, on) => {
  const seen = watch(on, { decision: { behavior: 'allow' } })
  const clock = await start($, on)
  await spawn($)
  const call = callTool($, 'Bash', 'a1')
  await clock.settle()
  expect(seen.list[0]?.tool).toBe('Bash')
  const { writes } = seen
  expect(await askFor($, 'Bash', 'a1')).toEqual({ decision: { behavior: 'allow' } })
  await clock.settle()
  expect(seen.list[0]?.isWaiting ?? false).toBe(false)
  expect(seen.writes).toBe(writes)
  seen.checks[0]!(DENY)
  await call
})

test('the end of its turn clears an approval', async ($, on) => {
  const seen = watch(on, { seed: [run('a1', { tool: 'Bash', isWaiting: true })] }) // a reload forgot the call
  const clock = await start($, on)
  await endTurn($, 'a1')
  await clock.settle()
  expect(seen.list[0]?.status).toBe('done')
  expect(seen.list[0]?.isWaiting ?? false).toBe(false)
})

test('after a reload, the next call puts the row right', async ($, on) => {
  const seen = watch(on, { seed: [run('a1', { tool: 'Bash', isWaiting: true })] })
  const clock = await start($, on)
  const call = callTool($, 'Bash', 'a1')
  await clock.settle()
  expect(seen.list[0]?.isWaiting).toBe(false)
  seen.checks[0]!(DENY)
  await call
})

test('a turn that ends with a prompt open leaves nothing for the next run', async ($, on) => {
  const seen = watch(on)
  const clock = await start($, on)
  await spawn($)
  const lost = callTool($, 'Bash', 'a1')
  await clock.settle()
  await askFor($, 'Bash', 'a1')
  await clock.settle()
  expect(seen.list[0]?.isWaiting).toBe(true)
  await endTurn($, 'a1')
  await spawn($)
  const call = callTool($, 'Read', 'a1')
  await clock.settle()
  expect(seen.list[0]?.status).toBe('running')
  expect(seen.list[0]?.tool).toBe('Read')
  expect(seen.list[0]?.isWaiting ?? false).toBe(false)
  for (const answer of seen.checks) answer(DENY)
  await Promise.all([lost, call])
})

test('an unknown subagent, or the main session, changes nothing', async ($, on) => {
  const seen = watch(on)
  const clock = await start($, on)
  await spawn($)
  await clock.settle()
  const { writes } = seen
  for (const [i, id] of ['stranger', undefined].entries()) {
    const call = callTool($, 'Bash', id)
    await clock.settle()
    await askFor($, 'Bash', id)
    seen.checks[i]!(ALLOW)
    await clock.settle()
    seen.runs[i]!({ result: {} })
    await call
    await clock.settle()
  }
  expect(seen.writes).toBe(writes)
  expect(seen.list[0]).not.toHaveProperty('tool')
  expect(seen.list[0]).not.toHaveProperty('isWaiting')
})

test('the calls pass through', async ($, on) => {
  const seen = watch(on)
  const clock = await start($, on)
  await spawn($)
  let n = 0
  for (const id of ['a1', 'stranger', undefined]) {
    for (const tool of ['Bash', 'Read']) {
      const call = callTool($, tool, id)
      await clock.settle()
      expect(await askFor($, tool, id)).toEqual({})
      seen.checks[n]!(ALLOW)
      await clock.settle()
      seen.runs[n]!({ result: { answered: n } })
      expect(await call).toMatchObject({ result: { answered: n } })
      n++
      expect([seen.checks.length, seen.runs.length]).toEqual([n, n]) // each ran once
    }
  }
})

for (const [how, onSet] of [
  ['is refused', async () => ({ deny: 'no' })],
  ['never lands', () => new Promise<void>(() => {})],
] as const) {
  test(`a state write that ${how} costs the row, never the call`, async ($, on) => {
    const seen = watch(on, { seed: [run('a1')], onSet })
    const clock = await start($, on)
    const call = callTool($, 'Read', 'a1')
    await clock.settle()
    expect(await askFor($, 'Read', 'a1')).toEqual({})
    seen.checks[0]!(ALLOW)
    await clock.settle()
    seen.runs[0]!({ result: { answered: true } })
    expect(await call).toMatchObject({ result: { answered: true } })
    expect(seen.writes).toBe(0)
  })
}

test('an approval answered while it is being written does not stay', async ($, on) => {
  let release: (() => void) | undefined
  // The first write of it alone is held, so that its retry lands.
  const seen = watch(on, { onSet: list => (list[0]?.isWaiting && !release ? new Promise<void>(r => { release = r }) : undefined) })
  const clock = await start($, on)
  await spawn($)
  const call = callTool($, 'Bash', 'a1')
  await clock.settle()
  await askFor($, 'Bash', 'a1') // its write is held
  await clock.settle()
  seen.checks[0]!(ALLOW)
  await clock.settle()
  expect(release).toBeDefined()
  release?.()
  await clock.settle()
  expect(seen.list[0]?.tool).toBe('Bash')
  expect(seen.list[0]?.isWaiting ?? false).toBe(false)
  seen.runs[0]!({ result: {} })
  await call
})
