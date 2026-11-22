import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

// The Control Room group in the expanded view: the ledger's `ribbon` answer, read at the session's start,
// at each main turn's end and every 5 minutes, drawn as a status line and a due badge.

const NOW = Date.parse('2098-12-31T22:00:00Z')
const WINDOWS = [
  { kind: 'five_hour', percentUsed: 18, resetsAt: '2099-01-01T01:29:00Z' },
  { kind: 'seven_day', percentUsed: 1 },
]
const PROPS = {
  hasSurvey: false,
  isWorking: false,
  maxRows: 12,
  bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 12 },
  view: {},
} as const
const WARM_IDLE = 18 * 60 // warm: the card starts folded
const COLD_IDLE = (3 * 24 + 9) * 3600 // cold: the card starts open
const LEDGER = '/home/k/.claude/skills/cr-park/scripts/ledger.py'
const LOCAL = 'local_0a1b2c3d-1111-2222-3333-444455556666'
const RIBBON = {
  parked: null,
  mine: { note: 2, handoff: 1, relay: [{ park_id: 'r1', title: 'ask', reply: 'accept' }] },
  due: 3,
  control_room: LOCAL,
}
const STATUS = '2 notes | 1 handoff | relay accepted'
const CR_TEXT = /Control Room|CR \d+ due/

type Answer = { exitCode: number; stdout: string; stderr?: string } | 'reject'
const ok = (body: unknown): Answer => ({ exitCode: 0, stdout: JSON.stringify(body) })

/**
 * Starts a session with the cache resumed (cold opens the card, warm keeps it folded), the ledger present or
 * not, and `ribbon` answering as given. Returns the clock and the argument vectors of the ledger runs.
 */
const start = async ($: Engine, on: On, opts: { hasLedger?: boolean; answer?: Answer; idle?: number; withCache?: boolean } = {}) => {
  const { hasLedger = true, answer = ok(RIBBON), idle = COLD_IDLE, withCache = true } = opts
  mock.store(on)
  const clock = mock.clock(on, { now: NOW })
  const runs: string[][] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: WINDOWS } }))
  on('classic.SessionStart', () => ({}))
  on('turn.complete', () => ({ text: '' }) as never)
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/k' : undefined }))
  on('fs.exists', (_, e) => ({ value: hasLedger && e.path === LEDGER }))
  on('session.id', () => ({ value: 'cli-now' }))
  on('process.run', (_, e) => {
    if (e.argv[1] !== LEDGER) return { deny: 'not the ledger' }
    runs.push([...e.argv])
    // The ledger knows the session only by this variable, so the run must carry the current id.
    if (e.argv.join(' ') !== `python3 ${LEDGER} ribbon` || e.init?.env?.CLAUDE_CODE_SESSION_ID !== 'cli-now') return { deny: 'wrong call' }
    if (answer === 'reject') return { deny: 'timed out' }
    return { value: { exitCode: answer.exitCode, stdout: answer.stdout, stderr: answer.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  if (withCache) await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: idle, context_tokens: 770000, model: 'claude-opus-5-5' })
  // The first read is not awaited by the session's start.
  await clock.settle()
  return { clock, runs }
}

const mount = ($: Engine, surface: 'desktop' | 'mobile' | 'terminal') =>
  $.ui.mount({ plugin: 'emberline', surface, component: 'AbovePrompt', props: PROPS })

test('no ledger: no Control Room text on desktop or mobile', async ($, on) => {
  const { runs } = await start($, on, { hasLedger: false })
  expect(runs.length).toBe(0)
  for (const surface of ['desktop', 'mobile'] as const) {
    const band = await mount($, surface)
    expect(await band.find({ key: 'card' })).toBeDefined()
    expect(await band.find({ text: CR_TEXT })).toBeUndefined()
    await band.unmount()
  }
})

test('ribbon answering: status line and badge in the side column on desktop', async ($, on) => {
  const { runs } = await start($, on)
  expect(runs).toEqual([['python3', LEDGER, 'ribbon']])
  const band = await mount($, 'desktop')
  const column = JSON.stringify(await band.find({ key: 'expanded' }))
  expect(column).toContain('Control Room')
  expect(column).toContain(STATUS)
  expect(await band.find({ text: 'Control Room' })).toBeDefined()
  expect(await band.find({ text: STATUS })).toBeDefined()
  // The badge is a Link to the Control Room session, but the engine draws a claude:// href as plain text on
  // the desktop and mobile surfaces (it sends them https: links only), so the kit sees the text alone.
  expect(await band.find({ text: 'CR 3 due' })).toBeDefined()
  await band.unmount()
})

test('desktop: no badge at 0 due, plain text without a Control Room session, no line when nothing is open', async ($, on) => {
  await start($, on, { answer: ok({ ...RIBBON, mine: { note: 0, handoff: 0, relay: [] }, control_room: null }) })
  const band = await mount($, 'desktop')
  expect(await band.find({ text: 'Control Room' })).toBeDefined()
  expect(await band.find({ text: 'CR 3 due' })).toBeDefined()
  expect(await band.find({ type: 'Link' })).toBeUndefined()
  expect(await band.find({ key: 'cr-status' })).toBeUndefined()
  await band.unmount()
})

test('desktop: nothing due draws no badge', async ($, on) => {
  await start($, on, { answer: ok({ ...RIBBON, due: 0 }) })
  const band = await mount($, 'desktop')
  expect(await band.find({ text: STATUS })).toBeDefined()
  expect(await band.find({ text: /CR \d+ due/ })).toBeUndefined()
  expect(await band.find({ type: 'Link' })).toBeUndefined()
  await band.unmount()
})

test('mobile: status line and badge, no buttons', async ($, on) => {
  await start($, on)
  const band = await mount($, 'mobile')
  expect(await band.find({ text: STATUS })).toBeDefined()
  expect(await band.find({ text: 'CR 3 due' })).toBeDefined()
  expect(await band.find({ key: 'cr-park' })).toBeUndefined()
  expect(await band.find({ text: 'Control Room' })).toBeUndefined()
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
  expect(await band.find({ text: 'Control Room' })).toBeDefined()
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
  expect(await band.find({ text: 'Control Room' })).toBeDefined()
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
