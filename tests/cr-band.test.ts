import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { MUTED, WARN } from '../hooks/cache-art'
import { EMPTY_FIELDS, notePayload, parkPayload, parseDue, parseWhen, taskPayload, taskText } from '../hooks/cr'

// The Control Room group in the expanded view: the ledger's `ribbon` answer, read at the session's start,
// at each main turn's end and every 5 minutes, drawn as a status line and a due badge.

const NOW = Date.parse('2098-12-31T22:00:00Z')
const WINDOWS = [
  { kind: 'five_hour', percentUsed: 18, resetsAt: '2099-01-01T01:29:00Z' },
  { kind: 'seven_day', percentUsed: 1 },
]
const PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 12,
  bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 12 },
  view: {},
} as const
const WARM_IDLE = 18 * 60 // warm: the card starts folded
const COLD_IDLE = (3 * 24 + 9) * 3600 // cold: the card starts open
const LEDGER = '/home/k/.claude/skills/cr-park/scripts/ledger.py'
const GTASK = '/home/k/.claude/skills/cr-task/scripts/gtask.py'
const ROOT = '/work'
const RIBBON = {
  parked: null,
  mine: { note: 2, handoff: 1, relay: [{ park_id: 'r1', title: 'ask', reply: 'accept' }] },
  due: 3,
}
const STATUS = '2 notes | 1 handoff | relay accepted'
const CR_TEXT = /control room|\d+ due/i
/** The desktop group's label, set like the card's section headers. */
const LABEL = 'CONTROL ROOM'

type Answer = { exitCode: number; stdout: string; stderr?: string } | 'reject'
const ok = (body: unknown): Answer => ({ exitCode: 0, stdout: JSON.stringify(body) })

/**
 * Starts a session with the cache resumed (cold opens the card, warm keeps it folded), the ledger present or
 * not, and `ribbon` answering as given (or as a function gives at each call). Any other ledger subcommand
 * goes to `ledger`, refused when there is none. Control Room's gtask.py is there when `hasGtask` says so (at
 * each check, when a function), and its runs go to `gtask`. Returns the clock, the argument vectors of the
 * ledger and gtask runs, and the toasts.
 */
