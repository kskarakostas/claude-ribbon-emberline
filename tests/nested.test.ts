import { expect, test } from 'claude-code/testing'

import { rowsOf } from '../hooks/agents'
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

test('startedBy stands in where nestedUnder is missing, and only there', async () => {
  expect(ids(nestedFrom([listed('a', { nestedUnder: undefined })], 'p', [], 900))).toEqual(['a'])
  expect(nestedFrom([listed('a', { nestedUnder: 'q' })], 'p', [], 900)).toEqual([])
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
