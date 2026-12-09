import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { cleanLabel, LABEL_SYSTEM, parseLabels, unlabelled, withLabels } from '../hooks/labels'
import { applyPlan } from '../hooks/plan'
import type { Plan } from '../types'

const UPDATE = 'mcp__ccd_turn__update_plan'
const NOW = Date.parse('2098-12-31T22:00:00Z')

const itemsOf = (titles: string[]) => titles.map((content, i) => ({ content, status: i === 0 ? 'in_progress' : 'pending' }))
const planOf = (titles: string[]): Plan => applyPlan(null, { items: itemsOf(titles) }, 0)!
const labelsOf = (plan: Plan) => plan.steps.map(s => s.label)

test('a label is cut to two words and 16 characters', async () => {
  for (const [text, label] of [
    ['Fix fallback flag', 'Fix fallback'],
    ['Inventory cleanup', 'Inventory'],
    ['Waves 1, 2, 5 merged', 'Waves 1'],
    ['Update CLAUDE.md', 'Update CLAUDE.md'],
    ['Verify, merge, push', 'Verify merge'],
    ['"Ship it."', 'Ship it'],
    ['Deploy - prod', 'Deploy prod'],
    ['Έλεγχος ροής', 'Έλεγχος ροής'],
    ['...', ''],
    ['', ''],
    ['abcdefghijklmnopqrstuvwxyzabcd', 'abcdefghijklmnop'],
  ] as const) expect(cleanLabel(text)).toBe(label)
})

test('a reply counts only as an array of that many strings', async () => {
  expect(parseLabels('["A","B"]', 2)).toEqual(['A', 'B'])
  expect(parseLabels('```json\n["A","B"]\n```', 2)).toEqual(['A', 'B'])
  expect(parseLabels('```\n["A","B"]\n```\n', 2)).toEqual(['A', 'B'])
  expect(parseLabels('["A","B"]', 3)).toBeNull()
  expect(parseLabels('["A",2]', 2)).toBeNull()
  expect(parseLabels('{"length":2}', 2)).toBeNull()
  expect(parseLabels('sorry', 2)).toBeNull()
  expect(parseLabels('[', 2)).toBeNull()
})

test('labels land by exact title', async () => {
  const plan = withLabels(planOf(['Check', 'Ship it', 'Check', 'Tidy']), ['Check', 'Gone', 'Tidy'], ['Verify', 'Lost', ''])
  expect(labelsOf(plan)).toEqual(['Verify', undefined, 'Verify', undefined])
  expect(plan.steps.map(s => s.content)).toEqual(['Check', 'Ship it', 'Check', 'Tidy'])
})

test('the titles to label are the distinct ones with none, in order', async () => {
  const plan = withLabels(planOf(['Check', 'Ship it', 'Tidy', 'Ship it']), ['Check'], ['Verify'])
  expect(unlabelled(plan)).toEqual(['Ship it', 'Tidy'])
})

type Request = { model: string; effort: string; maxTokens: number; timeoutMs: number; system: string; prompt: string }
const answered = (text: string) => ({ isAnswered: true, text, usage: {} })
const GOOD = answered('["Read code","Ship"]')
const ITEMS = itemsOf(['Read the code', 'Ship it'])

let uses: object[] = []
/** Starts a session whose Haiku replies with what `answer` gives for each request, counted from 0. */
const start = async ($: Engine, on: On, answer: (n: number) => unknown = () => GOOD) => {
  const asked: Request[] = []
  const told: string[] = []
  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('ui.toast', (_, e) => {
    told.push(e.text)
    return { value: undefined } as never
  })
  on('ui.notify', (_, e) => {
    told.push(e.text)
    return { value: { isSent: true, channel: 'test' } } as never
  })
  on('model.complete', async (_, e) => {
    asked.push(e as never)
    return { value: await answer(asked.length - 1) } as never
  })
  on('turn.step', async function* () {
    return { turnId: 't', index: 0, answer: '', toolUses: uses, stopReason: 'tool_use', usage: null } as never
  })
  await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/work' })
  return { asked, told, settle: () => clock.advance(0) }
}
const say = async ($: Engine, input: object, agentId?: string) => {
  uses = [{ name: UPDATE, input }]
  const stream = ($.turn.step as (e: unknown) => AsyncIterable<unknown>)({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId })
  for await (const _ of stream) void _
}
const band = ($: Engine) =>
  $.ui.mount({
    plugin: 'emberline',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 8, bodyColumns: 100, scroll: { offset: 0, bodyRows: 8 }, view: {} } as const,
  })
