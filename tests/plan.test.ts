import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { applyPlan, doneShare, etaMs, isFinished, isShown, slideFrom, wrapUpPlan } from '../hooks/plan'

const UPDATE = 'mcp__ccd_turn__update_plan'
const NOW = Date.parse('2098-12-31T22:00:00Z')
const props = (isWorking: boolean) =>
  ({ hasSurvey: false, isWorking, maxRows: 8, bodyColumns: 100, scroll: { offset: 0, bodyRows: 8 }, view: {} }) as const
const ITEMS = [
  { content: 'Read the code', status: 'in_progress' },
  { content: 'Write the tests', status: 'pending' },
  { content: 'Ship it', status: 'pending' },
]

let uses: object[] = []
const start = async ($: Engine, on: On) => {
  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('turn.step', async function* () {
    return { turnId: 't', index: 0, answer: '', toolUses: uses, stopReason: 'tool_use', usage: null } as never
  })
  await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/work' })
  return clock
}
const call = async ($: Engine, name: string, input: object) => {
  uses = [{ name, input }]
  const stream = ($.turn.step as (e: unknown) => AsyncIterable<unknown>)({ turnId: 't', index: 0, model: 'm', messageCount: 1 })
  for await (const _ of stream) void _
}
const band = ($: Engine, isWorking: boolean) =>
  $.ui.mount({ plugin: 'emberline', surface: 'desktop', component: 'AbovePrompt', props: props(isWorking) })
/** Whether the band shows this, as text or in the bar's alt. */
const planSeen = async (ui: Pick<Mounted, 'find' | 'findAll'>, re: RegExp): Promise<boolean> =>
  (await ui.find({ type: 'Text', text: re })) !== undefined || (await ui.findAll({ type: 'Svg' })).some(s => re.test(String(s.props.alt)))

test('a plan shows its current step and count while a turn runs', async ($, on) => {
  await start($, on)
  await call($, UPDATE, { items: ITEMS, scope: 'first_task' })

  const ui = await band($, true)
  expect(await planSeen(ui, /1\/3 · Read the code/)).toBe(true)
  expect(await planSeen(ui, /0 of 3 steps done/)).toBe(true)
  await ui.unmount()
})

test('advance moves to the next step', async ($, on) => {
  await start($, on)
  await call($, UPDATE, { items: ITEMS, scope: 'first_task' })
  await call($, UPDATE, { advance: true })

  const ui = await band($, true)
  expect(await planSeen(ui, /2\/3 · Write the tests/)).toBe(true)
  expect(await planSeen(ui, /1 of 3 steps done/)).toBe(true)
  await ui.unmount()
})

test('a new list starts its own pace: no time left until one of its steps finishes', async ($, on) => {
  const clock = await start($, on)
  await call($, UPDATE, { items: ITEMS, scope: 'first_task' })
  await clock.advance(300_000)
  await call($, UPDATE, { advance: true })
  await call($, UPDATE, { items: ITEMS, scope: 'new_task' })

  const ui = await band($, true)
  expect(await planSeen(ui, /0 of 3 steps done/)).toBe(true)
  expect(await ui.find({ text: /left/ })).toBeUndefined()
  await ui.unmount()
})

test('advance starts the next pending step after the current one, leaving a skipped step pending, as the app does', async () => {
  const items = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'].map((content, i) => ({ content, status: i === 0 ? 'in_progress' : 'pending' }))
  // A BrandGuard run of 2026-12-09: the app answered each call with the step it had started.
  let p = applyPlan(null, { items }, 0)
  p = applyPlan(p, { done: [1], start: 3 }, 1_000)
  p = applyPlan(p, { advance: true }, 2_000)
  expect(p?.steps.findIndex(s => s.status === 'in_progress')).toBe(3)
  p = applyPlan(p, { advance: true }, 3_000)
  expect(p?.steps.findIndex(s => s.status === 'in_progress')).toBe(4)
  p = applyPlan(p, { done: [5], start: 6 }, 4_000)
  expect(p?.steps.map(s => s.status)).toEqual(['completed', 'pending', 'completed', 'completed', 'completed', 'in_progress', 'pending'])
})