const start = async (
  $: Engine,
  on: On,
  opts: {
    hasLedger?: boolean
    answer?: Answer | (() => Answer)
    ledger?: (args: string[]) => Answer | Promise<Answer>
    hasGtask?: boolean | (() => boolean)
    gtask?: (args: string[]) => Answer | Promise<Answer>
    /** Whether the session's id can be read now; it can unless this says otherwise. */
    hasId?: () => boolean
    idle?: number
    withCache?: boolean
  } = {},
) => {
  const { hasLedger = true, answer = ok(RIBBON), ledger, hasGtask = false, gtask, hasId = () => true, idle = COLD_IDLE, withCache = true } = opts
  const gtaskThere = () => (typeof hasGtask === 'function' ? hasGtask() : hasGtask)
  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  const runs: string[][] = []
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: WINDOWS } }))
  on('classic.SessionStart', () => ({}))
  on('turn.complete', () => ({ text: '' }) as never)
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/k' : undefined }))
  on('fs.exists', (_, e) => ({ value: (hasLedger && e.path === LEDGER) || (gtaskThere() && e.path === GTASK) }))
  on('session.id', () => (hasId() ? { value: 'cli-now' } : { deny: 'no session id' }))
  on('session.root', () => ({ value: ROOT }))
  on('process.run', async (_, e) => {
    if (e.argv[1] === GTASK) {
      runs.push([...e.argv])
      // Only `add`, with the session's id for the origin line, and room for the script's own timeouts.
      if (e.argv[0] !== 'python3' || e.argv[2] !== 'add' || e.init?.env?.CLAUDE_CODE_SESSION_ID !== 'cli-now' || e.init?.timeoutMs !== 90_000 || gtask === undefined) return { deny: 'wrong call' }
      const a = await gtask(e.argv.slice(2))
      if (a === 'reject') return { deny: 'timed out' }
      return { value: { exitCode: a.exitCode, stdout: a.stdout, stderr: a.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[1] !== LEDGER) return { deny: 'not the ledger' }
    runs.push([...e.argv])
    // The ledger knows the session only by this variable, so every run must carry the current id.
    if (e.argv[0] !== 'python3' || e.init?.env?.CLAUDE_CODE_SESSION_ID !== 'cli-now') return { deny: 'wrong call' }
    const args = e.argv.slice(2)
    const isRibbon = args.join(' ') === 'ribbon'
    if (!isRibbon && ledger === undefined) return { deny: 'wrong call' }
    const a = isRibbon ? (typeof answer === 'function' ? answer() : answer) : await ledger!(args)
    if (a === 'reject') return { deny: 'timed out' }
    return { value: { exitCode: a.exitCode, stdout: a.stdout, stderr: a.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  if (withCache) await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: idle, context_tokens: 770000, model: 'claude-opus-5-5' })
  // The first read is not awaited by the session's start.
  await clock.settle()
  return { clock, runs, toasts }
}

const mount = ($: Engine, surface: 'desktop' | 'mobile' | 'terminal' | 'vscode') =>
  $.ui.mount({ plugin: 'emberline', surface, component: 'AbovePrompt', props: PROPS })

test('no ledger: no Control Room text on desktop or mobile', async ($, on) => {
  const { runs } = await start($, on, { hasLedger: false })
  expect(runs.length).toBe(0)
  for (const surface of ['desktop', 'mobile'] as const) {
    const band = await mount($, surface)
    expect(await band.find({ key: 'card' })).toBeDefined()
    expect(await band.find({ text: CR_TEXT })).toBeUndefined()
    expect(await band.find({ key: 'cr-group' })).toBeUndefined()
    await band.unmount()
  }
})

test('ribbon answering: status line and badge in the group row on desktop', async ($, on) => {
  const { runs } = await start($, on)
  expect(runs).toEqual([['python3', LEDGER, 'ribbon']])
  const band = await mount($, 'desktop')
  const group = JSON.stringify(await band.find({ key: 'cr-group' }))
  expect(group).toContain(LABEL)
  expect(group).toContain(STATUS)
  expect(await band.find({ text: LABEL })).toBeDefined()
  expect((await band.find({ key: 'cr-status' }))?.text).toBe(STATUS)
  // Plain text, never a link: a remote surface draws any href but https: as plain text. No "CR": the label says it.
  expect((await band.find({ key: 'cr-due' }))?.text).toBe('3 due')
  await band.unmount()
})

type Drawn = { key?: unknown; props?: Record<string, unknown>; children?: unknown[] } | string | null | undefined
/** Every key in a drawn element and under it, in drawing order: the found element carries `key`, its children `props.key`. */
const keysIn = (d: Drawn): string[] => {
  if (d === null || d === undefined || typeof d === 'string') return []
  const key = d.key ?? d.props?.key
  return [...(typeof key === 'string' ? [key] : []), ...(d.children ?? []).flatMap(c => keysIn(c as Drawn))]
}
const CR_KEYS = ['cr-park', 'cr-note', 'cr-handoff', 'cr-status', 'cr-due']

test('desktop: the group is its own wrapping row under the card, the side column keeps the settings only', async ($, on) => {
  await start($, on)
  const band = await mount($, 'desktop')
  const column = (await band.find({ key: 'expanded' })) as Drawn
  const columnKeys = keysIn(column)
  expect(columnKeys).toContain('set-warn')
  for (const key of CR_KEYS) expect(columnKeys).not.toContain(key)
  expect(JSON.stringify(column)).not.toMatch(/control room/i)
  const group = (await band.find({ key: 'cr-group' })) as Exclude<Drawn, string | null | undefined>
  expect(group).toBeDefined()
  expect(keysIn(group)).toEqual(expect.arrayContaining(CR_KEYS))
  expect(JSON.stringify(group)).toContain(LABEL)
  // Clear of the card above; label and buttons left, status and due count right, each part wrapping.
  expect(group.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginTop: 1 })
  const parts = (group.children ?? []) as Exclude<Drawn, string | null | undefined>[]
  expect(parts.length).toBe(2)
  for (const part of parts) expect(part.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' })
  expect(keysIn(parts[0])).toEqual(expect.arrayContaining(['cr-park', 'cr-note', 'cr-handoff']))
  expect(keysIn(parts[1])).toEqual(expect.arrayContaining(['cr-status', 'cr-due']))
  // The label set like the card's section headers (IN CACHE, USAGE LIMITS).
  expect((parts[0]!.children ?? [])[0]).toMatchObject({ type: 'Text', props: { color: MUTED, size: 'caption', weight: 'semibold' }, children: [LABEL] })
  const textIn = async (key: string) => ((await band.find({ key })) as Exclude<Drawn, string | null | undefined>).children?.[0]
  expect(await textIn('cr-status')).toMatchObject({ type: 'Text', props: { color: MUTED, size: 'footnote' }, children: [STATUS] })
  expect(await textIn('cr-due')).toMatchObject({ type: 'Text', props: { color: WARN }, children: ['3 due'] })
  // Not inside the card row: under it, and above an open form.
  expect(keysIn((await band.find({ key: 'card-row' })) as Drawn)).not.toContain('cr-group')
  await band.press({ key: 'cr-note' })
  const order = keysIn((await band.find({ key: 'card' })) as Drawn).filter(k => ['card-row', 'cr-group', 'cr-form'].includes(k))
  expect(order).toEqual(['card-row', 'cr-group', 'cr-form'])
  await band.unmount()
})

test('desktop: nothing open draws no line, the badge still shows', async ($, on) => {
  await start($, on, { answer: ok({ ...RIBBON, mine: { note: 0, handoff: 0, relay: [] } }) })
  const band = await mount($, 'desktop')
  expect(await band.find({ text: LABEL })).toBeDefined()
  expect((await band.find({ key: 'cr-due' }))?.text).toBe('3 due')
  expect(await band.find({ key: 'cr-status' })).toBeUndefined()
  await band.unmount()
})

test('desktop: nothing due draws no badge', async ($, on) => {
  await start($, on, { answer: ok({ ...RIBBON, due: 0 }) })
  const band = await mount($, 'desktop')
  expect((await band.find({ key: 'cr-status' }))?.text).toBe(STATUS)
  expect(await band.find({ text: /\d+ due/ })).toBeUndefined()
  expect(await band.find({ key: 'cr-due' })).toBeUndefined()
  await band.unmount()
})

test('mobile: status line and badge, no buttons', async ($, on) => {
  await start($, on)
  const band = await mount($, 'mobile')
  expect((await band.find({ key: 'cr-status' }))?.text).toBe(STATUS)
  expect((await band.find({ key: 'cr-due' }))?.text).toBe('CR 3 due')
  expect(await band.find({ key: 'cr-park' })).toBeUndefined()
  expect(await band.find({ text: /control room/i })).toBeUndefined()
  await band.unmount()
})

// Old ledger exiting 2, a crash, or a rejected run: the group hides and no hook throws (the band still draws).
for (const [name, answer] of [
  ['an old ledger exiting 2', { exitCode: 2, stdout: '', stderr: 'usage: ledger.py {show,park,add,done} ...' }],
  ['a crash', { exitCode: 1, stdout: '', stderr: 'Traceback (most recent call last):' }],
  ['output that is not JSON', { exitCode: 0, stdout: 'not json' }],
  ['a malformed view', ok({ ...RIBBON, due: 'three' })],
  ['a rejected run', 'reject'],
] as [string, Answer][]) {
  test(`${name}: group hidden, the band still draws`, async ($, on) => {
    await start($, on, { answer })
    for (const surface of ['desktop', 'mobile'] as const) {
      const band = await mount($, surface)
      expect(await band.find({ key: 'card' })).toBeDefined()
      expect(await band.find({ text: CR_TEXT })).toBeUndefined()
      await band.unmount()
    }
  })
}

test('a failed refresh hides a group that was showing', async ($, on) => {
  let answer: Answer = ok(RIBBON)
  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: WINDOWS } }))
  on('classic.SessionStart', () => ({}))
  on('turn.complete', () => ({ text: '' }) as never)
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/k' : undefined }))
  on('fs.exists', () => ({ value: true }))
  on('session.id', () => ({ value: 'cli-now' }))
  on('process.run', () =>
    answer === 'reject'
      ? { deny: 'timed out' }
      : { value: { exitCode: answer.exitCode, stdout: answer.stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } },
  )
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: COLD_IDLE, context_tokens: 770000, model: 'claude-opus-5-5' })
  await clock.settle()
  const band = await mount($, 'desktop')
  expect(await band.find({ text: LABEL })).toBeDefined()
  answer = 'reject'
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ reason: 'answer', answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't' })
  await clock.settle()
  const after = await mount($, 'desktop')
  expect(await after.find({ text: CR_TEXT })).toBeUndefined()
  await band.unmount()
  await after.unmount()
})

test('refreshes on turn.complete and on the 5-minute clock', async ($, on) => {
  const { clock, runs } = await start($, on)
  expect(runs.length).toBe(1)
  const turnEnd = (agentId?: string) =>
    ($.turn.complete as (e: unknown) => Promise<unknown>)({ reason: 'answer', answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't', ...(agentId ? { agentId } : {}) })
  await turnEnd()
  await clock.settle()
  expect(runs.length).toBe(2)
  // A subagent's turn is not this session's turn.
  await turnEnd('a1')
  await clock.settle()
  expect(runs.length).toBe(2)
  await clock.advance(299_000)
  expect(runs.length).toBe(2)
  await clock.advance(1_000)
  expect(runs.length).toBe(3)
  await clock.advance(300_000)
  expect(runs.length).toBe(4)
})