/** The pill's label as drawn, if it has one. */
const pillLabel = async (ui: Pick<Mounted, 'findAll'>): Promise<string | undefined> => {
  const bar = (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.source)).find(s => s.includes('class="pill-text"'))
  expect(bar).toBeDefined()
  return bar!.match(/class="pill-label"[^>]*>(.*?)</)?.[1]
}
const titlesOf = (r: Request | undefined): unknown => JSON.parse(r!.prompt)

test('a new list asks once, for its titles', async ($, on) => {
  const { asked, settle } = await start($, on)
  const ui = await band($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await settle()

  expect(asked.length).toBe(1)
  const { model, effort, maxTokens, timeoutMs, system } = asked[0]!
  expect({ model, effort, maxTokens, timeoutMs, system }).toEqual({ model: 'haiku', effort: 'low', maxTokens: 400, timeoutMs: 8000, system: LABEL_SYSTEM })
  expect(titlesOf(asked[0])).toEqual(['Read the code', 'Ship it'])
  expect(await pillLabel(ui)).toBe('Read code')
  await ui.unmount()
})

test('progress asks nothing; a continuation asks only for new titles', async ($, on) => {
  const { asked, settle } = await start($, on, n => (n === 0 ? GOOD : answered('["Tidy"]')))
  await say($, { items: ITEMS, scope: 'first_task' })
  await settle()
  await say($, { advance: true })
  await settle()
  expect(asked.length).toBe(1)

  await say($, { items: ITEMS, scope: 'continuation' })
  await settle()
  expect(asked.length).toBe(1)

  await say($, { items: [...ITEMS, { content: 'Tidy up', status: 'pending' }], scope: 'continuation' })
  await settle()
  expect(asked.length).toBe(2)
  expect(titlesOf(asked[1])).toEqual(['Tidy up'])
})

test('a subagent list asks nothing', async ($, on) => {
  const { asked, settle } = await start($, on)
  await say($, { items: ITEMS, scope: 'first_task' }, 'a1')
  await settle()
  expect(asked.length).toBe(0)
})

for (const [name, answer] of [
  ['rejection', () => Promise.reject(new Error('refused'))],
  ['unanswered request', () => ({ isAnswered: false, reason: 'timeout' })],
  ['malformed answer', () => answered('sorry')],
] as const) {
  test(`a failed or malformed answer leaves the number: ${name}`, async ($, on) => {
    const { asked, told, settle } = await start($, on, n => (n === 0 ? answer() : GOOD))
    const ui = await band($)
    await say($, { items: ITEMS, scope: 'first_task' })
    await settle()
    expect(asked.length).toBe(1)
    expect(await pillLabel(ui)).toBeUndefined()

    // Progress does not retry; the next list does.
    await say($, { advance: true })
    await settle()
    expect(asked.length).toBe(1)
    expect(await pillLabel(ui)).toBeUndefined()
    await say($, { items: ITEMS, scope: 'continuation' })
    await settle()
    expect(asked.length).toBe(2)
    expect(await pillLabel(ui)).toBe('Read code')
    expect(told).toEqual([])
    await ui.unmount()
  })
}

test('a turn does not wait for the labels', async ($, on) => {
  const { asked, settle } = await start($, on, () => new Promise(() => {}))
  const ui = await band($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await settle()
  expect(asked.length).toBe(1)
  expect(await pillLabel(ui)).toBeUndefined()
  await ui.unmount()
})

test('a late answer changes nothing on a replaced list', async ($, on) => {
  let release!: (value: unknown) => void
  const held = new Promise(r => { release = r })
  const { asked, settle } = await start($, on, n => (n === 0 ? held : { isAnswered: false, reason: 'timeout' }))
  const ui = await band($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { items: itemsOf(['Fix login', 'Merge']), scope: 'new_task' })
  expect(asked.length).toBe(2)
  release(GOOD)
  await settle()

  expect(await pillLabel(ui)).toBeUndefined()
  await say($, { advance: true })
  expect(await pillLabel(ui)).toBeUndefined()
  await ui.unmount()
})

test('a late answer still labels a title the new list kept', async ($, on) => {
  let release!: (value: unknown) => void
  const held = new Promise(r => { release = r })
  const { settle } = await start($, on, n => (n === 0 ? held : { isAnswered: false, reason: 'timeout' }))
  const ui = await band($)
  await say($, { items: ITEMS, scope: 'first_task' })
  await say($, { items: itemsOf(['Fix login', 'Ship it']), scope: 'new_task' })
  release(GOOD)
  await settle()

  expect(await pillLabel(ui)).toBeUndefined()
  await say($, { advance: true })
  expect(await pillLabel(ui)).toBe('Ship')
  await ui.unmount()
})
