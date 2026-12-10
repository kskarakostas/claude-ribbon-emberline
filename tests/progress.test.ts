import { expect, test } from 'claude-code/testing'

import { FINISH_SHOW_MS } from '../hooks/plan'
import { isNestedIn, panelWords, parseProgress, progressKey, progressOf, sameProgress, shareOf, stepText } from '../hooks/progress'
import type { NestedRun, Plan, PlanStep, Progress } from '../types'

const LIST = { done: 3, total: 8, step: 4, label: 'Evaluation' }
/** Eight steps, the first `done` of them finished and the next one in progress. */
const plan = (done: number, o: Partial<Plan> = {}): Plan => ({
  steps: Array.from({ length: 8 }, (_, i): PlanStep => ({
    content: `Step ${i + 1}`,
    status: i < done ? 'completed' : i === done ? 'in_progress' : 'pending',
    ...(i === 3 ? { label: 'Evaluation' } : {}),
  })),
  startedAt: 0,
  stepStartedAt: 0,
  durations: [],
  ...o,
})
const text = (body: string) => [{ type: 'text', text: body }]

test("progress is the list's, while it shows", async () => {
  expect(progressOf(plan(3), 'Bash', 900)).toStrictEqual({ tool: 'Bash', list: LIST })
  expect(progressOf(plan(0), undefined, 900)).toStrictEqual({ list: { done: 0, total: 8, step: 1 } })
})

test('with no list, the tool alone', async () => {
  expect(progressOf(null, 'Bash', 900)).toStrictEqual({ tool: 'Bash' })
  expect(progressOf(null, undefined, 900)).toStrictEqual({})
})

test('a finished list is full, and goes when it no longer shows', async () => {
  const all = plan(8, { finishedAt: 1_000 })
  expect(progressOf(all, undefined, 1_000)).toStrictEqual({ list: { done: 8, total: 8, step: 8 } })
  expect(progressOf(all, undefined, 1_000 + FINISH_SHOW_MS)).toStrictEqual({})
})

test('a saved entry reads back', async () => {
  for (const p of [progressOf(plan(3), 'Bash', 1), progressOf(plan(0), undefined, 1), { tool: 'Bash' }, {}]) {
    expect(parseProgress(JSON.parse(JSON.stringify({ ...p, at: 5 })))).toStrictEqual(p)
  }
})

test('an entry that is no entry is none', async () => {
  for (const value of [undefined, null, 7, 'x', [], [LIST]]) expect(parseProgress(value)).toBeUndefined()
})

test('a part of another shape is dropped, and the rest kept', async () => {
  for (const bad of [{ step: 9 }, { step: 0 }, { total: 0 }, { done: -1 }, { done: 9 }, { done: 1.5 }, { step: '4' }, { total: null }]) {
    expect(parseProgress({ tool: 'Bash', list: { ...LIST, ...bad } })).toStrictEqual({ tool: 'Bash' })
  }
  expect(parseProgress({ tool: 'Bash', list: 'x' })).toStrictEqual({ tool: 'Bash' })
  expect(parseProgress({ tool: 'Bash', list: null })).toStrictEqual({ tool: 'Bash' })
  const { label, ...unlabelled } = LIST
  for (const bad of [7, '', null]) expect(parseProgress({ tool: bad, list: { ...LIST, label: bad } })).toStrictEqual({ list: unlabelled })
})

test('a changed entry is told from the same one', async () => {
  const p: Progress = { tool: 'Bash', list: LIST }
  expect(sameProgress(undefined, undefined)).toBe(true)
  expect(sameProgress(p, { list: { ...LIST }, tool: 'Bash' })).toBe(true)
  for (const other of [undefined, {}, { tool: 'Bash' }, { list: LIST }, { ...p, tool: 'Read' }, ...Object.entries({ done: 4, total: 9, step: 5, label: 'x' }).map(([k, v]) => ({ ...p, list: { ...LIST, [k]: v } }))]) {
    expect(sameProgress(p, other as Progress | undefined)).toBe(false)
  }
})

test('the step reads as words', async () => {
  expect(stepText({ list: LIST })).toBe('4/8 Evaluation')
  expect(stepText({ list: { done: 0, total: 8, step: 1 } })).toBe('1/8')
  expect(stepText({ tool: 'Bash' })).toBe('')
  expect(stepText(undefined)).toBe('')
})

test('the share is done over total', async () => {
  expect(shareOf({ list: LIST })).toBe(0.375)
  expect(shareOf({ list: { done: 8, total: 8, step: 8 } })).toBe(1)
  expect(shareOf({ tool: 'Bash' })).toBe(0)
  expect(shareOf(undefined)).toBe(0)
})

test('each session has a key of its own', async () => {
  expect(progressKey('local_a')).toBe('progress:local_a')
})

test('whether this session is nested', async () => {
  const says = (session: object) => isNestedIn(text(JSON.stringify(session)))
  expect(says({ sessionId: 'a', state: 'working', nestedUnder: 'p', parentSessionId: 'p' })).toBe(true)
  expect(says({ sessionId: 'a', state: 'working' })).toBe(false)
  // Moved out to the top level: its parent stays named.
  expect(says({ sessionId: 'a', state: 'working', parentSessionId: 'p' })).toBe(false)
  // The app's window cannot say: neither the place nor the state.
  expect(says({ sessionId: 'a', parentSessionId: 'p' })).toBe(true)
  expect(says({ sessionId: 'a', parentSessionId: 'p', detached: true })).toBe(false)
  expect(says({ sessionId: 'a' })).toBe(false)
  for (const content of [text('oops'), text('[]'), text('7'), text('null'), [], [{ type: 'image' }]]) expect(isNestedIn(content)).toBeNull()
})

test("the panel's words", async () => {
  const run = (o: Partial<NestedRun>): NestedRun => ({ id: 'a', title: 'A', isWaiting: false, seenAt: 0, ...o })
  expect(panelWords(run({}), 20_000)).toBe('working · 20s')
  expect(panelWords(run({ progress: { tool: 'Bash' } }), 20_000)).toBe('working · Bash · 20s')
  expect(panelWords(run({ progress: { tool: 'mcp__x__getIssue', list: LIST } }), 20_000)).toBe('4/8 Evaluation · getIssue · 20s')
  expect(panelWords(run({ isWaiting: true, progress: { tool: 'Bash', list: LIST } }), 20_000)).toBe('needs you · 4/8 Evaluation · 20s')
  expect(panelWords(run({ isWaiting: true }), 20_000)).toBe('needs you · 20s')
})