test('terminal: nothing', async ($, on) => {
  await start($, on)
  const band = await mount($, 'terminal')
  expect(await band.find({ text: CR_TEXT })).toBeUndefined()
  await band.unmount()
})

test('card folded or not yet drawable: no group', async ($, on) => {
  await start($, on, { idle: WARM_IDLE })
  const band = await mount($, 'desktop')
  expect(await band.find({ key: 'card' })).toBeUndefined()
  expect(await band.find({ text: CR_TEXT })).toBeUndefined()
  await band.press({ key: 'cache-fold' })
  expect(await band.find({ text: LABEL })).toBeDefined()
  await band.unmount()
})

test('before the first reply the card cannot draw: no group', async ($, on) => {
  const { runs } = await start($, on, { withCache: false })
  expect(runs.length).toBe(1)
  for (const surface of ['desktop', 'mobile'] as const) {
    const band = await mount($, surface)
    expect(await band.find({ key: 'card' })).toBeUndefined()
    expect(await band.find({ text: CR_TEXT })).toBeUndefined()
    await band.unmount()
  }
})

// Tier 1: Park, Unpark and Note, saved by running the ledger, no model turn.

const WAKE = '2099-01-06T09:00:00+02:00'
const PARK_ITEM = { park_id: 'a1b2c3d4', kind: 'blocked', status: 'parked', waiting_on: 'Maria', expecting: 'the CSV', wake_at: WAKE, wake_kind: 'date', wake_mode: 'remind' }
const NOTE_ITEM = { park_id: 'b2c3d4e5', kind: 'note', status: 'parked', wake_at: WAKE, wake_kind: 'review' }
const PARKED_RIBBON = {
  ...RIBBON,
  parked: { park_id: 'a1b2c3d4', waiting_on: 'Maria', expecting: 'the CSV', wake_at: WAKE, wake_kind: 'date', wake_mode: 'remind', status: 'parked' },
}
const MARIA = { who: 'Maria', what: 'the CSV', when: 'Tue 09:00' }
const fail = (error: string): Answer => ({ exitCode: 1, stdout: JSON.stringify({ error }) })

type Band = Awaited<ReturnType<typeof mount>>
/** The ledger runs that are not the view's read. */
const writes = (runs: string[][]) => runs.filter(r => r[1] === LEDGER && r[2] !== 'ribbon')
/** Types each field as a person does, without Enter. */
const fill = async (band: Band, fields: Record<string, string>) => {
  for (const [name, text] of Object.entries(fields)) await band.input({ key: `cr-f-${name}`, text, kind: 'change' })
}
const wakeOf = (text: string): string => {
  const w = parseWhen(text, NOW)
  if (!('wakeAt' in w) || w.wakeAt === null) throw new Error(`no wake time in ${text}`)
  return w.wakeAt
}
const payloadOf = (run: string[] | undefined) => JSON.parse(run?.[4] ?? 'null') as Record<string, string>

test('Park then Save writes a remind park through the ledger', async ($, on) => {
  let ribbon: unknown = RIBBON
  const { runs, toasts, clock } = await start($, on, {
    answer: () => ok(ribbon),
    ledger: () => {
      ribbon = PARKED_RIBBON
      return ok(PARK_ITEM)
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.press({ key: 'cr-save' })
  await clock.settle()
  const saved = writes(runs)
  expect(saved.length).toBe(1)
  expect(saved[0]!.slice(0, 4)).toEqual(['python3', LEDGER, 'park', '--json'])
  expect(saved[0]!.length).toBe(5)
  const payload = payloadOf(saved[0])
  expect(payload).toEqual(parkPayload({ ...EMPTY_FIELDS, ...MARIA }, wakeOf('Tue 09:00')))
  expect(payload.wake_at).toBe(wakeOf('Tue 09:00'))
  expect(payload.wake_mode).toBeUndefined()
  // The stored wake time in local words; the literal holds only where WAKE is 09:00 local, as in Europe/Athens.
  expect(toasts.at(-1)).toMatch(/^Parked a1b2c3d4: wakes \w{3} \d{1,2} \w{3} \d{2}:\d{2}$/)
  if (new Date(WAKE).getTimezoneOffset() === -120) expect(toasts.at(-1)).toBe('Parked a1b2c3d4: wakes Tue 6 Jan 09:00')
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  // The view is read again after the save: Unpark now stands where Park was.
  expect(runs.at(-1)).toEqual(['python3', LEDGER, 'ribbon'])
  expect(await band.find({ key: 'cr-unpark' })).toBeDefined()
  expect(await band.find({ key: 'cr-park' })).toBeUndefined()
  await band.unmount()
})

test('Enter in a field saves like Save', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, { who: 'Maria', when: 'Tue 09:00' })
  // A submit reaches only onSubmit, so the field's text must be kept from it before the save reads it.
  await band.input({ key: 'cr-f-what', text: 'the CSV' })
  await clock.settle()
  const saved = writes(runs)
  expect(saved.length).toBe(1)
  expect(payloadOf(saved[0])).toEqual(parkPayload({ ...EMPTY_FIELDS, ...MARIA }, wakeOf('Tue 09:00')))
  expect(toasts.at(-1)).toMatch(/^Parked a1b2c3d4: wakes /)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.unmount()
})

test('Fire mode adds wake_mode and fire_message', async ($, on) => {
  const { runs, clock } = await start($, on, { ledger: () => ok({ ...PARK_ITEM, wake_mode: 'fire' }) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.select({ key: 'cr-f-mode', value: 'fire' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  const payload = payloadOf(writes(runs)[0])
  expect(payload).toEqual(parkPayload({ ...EMPTY_FIELDS, ...MARIA, mode: 'fire' }, wakeOf('Tue 09:00')))
  expect(payload.wake_mode).toBe('fire')
  expect(payload.fire_message).toBe('The wake time you set when parking has come.')
  await band.unmount()
})

test('Fire mode with an empty When refuses with a toast, no ledger call, form and fields kept', async ($, on) => {
  // Without a time the ledger gives the review default, which folds to review_due: the pane auto-fires only due.
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok({ ...PARK_ITEM, wake_mode: 'fire' }) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, { who: 'Maria', what: 'the CSV' })
  await band.select({ key: 'cr-f-mode', value: 'fire' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(writes(runs).length).toBe(0)
  expect(toasts.at(-1)).toBe('Not saved: Fire needs a When')
  expect(await band.find({ key: 'cr-form' })).toBeDefined()
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('Maria')
  expect((await band.find({ key: 'cr-f-what' }))?.text).toBe('the CSV')
  await band.unmount()
})

test('a missing required field refuses with a toast and no ledger call', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, { who: 'Maria' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(writes(runs).length).toBe(0)
  expect(toasts.at(-1)).toContain('Expecting')
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('Maria')
  await band.unmount()
})

test('a bad When refuses with a toast, fields kept', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, { ...MARIA, when: 'someday' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(writes(runs).length).toBe(0)
  expect(toasts.at(-1)).toMatch(/^Not saved: When must be HH:MM/)
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('someday')
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('Maria')
  await band.unmount()
})

test('a ledger error keeps the form and its text', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => fail('local_id is required for a fire park (desktop sessions only)') })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(writes(runs).length).toBe(1)
  expect(toasts.at(-1)).toBe('Not saved: local_id is required for a fire park (desktop sessions only)')
  expect(await band.find({ key: 'cr-form' })).toBeDefined()
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('Maria')
  expect((await band.find({ key: 'cr-f-what' }))?.text).toBe('the CSV')
  await band.unmount()
})

test('a rejected run keeps the form and its text', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => 'reject' })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(writes(runs).length).toBe(1)
  expect(toasts.at(-1)).toMatch(/^Not saved: .*timed out/)
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('Maria')
  await band.unmount()
})