test('advance from the last step goes back to one skipped earlier', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { done: [1], start: 3 }, 1_000)
  p = applyPlan(p, { advance: true }, 2_000)
  expect(p?.steps.map(s => s.status)).toEqual(['completed', 'in_progress', 'completed'])
})

test('done and start pick steps out of order, numbered from 1', async () => {
  const p = applyPlan(null, { items: ITEMS }, 0)
  const q = applyPlan(p, { done: [1, 2], start: 3 }, 1000)
  expect(q?.steps.map(s => s.status)).toEqual(['completed', 'completed', 'in_progress'])
})

test('an advance past the last step leaves nothing running', async () => {
  const p = applyPlan(null, { items: [{ content: 'One', status: 'in_progress' }] }, 0)
  const q = applyPlan(p, { advance: true }, 1000)
  expect(q?.steps.map(s => s.status)).toEqual(['completed'])
})

test('a step keeps the session it was handed to; an empty or non-text one is dropped', async () => {
  const p = applyPlan(null, { items: [
    { content: 'Fix', status: 'in_progress', session: 'bg-fix' },
    { content: 'Check', status: 'pending', session: '' },
    { content: 'Ship', status: 'pending', session: 7 },
  ] }, 0)
  expect(p?.steps.map(s => s.session)).toEqual(['bg-fix', undefined, undefined])
})

test('a progress call with no plan yet is ignored', async () => {
  expect(applyPlan(null, { advance: true }, 0)).toBeNull()
})

test('malformed items keep the plan as it stood', async () => {
  const p = applyPlan(null, { items: ITEMS }, 0)
  expect(applyPlan(p, { items: 'not a list' }, 1000)).toEqual(p)
})

test('no estimate until a step has finished', async () => {
  expect(etaMs(applyPlan(null, { items: ITEMS }, 0), 5000)).toBeNull()
})

test('the estimate is the median step time times the steps left, less the current step so far', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 60_000) // one step, 60s
  // Two steps left at 60s each, 15s into the current one.
  expect(etaMs(p, 75_000)).toBe(105_000)
})

test('the estimate never goes below zero', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 1000)
  // Two steps left, far past the median: the one still ahead remains.
  expect(etaMs(p, 900_000)).toBe(1000)
})

test('an input that is not an object leaves the plan alone', async () => {
  const plan = applyPlan(null, { items: ITEMS }, NOW)
  expect(applyPlan(plan, null, NOW)).toBe(plan)
  expect(applyPlan(plan, 'x', NOW)).toBe(plan)
})

test('a new list records when it started', async () => {
  expect(applyPlan(null, { items: ITEMS }, 5)?.startedAt).toBe(5)
})

test('a finished step keeps its time', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 60_000)
  expect(p?.steps[0]?.spentMs).toBe(60_000)
})

test('steps finished together share the time evenly', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { done: [1, 2], start: 3 }, 60_000)
  expect(p?.steps.map(s => s.spentMs)).toEqual([30_000, 30_000, undefined])
})

test('the list records when its last step finished', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  expect(p?.finishedAt).toBeUndefined()
  p = applyPlan(p, { advance: true }, 1_000)
  p = applyPlan(p, { advance: true }, 2_000)
  expect(p?.finishedAt).toBeUndefined()
  p = applyPlan(p, { advance: true }, 3_000)
  expect(p?.finishedAt).toBe(3_000)
  expect(isFinished(p!)).toBe(true)
  p = applyPlan(p, { done: [1] }, 9_000)
  expect(p?.finishedAt).toBe(3_000)
})

test('wrap_up stamps the finish', async () => {
  expect(wrapUpPlan(applyPlan(null, { items: ITEMS }, 0), 7_000)?.finishedAt).toBe(7_000)
})

const RESEND = [
  { content: 'Read the code', status: 'completed' },
  { content: 'Write the tests (renamed)', status: 'in_progress' },
  { content: 'Ship it', status: 'pending' },
]

test('a continuation re-send keeps the start and carries times by title', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 60_000)
  p = applyPlan(p, { items: RESEND, scope: 'continuation' }, 90_000)
  expect(p?.startedAt).toBe(0)
  expect(p?.steps[0]?.spentMs).toBe(60_000)
  expect(p?.steps[1]?.spentMs).toBeUndefined()
  expect(p?.durations).toEqual([60_000])
})

test('any other re-send starts fresh', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 60_000)
  p = applyPlan(p, { items: RESEND, scope: 'new_task' }, 90_000)
  expect(p?.startedAt).toBe(90_000)
  expect(p?.durations).toEqual([])
})

test('shown while open, then 30 s after the finish', async () => {
  const open = applyPlan(null, { items: ITEMS }, 0)
  expect(isShown(open, 0)).toBe(true)
  expect(isShown(open, 999_999_999)).toBe(true)
  const done = applyPlan(applyPlan(null, { items: [{ content: 'One', status: 'in_progress' }] }, 0), { advance: true }, 1_000)
  expect(done?.finishedAt).toBe(1_000)
  expect(isShown(done, 30_999)).toBe(true)
  expect(isShown(done, 31_000)).toBe(false)
  expect(isShown(null, 0)).toBe(false)
})

test('a continuation keeps a label by exact title', async () => {
  const p = applyPlan(null, { items: ITEMS }, 0)!
  p.steps[0]!.label = 'Read code'
  const resend = (scope: string) => applyPlan(p, { items: RESEND, scope }, 90_000)
  expect(resend('continuation')?.steps.map(s => s.label)).toEqual(['Read code', undefined, undefined])
  expect(resend('new_task')?.steps.map(s => s.label)).toEqual([undefined, undefined, undefined])
})

test('a step finishing records the move', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 1_000)
  expect(p?.slid).toEqual({ from: 0, at: 1_000 })
  p = applyPlan(p, { advance: true }, 2_000)
  expect(p?.slid).toEqual({ from: 1 / 3, at: 2_000 })
})

test('two moves at the same time are one, from where the first began', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 1_000)
  p = applyPlan(p, { advance: true }, 1_000)
  expect(p?.slid).toEqual({ from: 0, at: 1_000 })
})

test('a change that moves nothing keeps the last move', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 1_000)
  p = applyPlan(p, { start: 3 }, 1_500)
  expect(p?.slid).toEqual({ from: 0, at: 1_000 })
})

test('a reopened step moves the bar back', async () => {
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 1_000)
  const reopened = ITEMS.map((s, i) => ({ ...s, status: i === 0 ? 'in_progress' : 'pending' }))
  p = applyPlan(p, { items: reopened, scope: 'continuation' }, 2_000)
  expect(p?.slid).toEqual({ from: 1 / 3, at: 2_000 })
  expect(doneShare(p!)).toBe(0)
})

test('a new list has no move', async () => {
  expect(applyPlan(null, { items: ITEMS }, 0)?.slid).toBeUndefined()
  let p = applyPlan(null, { items: ITEMS }, 0)
  p = applyPlan(p, { advance: true }, 1_000)
  expect(p?.slid).toBeDefined()
  expect(applyPlan(p, { items: ITEMS, scope: 'new_task' }, 2_000)?.slid).toBeUndefined()
})

test('the slide counts for a second', async () => {
  const p = { ...applyPlan(null, { items: ITEMS }, 0)!, slid: { from: 0, at: 1_000 } }
  expect(slideFrom(p, 1_999)).toBe(0)
  expect(slideFrom(p, 2_000)).toBeUndefined()
})