test('Save twice while the first runs makes one ledger call', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { runs, toasts, clock } = await start($, on, {
    ledger: async () => {
      await gate
      return ok(PARK_ITEM)
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.press({ key: 'cr-save' })
  await band.press({ key: 'cr-save' })
  await band.input({ key: 'cr-f-what', text: 'the CSV' })
  release()
  await clock.settle()
  expect(writes(runs).length).toBe(1)
  expect(toasts.filter(t => t.startsWith('Parked')).length).toBe(1)
  await band.unmount()
})

test('Cancel clears the fields and closes the form', async ($, on) => {
  const { runs } = await start($, on, { ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.press({ key: 'cr-cancel' })
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.press({ key: 'cr-park' })
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('')
  expect(writes(runs).length).toBe(0)
  await band.unmount()
})

test('pressing Note while Park is open switches forms', async ($, on) => {
  await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  expect(await band.find({ key: 'cr-f-who' })).toBeDefined()
  expect(await band.find({ key: 'cr-f-mode' })).toBeDefined()
  await band.press({ key: 'cr-note' })
  expect(await band.find({ key: 'cr-f-text' })).toBeDefined()
  expect(await band.find({ key: 'cr-f-close' })).toBeDefined()
  expect(await band.find({ key: 'cr-f-when' })).toBeDefined()
  expect(await band.find({ key: 'cr-f-who' })).toBeUndefined()
  expect(await band.find({ key: 'cr-f-mode' })).toBeUndefined()
  await band.unmount()
})

test('each form: two rows of two groups, Mode and Save and Cancel after When, the open form marked on its button', async ($, on) => {
  type El = Exclude<Drawn, string | null | undefined>
  await start($, on)
  const band = await mount($, 'desktop')
  const forms = [
    { button: 'cr-park', fields: [['who', 'Waiting on'], ['what', 'Expecting'], ['when', 'When']], side: ['cr-side', 'cr-f-mode', 'cr-f-actions', 'cr-save', 'cr-cancel'] },
    { button: 'cr-note', fields: [['text', 'Text'], ['close', 'Close when'], ['when', 'When']], side: ['cr-side', 'cr-f-actions', 'cr-save', 'cr-cancel'] },
    { button: 'cr-handoff', fields: [['text', 'Text'], ['folder', 'Folder'], ['when', 'When']], side: ['cr-side', 'cr-f-actions', 'cr-save', 'cr-cancel'] },
  ]
  const labelWidths = new Set<unknown>()
  for (const { button, fields, side } of forms) {
    await band.press({ key: button })
    // The open form is marked on its button; no heading row takes height in the band.
    for (const other of ['cr-park', 'cr-note', 'cr-handoff']) {
      expect((await band.find({ key: other }))?.props.variant).toBe(other === button ? 'primary' : undefined)
    }
    expect(await band.find({ key: 'cr-f-title' })).toBeUndefined()
    // Two rows, the smallest step apart, as close under the group as the group is under the card.
    const form = (await band.find({ key: 'cr-form' })) as El
    expect(form.props).toMatchObject({ flexDirection: 'column', rowGap: 'xs', marginTop: 1 })
    expect(((form.children ?? []) as El[]).map(c => c.props?.key)).toEqual(['cr-row-1', 'cr-row-2'])
    // Each row two groups 3 cells apart, centred, wrapping on a narrow band: row 1 the first two fields, row 2
    // When, then Mode (Park) and Save and Cancel, starting where row 1's second label starts.
    const [first, second, when] = fields.map(([name]) => `cr-r-${name}`)
    const rowGroups = [[first, second], [when, 'cr-side']]
    for (const [i, groups] of rowGroups.entries()) {
      const row = (await band.find({ key: `cr-row-${i + 1}` })) as El
      expect(row.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 3 })
      expect(((row.children ?? []) as El[]).map(c => c.props?.key)).toEqual(groups)
    }
    expect(keysIn(form).filter(k => k.startsWith('cr-r-'))).toEqual([first, second, when])
    for (const [name, label] of fields) {
      const row = (await band.find({ key: `cr-r-${name}` })) as El
      expect(row.props).toMatchObject({ flexDirection: 'row', alignItems: 'center', columnGap: 1 })
      const [labelBox, fieldBox] = (row.children ?? []) as El[]
      labelWidths.add(labelBox!.props?.width)
      expect(labelBox!.props).toMatchObject({ flexShrink: 0 })
      expect(labelBox!.children?.[0]).toMatchObject({ type: 'Text', props: { color: MUTED }, children: [label] })
      expect(fieldBox!.props).toMatchObject({ flexGrow: 1 })
      expect(keysIn(fieldBox)).toEqual([`cr-c-${name}`, `cr-f-${name}`])
    }
    // After When in row 2: for Park the Mode picker, then Save and Cancel; else Save and Cancel alone. A gap between Save and Cancel.
    const sideBox = (await band.find({ key: 'cr-side' })) as El
    expect(keysIn(sideBox)).toEqual(side)
    expect(sideBox.props).toMatchObject({ flexDirection: 'row', alignItems: 'center' })
    expect(((await band.find({ key: 'cr-f-actions' })) as El).props).toMatchObject({ flexDirection: 'row', columnGap: 1 })
  }
  // One label width across every row of every form, wide enough for "Waiting on" and "Close when".
  expect(labelWidths.size).toBe(1)
  expect([...labelWidths][0]).toBeGreaterThanOrEqual('Waiting on'.length + 1)
  await band.unmount()
})

test('the Mode picker keeps its own label, and no button is marked once the form closes', async ($, on) => {
  await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  expect((await band.find({ key: 'cr-f-mode' }))?.props.label).toBe('Mode')
  await band.press({ key: 'cr-cancel' })
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  for (const key of ['cr-park', 'cr-note', 'cr-handoff']) expect((await band.find({ key }))?.props.variant).toBeUndefined()
  await band.unmount()
})

test('a past date is refused by the ledger and its error toasted', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => fail('wake_at is in the past: 2020-01-01T09:00:00+02:00') })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, { ...MARIA, when: '2020-01-01 09:00' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  const saved = writes(runs)
  expect(saved.length).toBe(1)
  expect(payloadOf(saved[0]).wake_at).toBe(wakeOf('2020-01-01 09:00'))
  expect(toasts.at(-1)).toBe('Not saved: wake_at is in the past: 2020-01-01T09:00:00+02:00')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('2020-01-01 09:00')
  await band.unmount()
})

test('Note saves kind note with the derived title', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok(NOTE_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-note' })
  const note = { text: 'Send Maria the CSV\nwith the totals per region', close: 'Maria has it' }
  await fill(band, note)
  await band.press({ key: 'cr-save' })
  await clock.settle()
  const saved = writes(runs)
  expect(saved.length).toBe(1)
  expect(saved[0]!.slice(0, 4)).toEqual(['python3', LEDGER, 'add', '--json'])
  const payload = payloadOf(saved[0])
  expect(payload).toEqual(notePayload({ ...EMPTY_FIELDS, ...note }, null))
  expect(payload.kind).toBe('note')
  expect(payload.title).toBe('Send Maria the CSV')
  expect(payload.wake_at).toBeUndefined()
  expect(toasts.at(-1)).toMatch(/^Note b2c3d4e5 saved: review reminder \w{3} \d{1,2} \w{3} \d{2}:\d{2}$/)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.unmount()
})

test('Unpark shows instead of Park while parked and runs done', async ($, on) => {
  let ribbon: unknown = PARKED_RIBBON
  const { runs, toasts, clock } = await start($, on, {
    answer: () => ok(ribbon),
    ledger: () => {
      ribbon = RIBBON
      return ok({ ...PARK_ITEM, status: 'resumed' })
    },
  })
  const band = await mount($, 'desktop')
  expect(await band.find({ key: 'cr-park' })).toBeUndefined()
  expect(await band.find({ key: 'cr-note' })).toBeDefined()
  expect(await band.find({ key: 'cr-handoff' })).toBeDefined()
  await band.press({ key: 'cr-unpark' })
  await clock.settle()
  expect(writes(runs)).toEqual([['python3', LEDGER, 'done']])
  expect(toasts.at(-1)).toBe('Unparked a1b2c3d4')
  expect(runs.at(-1)).toEqual(['python3', LEDGER, 'ribbon'])
  expect(await band.find({ key: 'cr-park' })).toBeDefined()
  expect(await band.find({ key: 'cr-unpark' })).toBeUndefined()
  await band.unmount()
})

test('Unpark on a stale view toasts the error and refreshes', async ($, on) => {
  let ribbon: unknown = PARKED_RIBBON
  const { runs, toasts, clock } = await start($, on, {
    answer: () => ok(ribbon),
    ledger: () => {
      ribbon = RIBBON
      return fail('this session has no open park')
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-unpark' })
  await clock.settle()
  expect(writes(runs)).toEqual([['python3', LEDGER, 'done']])
  expect(toasts.at(-1)).toBe('Not saved: this session has no open park')
  expect(runs.at(-1)).toEqual(['python3', LEDGER, 'ribbon'])
  expect(await band.find({ key: 'cr-park' })).toBeDefined()
  await band.unmount()
})

// Handoff and a fresh Park run their skill as a session turn: `$.command.run`, which may resolve only after a running turn.

const QUEUED = 'Queued: the session writes the kickoff when it is free'
const HANDOFF = { text: 'finish the CSV export', when: 'Tue 09:00' }

/**
 * Answers `/<command>` as the engine would, keeping the arguments of each run. `answer` may hold it, or
 * pass it down to the kit's bottom hook, which throws: the plugin's `$.command.run` then rejects.
 */
const serve = (on: On, command: string, answer: (down: () => unknown) => unknown = () => ({ text: '' })) => {
  const args: string[] = []
  on('command.run', { command }, (_, e, next) => {
    args.push(e.args)
    return answer(() => next(e)) as never
  })
  return args
}

/** A promise a test resolves by hand, to hold a run while it looks. */
const held = () => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  return { gate, release: () => release() }
}

test('Handoff form prefills Folder with the session root', async ($, on) => {
  await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  expect((await band.find({ key: 'cr-f-folder' }))?.text).toBe(ROOT)
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  await band.unmount()
})

test('Handoff Save queues /cr-handoff with the typed text', async ($, on) => {
  const { gate, release } = held()
  const args = serve(on, 'cr-handoff', async () => {
    await gate
    return { text: '' }
  })
  const { runs, toasts, clock } = await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  await fill(band, HANDOFF)
  await band.press({ key: 'cr-save' })
  // The form closes at the press, before the turn has run.
  expect(toasts.at(-1)).toBe(QUEUED)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  release()
  await clock.settle()
  expect(args).toEqual(['finish the CSV export, Tue 09:00'])
  expect(toasts).toEqual([QUEUED])
  expect(writes(runs).length).toBe(0)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.unmount()
})

test('Folder changed adds open in <folder>', async ($, on) => {
  const args = serve(on, 'cr-handoff')
  const { clock } = await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  await fill(band, { text: 'finish the CSV export', folder: '/work/other' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(args).toEqual(['finish the CSV export, open in /work/other'])
  await band.unmount()
})

test('Fresh park queues /cr-park fresh with the fields, no ledger call', async ($, on) => {
  const args = serve(on, 'cr-park')
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  await band.select({ key: 'cr-f-mode', value: 'fresh' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(args).toEqual(['fresh waiting on Maria for the CSV, restart Tue 09:00'])
  expect(toasts).toEqual([QUEUED])
  expect(writes(runs).length).toBe(0)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.unmount()
})

test('a rejected queue reopens the form with its text and a toast', async ($, on) => {
  const args = serve(on, 'cr-handoff', down => down())
  const { toasts, clock } = await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  await fill(band, HANDOFF)
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(args.length).toBe(1)
  expect(toasts[0]).toBe(QUEUED)
  expect(toasts.length).toBe(2)
  expect(toasts.at(-1)).toMatch(/^Not sent: \S/)
  expect((await band.find({ key: 'cr-handoff' }))?.props.variant).toBe('primary')
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('finish the CSV export')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('Tue 09:00')
  await band.unmount()
})

test('a rejected queue after a Note was saved meanwhile reopens the form with the text sent', async ($, on) => {
  const { gate, release } = held()
  serve(on, 'cr-handoff', async down => {
    await gate
    return down()
  })
  const { toasts, clock } = await start($, on, { ledger: () => ok(NOTE_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  await fill(band, HANDOFF)
  await band.press({ key: 'cr-save' })
  // A Note saved while the Handoff waits clears the stored fields.
  await band.press({ key: 'cr-note' })
  await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  release()
  await clock.settle()
  expect(toasts.at(-1)).toMatch(/^Not sent: \S/)
  expect((await band.find({ key: 'cr-handoff' }))?.props.variant).toBe('primary')
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('finish the CSV export')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('Tue 09:00')
  expect((await band.find({ key: 'cr-f-folder' }))?.text).toBe(ROOT)
  await band.unmount()
})

test('a success clears the stored fields', async ($, on) => {
  serve(on, 'cr-handoff')
  const { clock } = await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  await fill(band, { ...HANDOFF, folder: '/work/other' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  await band.press({ key: 'cr-handoff' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('')
  expect((await band.find({ key: 'cr-f-folder' }))?.text).toBe(ROOT)
  await band.unmount()
})

test('a success keeps what was typed into another form while the turn was queued', async ($, on) => {
  const { gate, release } = held()
  serve(on, 'cr-handoff', async () => {
    await gate
    return { text: '' }
  })
  const { clock } = await start($, on)
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-handoff' })
  await fill(band, HANDOFF)
  await band.press({ key: 'cr-save' })
  await band.press({ key: 'cr-note' })
  await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
  release()
  await clock.settle()
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('Send Maria the CSV')
  expect((await band.find({ key: 'cr-f-close' }))?.text).toBe('Maria has it')
  await band.unmount()
})

test('no Tier 1 on mobile', async ($, on) => {
  await start($, on)
  // A form opened on desktop is not drawn on mobile either, where an Input may draw as an empty Box.
  const desk = await mount($, 'desktop')
  await desk.press({ key: 'cr-park' })
  expect(await desk.find({ key: 'cr-form' })).toBeDefined()
  const band = await mount($, 'mobile')
  expect((await band.find({ key: 'cr-status' }))?.text).toBe(STATUS)
  for (const key of ['cr-park', 'cr-unpark', 'cr-note', 'cr-handoff', 'cr-form', 'cr-f-who', 'cr-save']) expect(await band.find({ key })).toBeUndefined()
  await band.unmount()
  await desk.unmount()
})

test('a Mode left on Fresh in Park does not reach a Note save', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { ledger: () => ok(NOTE_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await band.select({ key: 'cr-f-mode', value: 'fresh' })
  await band.press({ key: 'cr-note' })
  await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  const saved = writes(runs)
  expect(saved.length).toBe(1)
  expect(saved[0]!.slice(0, 4)).toEqual(['python3', LEDGER, 'add', '--json'])
  expect(toasts).not.toContain(QUEUED)
  await band.unmount()
})

test('vscode: no Control Room group, Tier 1 or Tier 2', async ($, on) => {
  await start($, on)
  const band = await mount($, 'vscode')
  expect(await band.find({ key: 'card' })).toBeDefined()
  for (const key of ['cr-group', 'cr-park', 'cr-note', 'cr-form', 'cr-status', 'cr-due']) expect(await band.find({ key })).toBeUndefined()
  expect(await band.find({ text: CR_TEXT })).toBeUndefined()
  await band.unmount()
})

test('the Park form is not drawn while parked', async ($, on) => {
  let ribbon: unknown = RIBBON
  const { clock } = await start($, on, { answer: () => ok(ribbon), ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, MARIA)
  // The session gets parked elsewhere (a typed /cr-park); the turn's end reads the view again.
  ribbon = PARKED_RIBBON
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ reason: 'answer', answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't' })
  await clock.settle()
  // The drawing follows the view: Unpark, and no Park form, so there is no Save to press.
  expect(await band.find({ key: 'cr-unpark' })).toBeDefined()
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  expect(await band.find({ key: 'cr-save' })).toBeUndefined()
  await band.unmount()
})

// The Task button: one Google Task through Control Room's gtask.py, no model turn, no ledger write.

const TITLE = 'call Maria\'s "CSV" $HOME'
const taskRuns = (runs: string[][]) => runs.filter(r => r[1] === GTASK)
const dueOf = (text: string): string | null => {
  const d = parseDue(text, NOW)
  if (!('due' in d)) throw new Error(`no due day in ${text}`)
  return d.due
}
const stored = (body: Record<string, unknown> = {}): Answer => ok({ id: 'g1', title: TITLE, list: 'Inbox', due: null, ...body })
const MAYBE = 'the insert was not confirmed (ReadTimeout): the task may have been added; check Inbox before retrying'

test('Task shows after Handoff on desktop only when gtask.py is there', async ($, on) => {
  await start($, on, { hasGtask: true })
  const band = await mount($, 'desktop')
  const actions = (await band.find({ key: 'cr-actions' })) as Drawn
  expect(keysIn(actions).filter(k => ['cr-park', 'cr-note', 'cr-handoff', 'cr-task'].includes(k))).toEqual(['cr-park', 'cr-note', 'cr-handoff', 'cr-task'])
  // The desktop draws a Button's label, so the label is the text.
  expect((await band.find({ key: 'cr-task' }))?.props.label).toBe('Task')
  await band.unmount()
  for (const surface of ['mobile', 'vscode', 'terminal'] as const) {
    const other = await mount($, surface)
    expect(await other.find({ key: 'cr-task' })).toBeUndefined()
    await other.unmount()
  }
})

test('no Task without gtask.py', async ($, on) => {
  await start($, on)
  const band = await mount($, 'desktop')
  expect(await band.find({ key: 'cr-note' })).toBeDefined()
  expect(await band.find({ key: 'cr-task' })).toBeUndefined()
  await band.unmount()
})

test('no Task when the ledger is missing, though gtask.py is there', async ($, on) => {
  await start($, on, { hasLedger: false, hasGtask: true })
  const band = await mount($, 'desktop')
  expect(await band.find({ key: 'cr-group' })).toBeUndefined()
  expect(await band.find({ key: 'cr-task' })).toBeUndefined()
  await band.unmount()
})

test('the Task form: Text, then When with Save and Cancel, the button marked, When empty means no due date', async ($, on) => {
  type El = Exclude<Drawn, string | null | undefined>
  await start($, on, { hasGtask: true })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  for (const other of ['cr-park', 'cr-note', 'cr-handoff', 'cr-task']) expect((await band.find({ key: other }))?.props.variant).toBe(other === 'cr-task' ? 'primary' : undefined)
  const form = (await band.find({ key: 'cr-form' })) as El
  expect(((form.children ?? []) as El[]).map(c => c.props?.key)).toEqual(['cr-row-1', 'cr-row-2'])
  expect(((((await band.find({ key: 'cr-row-1' })) as El).children ?? []) as El[]).map(c => c.props?.key)).toEqual(['cr-r-text'])
  expect(((((await band.find({ key: 'cr-row-2' })) as El).children ?? []) as El[]).map(c => c.props?.key)).toEqual(['cr-r-when', 'cr-side'])
  expect(keysIn(form).filter(k => k.startsWith('cr-r-'))).toEqual(['cr-r-text', 'cr-r-when'])
  expect(keysIn((await band.find({ key: 'cr-side' })) as Drawn)).toEqual(['cr-side', 'cr-f-actions', 'cr-save', 'cr-cancel'])
  expect((await band.find({ key: 'cr-f-when' }))?.props.placeholder).toBe('empty: no due date')
  // The other forms keep their hint.
  await band.press({ key: 'cr-note' })
  expect((await band.find({ key: 'cr-f-when' }))?.props.placeholder).toBe('empty: review reminder')
  await band.unmount()
})

test('Task then Save adds the text as the title with the due day, and says so', async ($, on) => {
  const due = dueOf('Tue')
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => stored({ due }) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: TITLE, when: 'Tue' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  const ran = taskRuns(runs)
  expect(ran.length).toBe(1)
  expect(ran[0]!.slice(0, 4)).toEqual(['python3', GTASK, 'add', '--json'])
  expect(ran[0]!.length).toBe(5)
  // Argument vector, no shell: the apostrophe, the quotes and the $ arrive as typed.
  expect(payloadOf(ran[0])).toEqual(taskPayload({ ...EMPTY_FIELDS, text: TITLE }, due))
  expect(payloadOf(ran[0])).toEqual({ title: TITLE, due })
  expect(toasts.at(-1)).toBe(taskText({ title: TITLE, list: 'Inbox', due }))
  expect(toasts.at(-1)).toMatch(/^Task added to Inbox: call Maria's "CSV" \$HOME, due Tue \d{1,2} \w{3}$/)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  // No ledger write for a task.
  expect(writes(runs).length).toBe(0)
  await band.press({ key: 'cr-task' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('')
  await band.unmount()
})

test('Task with When empty sends no due day; Enter saves too', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => stored() })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await band.input({ key: 'cr-f-text', text: 'call Maria' })
  await clock.settle()
  const ran = taskRuns(runs)
  expect(ran.length).toBe(1)
  expect(payloadOf(ran[0])).toEqual({ title: 'call Maria' })
  expect(toasts.at(-1)).toMatch(/, no due date$/)
  await band.unmount()
})

test('Task refuses an empty Text or a When it cannot read, with no run and the fields kept', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => stored() })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { when: 'Tue' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toBe('Not saved: Text is required')
  await fill(band, { text: 'call Maria', when: '09:00' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toMatch(/^Not saved: When must be today, tomorrow, a weekday \(Tue\) or YYYY-MM-DD/)
  await fill(band, { when: '2001-01-01' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toBe('Not saved: When 2001-01-01 is in the past')
  expect(taskRuns(runs).length).toBe(0)
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('call Maria')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('2001-01-01')
  await band.unmount()
})

test('a gtask refusal keeps the form and its text', async ($, on) => {
  const error = 'no task list named Inbox: create it in Google Tasks; nothing added'
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => fail(error) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria', when: 'Tue' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  expect(toasts.at(-1)).toBe(`Not saved: ${error}`)
  expect(await band.find({ key: 'cr-form' })).toBeDefined()
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('call Maria')
  await band.unmount()
})

test('an insert gtask could not confirm closes the form and clears it, so Save cannot add it twice', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => fail(MAYBE) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  expect(toasts.at(-1)).toBe(`Unconfirmed: ${MAYBE}`)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  expect(await band.find({ key: 'cr-save' })).toBeUndefined()
  await band.press({ key: 'cr-task' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toBe('Not saved: Text is required')
  expect(taskRuns(runs).length).toBe(1)
  await band.unmount()
})

test('a run that is killed or cannot start is unconfirmed too', async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => 'reject' })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  expect(toasts.at(-1)).toMatch(/^Unconfirmed: .*timed out.*; the task may have been added: check Inbox before adding it again$/)
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.unmount()
})

test('Save twice while a task add runs makes one run', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { runs, toasts, clock } = await start($, on, {
    hasGtask: true,
    gtask: async () => {
      await gate
      return stored()
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await band.press({ key: 'cr-save' })
  await band.input({ key: 'cr-f-text', text: 'call Maria' })
  release()
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  expect(toasts.filter(t => t.startsWith('Task added')).length).toBe(1)
  await band.unmount()
})

test('gtask.py gone at the next read: the button and an open Task form go with it', async ($, on) => {
  let there = true
  const { clock } = await start($, on, { hasGtask: () => there, gtask: () => stored() })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  expect(await band.find({ key: 'cr-form' })).toBeDefined()
  there = false
  await clock.advance(300_000)
  await clock.settle()
  expect(await band.find({ key: 'cr-task' })).toBeUndefined()
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  expect(await band.find({ key: 'cr-note' })).toBeDefined()
  // Back at a later read, without the old form coming back with it.
  there = true
  await clock.advance(300_000)
  await clock.settle()
  expect(await band.find({ key: 'cr-task' })).toBeDefined()
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.unmount()
})

/** Starts a task add that waits until `release` is called, with the outcome given. */
const slowTask = async ($: Engine, on: On, answer: Answer) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const started = await start($, on, {
    hasGtask: true,
    gtask: async () => {
      await gate
      return answer
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  return { ...started, band, release }
}

for (const [outcome, answer, toast] of [['stored', stored(), /^Task added to Inbox: /], ['unconfirmed', fail(MAYBE), /^Unconfirmed: /]] as const) {
  test(`a Note typed while a task add runs is not cleared or closed by its end (${outcome})`, async ($, on) => {
    const { band, release, clock, toasts } = await slowTask($, on, answer)
    await band.press({ key: 'cr-note' })
    await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
    release()
    await clock.settle()
    expect(toasts.at(-1)).toMatch(toast)
    expect((await band.find({ key: 'cr-note' }))?.props.variant).toBe('primary')
    expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('Send Maria the CSV')
    expect((await band.find({ key: 'cr-f-close' }))?.text).toBe('Maria has it')
    await band.unmount()
  })
}

test('text changed in the Task form while its add runs stays, with the form open', async ($, on) => {
  const { band, release, clock, toasts } = await slowTask($, on, stored())
  await fill(band, { text: 'call Maria again' })
  release()
  await clock.settle()
  expect(toasts.at(-1)).toMatch(/^Task added to Inbox: call Maria/)
  expect(await band.find({ key: 'cr-form' })).toBeDefined()
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('call Maria again')
  await band.unmount()
})

test('When typed while a task add runs: the sent Text is cleared, so Save cannot add it again', async ($, on) => {
  const { band, release, clock, toasts, runs } = await slowTask($, on, stored())
  await fill(band, { when: 'fri' })
  release()
  await clock.settle()
  expect(toasts.at(-1)).toMatch(/^Task added to Inbox: /)
  // The Text it sent is cleared and the form closes; the When typed since stays for the next task.
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.press({ key: 'cr-task' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  expect((await band.find({ key: 'cr-f-when' }))?.text).toBe('fri')
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toBe('Not saved: Text is required')
  expect(taskRuns(runs).length).toBe(1)
  await band.unmount()
})

test('Handoff opened while a task add runs: the sent Text does not wait in it after an unconfirmed add', async ($, on) => {
  const { band, release, clock, toasts } = await slowTask($, on, fail(MAYBE))
  // Opening Handoff fills Folder, so the fields differ from what was sent; the Text still goes.
  await band.press({ key: 'cr-handoff' })
  release()
  await clock.settle()
  expect(toasts.at(-1)).toBe(`Unconfirmed: ${MAYBE}`)
  expect((await band.find({ key: 'cr-handoff' }))?.props.variant).toBe('primary')
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  expect((await band.find({ key: 'cr-f-folder' }))?.text).toBe(ROOT)
  await band.unmount()
})

test('a Note saves while a task add is still running, and the task still adds once', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { runs, toasts, clock } = await start($, on, {
    hasGtask: true,
    ledger: () => ok(NOTE_ITEM),
    gtask: async () => {
      await gate
      return stored()
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await band.press({ key: 'cr-note' })
  await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(writes(runs).length).toBe(1)
  expect(toasts.at(-1)).toMatch(/^Note b2c3d4e5 saved: /)
  // The Task form's Save while its add runs still does nothing.
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  release()
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  expect(toasts.filter(t => t.startsWith('Task added')).length).toBe(1)
  await band.unmount()
})

test("Park's fields typed before a task add are kept through it", async ($, on) => {
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => stored() })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await fill(band, { who: 'Maria', what: 'the CSV' })
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  expect(toasts.at(-1)).toMatch(/^Task added to Inbox: /)
  await band.press({ key: 'cr-park' })
  expect((await band.find({ key: 'cr-f-who' }))?.text).toBe('Maria')
  expect((await band.find({ key: 'cr-f-what' }))?.text).toBe('the CSV')
  await band.unmount()
})

test('spaces added to the sent Text during the add still count as the same text: cleared', async ($, on) => {
  const { band, release, clock } = await slowTask($, on, fail(MAYBE))
  await fill(band, { text: 'call Maria ' })
  release()
  await clock.settle()
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.press({ key: 'cr-task' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('')
  await band.unmount()
})

test('after a refusal the next Save runs again', async ($, on) => {
  let answer = fail('Google not reached (ConnectionError); nothing added')
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => answer })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toMatch(/^Not saved: Google not reached/)
  answer = stored()
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(taskRuns(runs).length).toBe(2)
  expect(toasts.at(-1)).toMatch(/^Task added to Inbox: /)
  await band.unmount()
})

// A save clears only its own form's fields.

test("a Park save keeps a Note's text typed before it", async ($, on) => {
  const { clock } = await start($, on, { ledger: () => ok(PARK_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-note' })
  await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
  await band.press({ key: 'cr-park' })
  await fill(band, { who: 'Maria', what: 'the CSV' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(await band.find({ key: 'cr-form' })).toBeUndefined()
  await band.press({ key: 'cr-note' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('Send Maria the CSV')
  expect((await band.find({ key: 'cr-f-close' }))?.text).toBe('Maria has it')
  await band.unmount()
})

test('a Park saved while a task add runs keeps the task text when the add is refused', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const { toasts, clock } = await start($, on, {
    hasGtask: true,
    ledger: () => ok(PARK_ITEM),
    gtask: async () => {
      await gate
      return fail('Google not reached (ConnectionError); nothing added')
    },
  })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  await band.press({ key: 'cr-save' })
  await band.press({ key: 'cr-park' })
  await fill(band, { who: 'Maria', what: 'the CSV' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  release()
  await clock.settle()
  expect(toasts.at(-1)).toMatch(/^Not saved: Google not reached/)
  await band.press({ key: 'cr-task' })
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('call Maria')
  await band.unmount()
})

// Gaps closed after 1.15.1.

test('a Mode left on Fresh in Park goes back to Remind once a Note is saved', async ($, on) => {
  const { clock } = await start($, on, { ledger: () => ok(NOTE_ITEM) })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-park' })
  await band.select({ key: 'cr-f-mode', value: 'fresh' })
  await band.press({ key: 'cr-note' })
  await fill(band, { text: 'Send Maria the CSV', close: 'Maria has it' })
  await band.press({ key: 'cr-save' })
  await clock.settle()
  await band.press({ key: 'cr-park' })
  expect((await band.find({ key: 'cr-f-mode' }))?.props.value).toBe('remind')
  await band.unmount()
})

test('no session id: the task is refused before any run, the form kept', async ($, on) => {
  let hasId = true
  const { runs, toasts, clock } = await start($, on, { hasGtask: true, gtask: () => stored(), hasId: () => hasId })
  const band = await mount($, 'desktop')
  await band.press({ key: 'cr-task' })
  await fill(band, { text: 'call Maria' })
  hasId = false
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(taskRuns(runs).length).toBe(0)
  expect(toasts.at(-1)).toMatch(/^Not saved: .*session.*; nothing added$/)
  expect((await band.find({ key: 'cr-f-text' }))?.text).toBe('call Maria')
  await band.unmount()
})

test('a second Task press while its add runs says so, and runs nothing', async ($, on) => {
  const { band, release, clock, toasts, runs } = await slowTask($, on, stored())
  await band.press({ key: 'cr-save' })
  await clock.settle()
  expect(toasts.at(-1)).toBe('Not saved: the last task is still being added')
  release()
  await clock.settle()
  expect(taskRuns(runs).length).toBe(1)
  await band.unmount()
})
