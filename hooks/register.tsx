import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, TurnCompleteReason } from 'claude-code'

import { addUsage, costOf, endRun, ordered, reconcile, runAtOf, startRun } from './agents'
import { agentRowsSvg } from './agents-art'
import { applyPlan, currentOf, doneOf, doneShare, etaMs, FINISH_SHOW_MS, isShown, SLIDE_SHOW_MS, slideFrom, wrapUpPlan } from './plan'
import { MIN_BAR_PX, MIN_SEG_PX, planBarSvg, segPx } from './plan-art'
import { LABEL_SYSTEM, parseLabels, unlabelled, withLabels } from './labels'
import { contextMiniSvg, contextPanelSvg, MINI_W } from './context-art'
import { backgroundFrom, fmtSpan, isWatched, runningLabel, startedBackground, stoppedBackground } from './running'
import { capFrom, coldAtMs, DEFAULT_CAP_MS, emberLeftMs, HOUR_MS, LATE_MS, PING_MS, pingCount, shouldPing, untilChoices, untilFrom } from './warm'
import { elapsedShare, noteReading, runOutAt } from './pace'
import { badgeText, clearSent, CR_GTASK_REL, CR_LEDGER_REL, CR_REFRESH_MS, EMPTY_FIELDS, fmtWake, freshParkArgs, GTASK_TIMEOUT_MS, handoffArgs, ledgerOutcome, missingField, notePayload, parkPayload, parseDue, parseWhen, restoreSent, statusLine, taskOutcome, taskPayload, taskText, taskUnconfirmed, toCrView } from './cr'
import { newFlights } from './flights'
import type { Flights } from './flights'
import { allRows, nestedFrom, sameNested, sessionsIn } from './nested'
import { isNestedIn, panelWords, parseProgress, progressKey, progressOf } from './progress'
import type { AgentRun, BackgroundRun, CacheFacts, ContextMix, CrFields, CrForm, CrMode, CrView, Fold, Ledger, NestedRun, PaceLog, PingRecord, Plan, ToolRun, Warm, Window } from '../types'
import {
  ACCENT, EMPTY, ERROR, HUE, INK, MUTED, ROBO_SIZE, TEXT, ticksSvg, tok, TTL_MS, WARN, WORD,
  cardSvg, chipSvg, familyOf, FLAME_H, FLAME_W, flameSvg, fmtClock, fmtIdle, fmtWhen, pricesSvg, HIT_LOW_AT, HITS_MAX, kindOf, nextCost, roboSvg, usageColour, USAGE_SCALE, usd,
} from './cache-art'
import type { CacheView, EmberView, LimitRow } from './cache-art'

// A band above the prompt on the app's own background: neutral grey text,
// tick bars. Each usage window's bar fills with what is used, beside the share used,
// 7-day first, then 5-hour; both colour green, yellow, orange, red as the share grows.
//
// After the first reply it also shows the prompt cache: WARM (sage, Robo bobbing)
// for an hour after the last request, then COLD (blue, Robo frozen) with what the
// next message costs to re-cache. Hide / Show folds the card; warm starts folded,
// cold starts open, and a choice holds until the cache flips. It reads the engine's
// own figures and draws; only keep-warm pings and the plan bar's step labels cost tokens.

const CELLS = 10
/** Tick bar widths in pixels, for the wide row and for the tight row or the plan. */
const BAR_W = 100
const TIGHT_BAR_W = 60
const TIGHT_CELLS = 6
/** How often the band redraws, so the countdown and the warm-to-cold flip stay current. */
const TICK_MS = 30_000

const windows = atom({ plugin: 'emberline', key: 'windows' } as const, [] as Window[])
const cache = atom({ plugin: 'emberline', key: 'cache' } as const, null as CacheFacts | null)
const fold = atom({ plugin: 'emberline', key: 'fold' } as const, null as Fold | null)
/** Whether the expanded view shows the context table, or the context bar alone. */
const contextOpen = atom({ plugin: 'emberline', key: 'contextOpen' } as const, false)

const plan = atom({ plugin: 'emberline', key: 'plan' } as const, null as Plan | null)
const agents = atom({ plugin: 'emberline', key: 'agents' } as const, [] as AgentRun[])
const tools = atom({ plugin: 'emberline', key: 'tools' } as const, [] as ToolRun[])
const background = atom({ plugin: 'emberline', key: 'background' } as const, [] as BackgroundRun[])
/** The sessions nested under this one that work or wait for the person, as the desktop app last answered. */
const nested = atom({ plugin: 'emberline', key: 'nested' } as const, [] as NestedRun[])
const mix = atom({ plugin: 'emberline', key: 'mix' } as const, null as ContextMix | null)
/** The `lastAt` the expiry warning last fired for, so each cache cycle warns once. */
const warnedFor = atom({ plugin: 'emberline', key: 'warnedFor' } as const, 0)
/** The end of the keep-warm window the "Ember ended" notice last fired for, so each window tells once. */
const endedFor = atom({ plugin: 'emberline', key: 'endedFor' } as const, 0)
/** The `lastAt` whose ping window a tick has already seen or judged, so a missed ping is told once and only after a real gap. */
const seenFor = atom({ plugin: 'emberline', key: 'seenFor' } as const, 0)
/** The person switched keep-warm off in this conversation, so auto keep-warm leaves it off. */
const autoOff = atom({ plugin: 'emberline', key: 'autoOff' } as const, false)
/** The cache hit of this conversation's recent requests, for the card's strip. */
const hits = atom({ plugin: 'emberline', key: 'hits' } as const, [] as number[])
/** This session's pings, for the card. */
const ledger = atom({ plugin: 'emberline', key: 'ledger' } as const, null as Ledger | null)

const warm = atom({ plugin: 'emberline', key: 'warm' } as const, { capMs: null, lastPromptAt: 0 } as Warm)
/** How long this session's cache lives, as the engine last reported it on a model switch or resume. */
const ttl = atom({ plugin: 'emberline', key: 'ttl' } as const, TTL_MS)
/** Recent usage readings for the forecast, mirrored from `$.store`, which keeps them across sessions. */
const pace = atom({ plugin: 'emberline', key: 'pace' } as const, {} as PaceLog)
const PACE_LOG = 'paceLog'
/** The version plugin.json declares, for the card; null until read, or when it cannot be. */
const version = atom({ plugin: 'emberline', key: 'version' } as const, null as string | null)

/** This session's Control Room state, as the ledger's `ribbon` last answered; null hides the group. */
const crView = atom({ plugin: 'emberline', key: 'crView' } as const, null as CrView | null)
/** Whether Control Room's gtask.py was there at the last read, so the row offers Task. */
const crHasTask = atom({ plugin: 'emberline', key: 'crHasTask' } as const, false)
/**
 * The Control Room state kept outside the atoms, one per `register`: the ledger's and gtask.py's paths, set
 * from HOME at the session's start (empty while HOME is unknown), whether a ledger save or Unpark is
 * running, and whether a task add is, so a second press does nothing: one press, one run. A task add has
 * its own flag, as it may take up to 90 s and touches no ledger. Lost on reload.
 */
type CrState = { ledger: string; gtask: string; isBusy: boolean; isAdding: boolean }

/**
 * Asks the Control Room ledger for this session's state. Null when the ledger is not there, the run
 * fails or rejects (an older ledger exits 2 on `ribbon`), or the answer is not a view. Never awaited where
 * a session's start or a drawing waits: one run takes about half a second.
 */
const refreshCr = async ($: EngineInterface, cr: CrState): Promise<void> => {
  const view = await (async () => {
    if (cr.ledger === '' || !(await $.fs.exists(cr.ledger))) return null
    const r = await runLedger($, cr, ['ribbon'])
    return r.exitCode === 0 ? toCrView(r.stdout) : null
  })().catch(() => null)
  // Read with the view, so Task comes and goes with the script; it shows only in the row the view draws.
  const hasTask = cr.gtask !== '' && (await $.fs.exists(cr.gtask).catch(() => false))
  await update($, crHasTask, () => hasTask)
  // A Task form hidden while the script is gone does not come back with it.
  if (!hasTask) await update($, crForm, open => (open === 'task' ? null : open))
  await update($, crView, () => view)
}

/**
 * One run of a Control Room script by `python3` on the app's PATH, by argument vector (no shell, so a
 * payload needs no quoting). Rejects as `$.process.run` does, after 30 s unless `timeoutMs` says otherwise.
 * Both scripts know the calling session only by `sessionId`, passed as CLAUDE_CODE_SESSION_ID.
 */
const runPython = ($: EngineInterface, script: string, args: string[], sessionId: string, timeoutMs?: number) =>
  $.process.run(['python3', script, ...args], { env: { CLAUDE_CODE_SESSION_ID: sessionId }, ...(timeoutMs ? { timeoutMs } : {}) })

/** One ledger run. `$.session.id()` is the transcript file's name, read on each call. */
const runLedger = async ($: EngineInterface, cr: CrState, args: string[]) => runPython($, cr.ledger, args, await $.session.id())

/** Which Control Room form is open under the card; one at a time. */
const crForm = atom({ plugin: 'emberline', key: 'crForm' } as const, null as CrForm | null)
/** What the forms hold, kept on each change so a failed save or a redraw keeps the text. */
const crFields = atom({ plugin: 'emberline', key: 'crFields' } as const, EMPTY_FIELDS)
/** The fields typed into an Input, Mode aside (a Select). */
type CrTextField = Exclude<keyof CrFields, 'mode'>

const setCrField = ($: EngineInterface, name: CrTextField, value: string) => update($, crFields, f => ({ ...f, [name]: value }))

/** Cancel: the form closes and every field clears. A save clears only its own form's fields (`clearSent`). */
const closeCrForm = async ($: EngineInterface): Promise<void> => {
  await update($, crFields, () => ({ ...EMPTY_FIELDS }))
  await update($, crForm, () => null)
}

/** A ledger run's outcome, a rejection (a timeout) included as an error. */
const ledgerCall = async ($: EngineInterface, cr: CrState, args: string[]): Promise<{ item: Record<string, unknown> } | { error: string }> => {
  try {
    return ledgerOutcome(await runLedger($, cr, args))
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** The stored item as a toast: `Parked a1b2c3d4: wakes Tue 24 Nov 09:00`, `Note a1b2c3d4 saved: review reminder ...`. */
const savedText = (form: CrForm, item: Record<string, unknown>): string => {
  const id = typeof item.park_id === 'string' ? item.park_id : ''
  const at = typeof item.wake_at === 'string' ? fmtWake(item.wake_at) : ''
  const wakes = `${item.wake_kind === 'review' ? 'review reminder' : 'wakes'} ${at}`.trimEnd()
  return form === 'park' ? `Parked ${id}: ${wakes}` : `Note ${id} saved: ${wakes}`
}

/**
 * Adds the Task form's text as one Google Task through `gtask.py add`, no model turn and no ledger write.
 * Stored: the form closes and clears. Refused: the form keeps everything. Unconfirmed (the script says the
 * task may have been added, or the run was killed, failed to start or crashed): the form closes and clears
 * too, so another press cannot add it twice; the toast says to check the list first. Text typed while the
 * run went on is kept, and other forms' fields are never touched (see below). A second press while it runs
 * does nothing.
 */
const saveTask = async ($: EngineInterface, cr: CrState, f: CrFields): Promise<void> => {
  if (cr.isAdding) return $.ui.toast('Not saved: the last task is still being added')
  cr.isAdding = true
  try {
    const due = parseDue(f.when, await $.clock.now())
    if ('error' in due) return $.ui.toast(`Not saved: ${due.error}`)
    // Read before the run, so a failure here is a refusal: nothing ran, nothing was added.
    const sessionId = await $.session.id().catch(() => null)
    if (sessionId === null) return $.ui.toast("Not saved: this session's id could not be read; nothing added")
    const outcome = await runPython($, cr.gtask, ['add', '--json', JSON.stringify(taskPayload(f, due.due))], sessionId, GTASK_TIMEOUT_MS)
      .then(taskOutcome)
      .catch((err: unknown) => ({ unconfirmed: taskUnconfirmed(err instanceof Error ? err.message : String(err)) }))
    if ('error' in outcome) return $.ui.toast(`Not saved: ${outcome.error}`)
    // The run may take a while: only what it sent is cleared, so the sent Text cannot be saved again while text
    // typed meanwhile stays. The Task form closes unless its Text changed.
    let isTextSent = false
    await update($, crFields, now => {
      isTextSent = now.text.trim() === f.text.trim()
      return clearSent(now, f, 'task')
    })
    if (isTextSent) await update($, crForm, open => (open === 'task' ? null : open))
    $.ui.toast('task' in outcome ? taskText(outcome.task) : `Unconfirmed: ${outcome.unconfirmed}`)
  } finally {
    cr.isAdding = false
  }
}

/** Opens Handoff with Folder prefilled with the session's folder, unless the fields already hold one. */
const openHandoff = async ($: EngineInterface): Promise<void> => {
  const root = await $.session.root().catch(() => '')
  await update($, crFields, f => (f.folder === '' ? { ...f, folder: root } : f))
  await update($, crForm, () => 'handoff')
}

const CR_QUEUED = 'Queued: the session writes the kickoff when it is free'

/**
 * Runs `/cr-handoff` or `/cr-park` as if typed. It may resolve only after a whole running turn, so the
 * form closed at the press and its fields stayed stored. A success clears the form's own fields that still
 * hold what was sent; a rejection opens the form again, unless another is open, with what was sent back
 * in any of its fields a save meanwhile cleared, and says why.
 */
const queueTurn = async ($: EngineInterface, form: CrForm, sent: CrFields, run: { command: string; args: string }): Promise<void> => {
  try {
    await $.command.run(run)
    await update($, crFields, f => clearSent(f, sent, form))
  } catch (err) {
    let reopens = false
    await update($, crForm, open => {
      reopens = open === null
      return open ?? form
    })
    if (reopens) await update($, crFields, f => restoreSent(f, sent, form))
    $.ui.toast(`Not sent: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Saves the open form. Park (remind or fire) and Note take no model turn: `ledger.py park` and
 * `ledger.py add`; on success the form closes and its fields clear, on any failure the toast says why and
 * the form keeps everything. Handoff and a fresh Park run their skill as a session turn (`queueTurn`).
 * A missing field or a When it cannot read refuses before any run.
 */
const saveCr = async ($: EngineInterface, cr: CrState): Promise<void> => {
  if (cr.isBusy) return
  cr.isBusy = true
  try {
    const form = await read($, crForm)
    if (form === null) return
    // Unpark stands in for Park while parked; a form drawn before the view caught up must not re-park (the ledger would update the park).
    if (form === 'park' && (await read($, crView))?.parked) return $.ui.toast('Not saved: this session is already parked')
    const f = await read($, crFields)
    const missing = missingField(form, f)
    if (missing !== null) return $.ui.toast(`Not saved: ${missing} is required`)
    // A task's When is a due day, read by its own parser. Not awaited, and under its own flag: the add may
    // take a while and touches no ledger, so Park, Note and Unpark stay free meanwhile.
    if (form === 'task') return void saveTask($, cr, f).catch(() => null)
    const when = parseWhen(f.when, await $.clock.now())
    if ('error' in when) return $.ui.toast(`Not saved: ${when.error}`)
    // Without a time the ledger sets its review reminder, which comes up as review_due: the pane fires only a due park.
    if (form === 'park' && f.mode === 'fire' && when.wakeAt === null) return $.ui.toast('Not saved: Fire needs a When')
    // Mode stays in the fields across forms, so it counts only for Park.
    if (form === 'handoff' || (form === 'park' && f.mode === 'fresh')) {
      const run = form === 'handoff' ? { command: 'cr-handoff', args: handoffArgs(f, await $.session.root().catch(() => '')) } : { command: 'cr-park', args: freshParkArgs(f) }
      await update($, crForm, () => null)
      $.ui.toast(CR_QUEUED)
      // Not awaited: the run may wait out a whole turn, and Save stays free for the other forms meanwhile.
      void queueTurn($, form, f, run)
      return
    }
    const payload = form === 'park' ? ['park', '--json', JSON.stringify(parkPayload(f, when.wakeAt))] : ['add', '--json', JSON.stringify(notePayload(f, when.wakeAt))]
    const outcome = await ledgerCall($, cr, payload)
    if ('error' in outcome) return $.ui.toast(`Not saved: ${outcome.error}`)
    // Only this form's fields clear: text typed into another form stays.
    await update($, crFields, now => clearSent(now, f, form))
    await update($, crForm, () => null)
    $.ui.toast(savedText(form, outcome.item))
    await refreshCr($, cr)
  } finally {
    cr.isBusy = false
  }
}

/** Ends this session's park through `ledger.py done`, then reads the view again, also when the view was stale. */
const unparkCr = async ($: EngineInterface, cr: CrState): Promise<void> => {
  if (cr.isBusy) return
  cr.isBusy = true
  try {
    const outcome = await ledgerCall($, cr, ['done'])
    $.ui.toast('error' in outcome ? `Not saved: ${outcome.error}` : `Unparked ${typeof outcome.item.park_id === 'string' ? outcome.item.park_id : ''}`.trimEnd())
    await refreshCr($, cr)
  } finally {
    cr.isBusy = false
  }
}

/** The forms' label column in cells, one width for every form: the longest label ("Waiting on", "Close when") and a gap. */
const CR_LABEL_W = 12
const CR_MODES: { value: CrMode; label: string }[] = [
  { value: 'remind', label: 'Remind' },
  { value: 'fire', label: 'Fire' },
  { value: 'fresh', label: 'Fresh' },
]

/** Reads the version from the manifest, once a session: a render may not read files or write state. */
const noteVersion = async ($: EngineInterface): Promise<void> => {
  const declared = (JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version?: unknown }).version
  if (typeof declared === 'string' && declared !== '') await update($, version, () => declared)
}

const PING_PROMPT = 'Keep-alive ping, not a task. Reply with only the word: ok'
/** A ping must read at least this share of the context, or the cache was not there. */
const SERVED_SHARE = 0.5
/** A ping not answered by now is abandoned: keep-warm stops and the next ping is free to run. PROPOSED. */
const PING_TIMEOUT_MS = 3 * 60_000
const PING_LOG = 'pingLog'
const PING_LOG_MAX = 50
const COMPACT_SKIPS = 'compactSkips'
/** How often a running turn recounts what fills the context. */
const MIX_REFRESH_MS = 30_000
const WARM_USAGE = 'Usage: /keep-warm [1h to 12h | until HH:MM | off | ping | status]. Alone it switches 2h on or off.'
const WARM_PICKS = ['off', '1h', '2h', '6h', '12h']
/** The picker entries that ping now, or say where things stand, instead of setting a time. */
const PING_PICK = 'ping'
const STATUS_PICK = 'status'
/** The picker entry that asks for any length or clock time the command takes. */
const CUSTOM_PICK = 'custom'
/** The warning setting's values, as plugin.json declares them. */
const WARN_PICKS = ['off', '5', '10']
/** How many until entries the picker offers. */
const UNTIL_PICKS = 3
/** A timer's ping and a command's cannot overlap. Lost on reload, which ends any ping. */
type PingGuard = { isPinging: boolean }

const PANE = 'emberline-agents'
const PANE_TITLE = 'Running'
const UPDATE_PLAN = 'mcp__ccd_turn__update_plan'
const WRAP_UP = 'mcp__ccd_turn__wrap_up'
/** Below this a cold start is cheap, so no notification. PROPOSED, tune from use. */
const WARN_TOKENS = 100_000
const DEFAULT_WARN_MIN = 10

// What a wide row spends, in cells: label, badge, countdown and fold button; each usage
// window; the Act button; then what the two optional readings need.
const ROW_CELLS = 26
const WINDOW_CELLS = 29
const WARM_CELLS = 16
const HIT_CELLS = 11
const FILL_CELLS = 14
const COST_CELLS = 10
const MINI_CELLS = 9
/** What ` · out ~13h 20m` spends after a window, when its forecast shows. */
const PACE_CELLS = 15
/** The cache's stacked block at its widest, `89% hit · 129k · 13%`, with its margin. */
const BLOCK_CELLS = 22
/** A stacked window block's narrowest, set by its name and bar, with its margin. */
const STACK_CELLS = 19
// The widths a drawn surface (the desktop and mobile apps, VS Code) gives the wide row, measured on the desktop app only
// from two screenshots of a band reported as 95 cells: a cell is 7.85 CSS pixels, and its proportional
// text runs 0.82 cells a character. A sum of these came within 2% of the measured row, on the generous side.
// shortcut: measured for the desktop's own font at one zoom; measure again if a wide row overflows there.
const DRAWN_PX = 7.85
const DRAWN_TEXT = 0.82
/** The `  │  ` between the row's parts. */
const DRAWN_SEP = 3.2
/** The Ember picker less its value's text: label, gap, the box with its chevron, and the margin after it. */
const DRAWN_PICKER = 12.2
/** The flame that stands for the word Ember where the surface draws, with the space before it. */
const DRAWN_FLAME = FLAME_W / DRAWN_PX + DRAWN_TEXT
// shortcut: the flame picker's width is the measured word picker less the word, not measured itself; measure it if the row overflows.
/** The picker with a flame in place of its label: the label's text out, the flame in. */
const DRAWN_FLAME_PICKER = DRAWN_PICKER - 'Ember'.length * DRAWN_TEXT + DRAWN_FLAME
/** A button less its label's text: its padding and the margin after it. */
const DRAWN_BUTTON = 4.4
/** The `ⓘ` that ends the row, with the gap before it. */
const DRAWN_FOLD = 3
/** The cells of the ` 42m` countdown that Ember's text replaces. */
const COUNTDOWN_CELLS = 4
/** What the plan row spends besides the step's own text: marker, bar, count and time left. */
const STEP_CELLS = 34
/** The `  │  ` between the plan step and the upper row. */
const SEP_CELLS = 5
/** The slot for the percentage at the bar's right: 7 characters for the 5 of ` 100%`, as digits and % run wider than DRAWN_TEXT's average. */
const PCT_SLOT_CELLS = 7 * DRAWN_TEXT
/** Between the title row's parts. */
const TITLE_GAP = 2
/** The card's width, which the context row shares with its triangle. */
const CARD_PX = 720
// shortcut: the triangle button's width on the desktop is estimated, not measured; measure it if the context row wraps.
const CONTEXT_FOLD_PX = 28

const NAMES: Record<string, string> = { seven_day: '7D', five_hour: '5H', spend_limit: 'SPEND' }
const ORDER: Record<string, number> = { seven_day: 0, five_hour: 1 }

const clean = (list: readonly Window[]): Window[] =>
  list
    .map(w => ({ kind: w.kind, percentUsed: w.percentUsed, resetsAt: w.resetsAt }))
    .sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9))

const dots = (left: number, cells: number): { on: string; off: string } => {
  const n = Math.max(0, Math.min(cells, Math.round((left / 100) * cells)))
  return { on: '⣿'.repeat(n), off: '⣀'.repeat(cells - n) }
}

const fmtReset = (iso: string | undefined, now: number): string => {
  if (!iso) return ''
  const ms = Date.parse(iso) - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'resetting'
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ${mins % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** What the cache drawings read, or null until a request and its context size are known. */
export const viewOf = (c: CacheFacts | null, now: number, ttlMs: number = TTL_MS): CacheView | null => {
  if (!c || c.lastAt <= 0 || c.tokens <= 0) return null
  const idleMs = Math.max(0, now - c.lastAt)
  return {
    mode: idleMs >= ttlMs || c.isCold ? 'cold' : 'warm',
    idle: fmtIdle(idleMs),
    idleMin: Math.floor(idleMs / 60000),
    tokens: c.tokens,
    window: c.window,
    mine: familyOf(c.model),
    model: c.model,
    ttlMin: Math.round(ttlMs / 60_000),
  }
}

/** Whether keep-warm can hold this cache: it is still the live one, and it lives the full hour pings are timed for. */
const canHold = (c: CacheFacts, ttlMs: number): boolean => !c.isCold && ttlMs >= TTL_MS

const warnMinutesOf = (value: unknown): number | null => {
  if (value === 'off') return null
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_WARN_MIN
}


const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text)

/** How long the opening prompt may run in a notification before it is clipped. */
const OPENING_MAX = 40

/**
 * Names the session a notification speaks for: its folder, and its opening prompt, which is what
 * the app titles a session from, so two sessions in one folder read apart. The API offers no title.
 */
const whereOf = async ($: EngineInterface): Promise<string> => {
  const project = (await $.session.cwd()).split('/').filter(Boolean).pop() ?? 'session'
  const messages = await $.session.messages().catch(() => [])
  // Skip what the app writes in the user's name: commands, their output, a compaction summary.
  const opening = (Array.isArray(messages) ? messages : [])
    .filter(m => m.role === 'user')
    .map(m => (m.text ?? '').replace(/\s+/g, ' ').trim())
    .find(t => t !== '' && !t.startsWith('<') && !t.startsWith('/') && !t.startsWith('This session is being continued'))
  return opening ? `${project} · “${clip(opening, OPENING_MAX)}”` : project
}

const togglePane = async ($: EngineInterface): Promise<void> => {
  if ((await $.ui.panes()).some(p => p.id === PANE)) await $.ui.close({ id: PANE })
  else await $.ui.open({ id: PANE, title: PANE_TITLE })
  $.ui.invalidate('ui.render') // the button shows pressed while the panel is open
}

const warnIfDue = async ($: EngineInterface, warnMin: number | null): Promise<void> => {
  const c = await read($, cache)
  if (warnMin === null || !c || c.isCold || c.tokens < WARN_TOKENS) return
  const ttlMs = await read($, ttl)
  // A cache whose whole life fits in the warning window would warn after every reply.
  if (ttlMs <= warnMin * 60_000) return
  const leftMs = ttlMs - ((await $.clock.now()) - c.lastAt)
  if (leftMs <= 0 || leftMs > warnMin * 60_000 || (await read($, warnedFor)) === c.lastAt) return
  await update($, warnedFor, () => c.lastAt)
  const where = await whereOf($)
  let text = `${where}: ${Math.round(c.tokens / 1000)}k tokens go cold in ${Math.ceil(leftMs / 60_000)}m`
  // With keep-warm off, weigh the re-cache against what 2h of pings from here would cost.
  const recache = nextCost(c.model, 'cold', c.tokens, ttlMs / 60_000)
  const perPing = nextCost(c.model, 'warm', c.tokens)
  const now = await $.clock.now()
  const pings = pingCount({ now, lastAt: c.lastAt, lastPromptAt: now, capMs: DEFAULT_CAP_MS, isBusy: false })
  if ((await read($, warm)).capMs === null && recache !== null && perPing !== null && pings > 0) {
    text += `. Re-cache ${usd(recache)}; Ember 2h would keep it warm for about ${usd(pings * perPing)}.`
  }
  const sent = await $.ui.notify(text, { title: 'Cache expiring' }).catch(() => null)
  if (!sent?.isSent) $.ui.toast(text)
}

const setCap = async ($: EngineInterface, capMs: number | null): Promise<void> => {
  const now = await $.clock.now()
  await update($, warm, () => ({ capMs, lastPromptAt: now, untilAt: null }))
}

/** The person's own off: auto keep-warm then stays out of this conversation. */
const switchOff = async ($: EngineInterface): Promise<void> => {
  await setCap($, null)
  await update($, autoOff, () => true)
}

/** How long an engine call may take before we go on without its answer: a hung one must not hold up a ping. PROPOSED. */
const CALL_WAIT_MS = 2_000

/** What an engine call answers, or null when it fails or is late. */
const inTime = async <T,>($: EngineInterface, call: Promise<T>): Promise<T | null> => {
  let timer: { cancel(): void } | undefined
  const late = new Promise<null>(resolve => {
    timer = $.clock.after(CALL_WAIT_MS, () => resolve(null))
  })
  const answer = await Promise.race([call.catch(() => null), late])
  timer?.cancel()
  return answer
}

/** The settings as the session loaded them. */
type Loaded = { readonly warnMinutes?: unknown; readonly autoKeepWarm?: unknown }

/** This plugin's settings as the /config menu holds them now, in one read, else as the session loaded them. */
const settingsOf = async ($: EngineInterface, loaded: Loaded): Promise<{ warn: unknown; auto: unknown }> => {
  const rows = await inTime($, $.config.list())
  const valueOf = (field: string, fallback: unknown) => {
    const row = Array.isArray(rows) ? rows.find(r => r.key === `emberline.${field}`) : undefined
    return row ? row.value : fallback
  }
  return { warn: valueOf('warnMinutes', loaded.warnMinutes), auto: valueOf('autoKeepWarm', loaded.autoKeepWarm) }
}

/** The next length the mobile button steps to: the next pick longer than the window now, then off past 12h. */
const nextEmber = (capMs: number | null): string =>
  capMs === null ? (WARM_PICKS[1] ?? 'off') : (WARM_PICKS.slice(1).find(p => (capFrom(p) ?? 0) > capMs) ?? 'off')

/** Saves one setting as the person would in /config; a refusal (a managed value, say) is told. */
const setOption = async ($: EngineInterface, field: string, value: string): Promise<void> => {
  const r = await $.config
    .set({ key: `emberline.${field}`, value })
    .catch((err: unknown) => ({ deny: err instanceof Error ? err.message : 'the setting could not be saved' }))
  if (r.deny !== undefined) $.ui.toast(`Not changed: ${r.deny}`)
  $.ui.invalidate('ui.render')
}

/** Asks for any length or clock time `/keep-warm` takes: `3h`, `until 18:30`, or a bare `18:30`. */
const askWarm = async ($: EngineInterface): Promise<void> => {
  const answer = await $.ui
    .ask('Keep this session warm for how long, or until when?', { header: 'Ember', options: ['3h', '4h', '8h'] })
    .catch(() => null) // dismissed: nothing changes
  if (answer === null) return
  const text = answer.trim().toLowerCase()
  const now = await $.clock.now()
  const capMs = capFrom(text)
  const untilAt = untilFrom(/^\d{1,2}:\d{2}$/.test(text) ? `until ${text}` : text, now)
  if (capMs !== null) await setCap($, capMs)
  else if (untilAt !== null) await setUntil($, untilAt)
  else $.ui.toast('Not set: give 1h to 12h, or a clock time within 12 hours, like 18:30.')
}

/** At a turn's end: a large session with keep-warm off, that the person has not switched off, gets the auto length. */
const autoWarmIfDue = async ($: EngineInterface, loaded: Loaded): Promise<void> => {
  const w = await read($, warm)
  const c = await read($, cache)
  if (w.capMs !== null || !c || c.tokens < WARN_TOKENS || (await read($, autoOff))) return
  if (!canHold(c, await read($, ttl))) return // a 5-minute cache cannot be held, so no auto window to show
  const { auto } = await settingsOf($, loaded)
  const capMs = typeof auto === 'string' ? capFrom(auto) : null
  if (capMs !== null) await setCap($, capMs)
}

/** Holds to a clock time; capMs is the span from now, so the readout's bar has a whole to measure against. */
const setUntil = async ($: EngineInterface, untilAt: number): Promise<void> => {
  const now = await $.clock.now()
  await update($, warm, () => ({ capMs: untilAt - now, lastPromptAt: now, untilAt }))
}

/** The window's name: `2h`, or `until 18:30`. */
const windowLabel = (w: Warm): string => (w.untilAt ? `until ${fmtClock(w.untilAt)}` : `${(w.capMs ?? 0) / HOUR_MS}h`)

/** Keeps the last pings on disk: a fork leaves no row in the transcript, so this is the only trace of one. */
const recordPing = async ($: EngineInterface, record: PingRecord): Promise<void> => {
  try {
    const old = ((await $.store.get(PING_LOG)) ?? []) as PingRecord[]
    await $.store.set(PING_LOG, [...old, record].slice(-PING_LOG_MAX))
  } catch {
    // A record that cannot be written must not stop the ping or the warning after it.
  }
}

/** One fork over the transcript. Resolves the tokens the cache served, or null and switches keep-warm off. */
const ping = async ($: EngineInterface, guard: PingGuard): Promise<number | null> => {
  // Claimed before any await; callers check it with no await in between, so only one fork runs.
  guard.isPinging = true
  let served = 0
  let isTimedOut = false
  let timer: { cancel(): void } | undefined
  let startedAt = 0
  let tokens = 0
  let costUsd: number | null = null
  try {
    startedAt = await $.clock.now()
    const held = await read($, cache)
    tokens = held?.tokens ?? 0
    const model = held?.model || (await $.session.model())
    // A fork cannot be cancelled, so a late one may still bill; the timeout only stops waiting.
    const late = new Promise<null>(resolve => {
      timer = $.clock.after(PING_TIMEOUT_MS, () => resolve(null))
    })
    const r = await Promise.race([$.model.fork({ prompt: PING_PROMPT }), late])
    if (r === null) isTimedOut = true
    else if ('usage' in r) {
      // Every answer with usage was billed; only a completed one says anything about the cache.
      costUsd = costOf(model, r.usage)
      if (r.isAnswered || r.reason === 'empty-reply') served = r.usage.cache_read_input_tokens
    }
  } catch {
    served = 0
  } finally {
    guard.isPinging = false
    timer?.cancel()
  }
  const isServed = served > 0 && served >= tokens * SERVED_SHARE
  await recordPing($, { at: startedAt, served, tokens, isServed })
  await update($, ledger, l => ({
    count: (l?.count ?? 0) + 1,
    costUsd: (l?.costUsd ?? 0) + (costUsd ?? 0),
    lastAt: startedAt,
    lastServed: served,
    // A ping with no usage back (timed out, threw) or an unpriced model may still have billed.
    isFloor: (l?.isFloor ?? false) || costUsd === null,
  }))
  if (isServed) {
    // A reply that landed while the ping was out touched the cache later; keep its time.
    await update($, cache, c => (c ? { ...c, lastAt: Math.max(c.lastAt, startedAt) } : c))
    return served
  }
  await update($, warm, w => ({ ...w, capMs: null }))
  await update($, autoOff, () => true) // a failed ping is not retried by auto keep-warm either
  const text = isTimedOut
    ? `Keep-warm stopped: the ping did not answer in ${PING_TIMEOUT_MS / 60_000} minutes`
    : `Keep-warm stopped: the ping read ${Math.round(served / 1000)}k of ${Math.round(tokens / 1000)}k tokens from the cache`
  const sent = await $.ui.notify(text, { title: 'Keep-warm' }).catch(() => null)
  if (!sent?.isSent) $.ui.toast(text)
  return null
}

const pingIfDue = async ($: EngineInterface, guard: PingGuard, isBusy: boolean): Promise<void> => {
  const c = await read($, cache)
  if (!c || guard.isPinging || !canHold(c, await read($, ttl))) return
  const w = await read($, warm)
  const isDue = shouldPing({ now: await $.clock.now(), lastAt: c.lastAt, lastPromptAt: w.lastPromptAt, capMs: w.capMs, isBusy, untilAt: w.untilAt })
  // Checked again with no await before ping claims it, so a ping started meanwhile wins.
  if (isDue && !guard.isPinging) await ping($, guard)
}

/** One ping on request, from the command or the picker, and what to tell the person. */
const pingNow = async ($: EngineInterface, guard: PingGuard, isBusy: boolean): Promise<string> => {
  if (isBusy) return 'Not pinged: a turn is running.' // its own requests keep the cache; a fork mid-turn could fail
  const c = await read($, cache)
  if (!c) return 'Nothing to ping yet.'
  if (c.isCold || (await $.clock.now()) - c.lastAt >= LATE_MS) return 'Not pinged: the cache may have lapsed, and a ping would pay to rebuild it.'
  if ((await read($, ttl)) < TTL_MS) return 'Not pinged: this session\'s cache lives 5 minutes, too short to keep warm.'
  if (guard.isPinging) return 'A ping is already out.' // no await between this check and ping's claim
  const served = await ping($, guard)
  return served === null ? 'The ping did not read the cache, so keep-warm is off.' : `Ping read ${Math.round(served / 1000)}k tokens from the cache.`
}

/** Where keep-warm and the cache stand, in the words the command and the picker both give. */
const statusText = async ($: EngineInterface, isBusy: boolean): Promise<string> => {
  const w = await read($, warm)
  const c = await read($, cache)
  const tally = await read($, ledger)
  if (!c || c.lastAt <= 0) return `Keep-warm ${w.capMs === null ? 'off' : `on (${windowLabel(w)})`}. No cache yet.`
  const now = await $.clock.now()
  const ttlMs = await read($, ttl)
  const hold = { now, lastAt: c.lastAt, lastPromptAt: w.lastPromptAt, capMs: w.capMs, isBusy, untilAt: w.untilAt }
  const left = canHold(c, ttlMs) ? emberLeftMs(hold) : 0
  const ember =
    w.capMs === null ? 'Keep-warm off.' : left > 0 ? `Keep-warm on (${windowLabel(w)}), ${fmtIdle(left)} left.` : `Keep-warm on (${windowLabel(w)}), not pinging now.`
  const cold = c.isCold || now - c.lastAt >= ttlMs
  const coldAt = left > 0 ? coldAtMs(hold) : c.lastAt + ttlMs
  const cacheText = cold ? 'Cache cold.' : `Cache warm, ${tok(c.tokens)} tokens, cold about ${fmtClock(coldAt)}.`
  const tallyText = tally
    ? ` ${tally.count} ping${tally.count === 1 ? '' : 's'}, ${tally.isFloor ? 'at least ' : ''}${usd(tally.costUsd)} spent, last ${fmtClock(tally.lastAt)} read ${tok(tally.lastServed)}.`
    : ''
  return `${ember} ${cacheText}${tallyText}`
}

const warmCommand = async ($: EngineInterface, args: string, guard: PingGuard, isBusy: boolean): Promise<string> => {
  const arg = args.trim()
  const w = await read($, warm)
  if (arg === 'ping') return pingNow($, guard, isBusy)
  if (arg === 'status') return statusText($, isBusy)
  if (arg.startsWith('until')) {
    const untilAt = untilFrom(arg, await $.clock.now())
    if (untilAt === null) return WARM_USAGE
    await setUntil($, untilAt)
    return `Keep-warm on until ${fmtClock(untilAt)}, this session only.`
  }
  if (arg === 'off' || (arg === '' && w.capMs !== null)) {
    await switchOff($)
    return 'Keep-warm off.'
  }
  const capMs = arg === '' ? DEFAULT_CAP_MS : capFrom(arg)
  if (capMs === null) return WARM_USAGE
  await setCap($, capMs)
  return `Keep-warm on: up to ${capMs / HOUR_MS}h of idle time, this session only.`
}

/** `off` is no cap: `capFrom` answers null for it. `ping` pings now and leaves the time as it was. */
const pickWarm = async ($: EngineInterface, value: string, guard: PingGuard, isBusy: boolean): Promise<void> => {
  if (value === CUSTOM_PICK) {
    await askWarm($)
    $.ui.invalidate('ui.render') // the picker shows the answer, or the old value back
    return
  }
  if (value === PING_PICK || value === STATUS_PICK) {
    $.ui.toast(value === PING_PICK ? await pingNow($, guard, isBusy) : await statusText($, isBusy))
    $.ui.invalidate('ui.render') // neither changes the time, so redraw to put the picked one back
    return
  }
  if (value.startsWith('until ')) {
    const untilAt = untilFrom(value, await $.clock.now())
    if (untilAt === null) $.ui.toast('Not set: that time is more than 12 hours away.')
    else await setUntil($, untilAt)
    return
  }
  const capMs = capFrom(value)
  if (capMs === null) await switchOff($)
  else await setCap($, capMs)
}

/**
 * A clock time does not come round again on the next prompt, as a cap does: once passed, keep-warm
 * switches off, and stays off, since the person chose when it ends.
 */
const expireUntil = async ($: EngineInterface): Promise<void> => {
  const w = await read($, warm)
  if (w.capMs !== null && w.untilAt && (await $.clock.now()) >= w.untilAt) await switchOff($)
}

/** Tells the person once when keep-warm's window runs out while the cache is still warm, and when it goes cold. */
const endIfDue = async ($: EngineInterface, warnMin: number | null): Promise<void> => {
  const w = await read($, warm)
  const c = await read($, cache)
  // The same opt-out and size floor as the expiry warning.
  if (w.capMs === null || !c || warnMin === null || c.tokens < WARN_TOKENS) return
  const now = await $.clock.now()
  const end = w.untilAt ?? w.lastPromptAt + w.capMs
  if (now < end || (await read($, endedFor)) === end) return
  await update($, endedFor, () => end)
  const ttlMs = await read($, ttl)
  if (c.isCold || now - c.lastAt >= ttlMs) return // already cold: nothing left to say
  const where = await whereOf($)
  const text = `${where}: Ember ended. ${tok(c.tokens)} tokens go cold about ${fmtClock(c.lastAt + ttlMs)}`
  const sent = await $.ui.notify(text, { title: 'Keep-warm' }).catch(() => null)
  if (!sent?.isSent) $.ui.toast(text)
}

/**
 * Tells the person once when no tick ran between the ping falling due and the last moment it
 * could go (the timer slept with the computer), while keep-warm was on and holding the cache.
 * A tick inside that window, whatever it did there (pinged, waited on a turn), rules it out.
 */
const missedIfDue = async ($: EngineInterface, warnMin: number | null, isQuiet: () => boolean): Promise<void> => {
  const c = await read($, cache)
  const now = await $.clock.now()
  if (!c || c.lastAt <= 0 || now - c.lastAt < PING_MS) return
  // Past the window, a turn or ping in flight may yet move the cache's time: judge once it is done.
  // Inside the window a busy tick still claims it, since a tick did run there.
  if (now - c.lastAt >= LATE_MS && !isQuiet()) return
  if ((await read($, seenFor)) === c.lastAt) return // claimed already: the common case, with no write
  let isFirst = false
  // One claim per cache cycle, inside the update, so ticks that wake together tell once.
  await update($, seenFor, s => {
    isFirst = s !== c.lastAt
    return c.lastAt
  })
  if (!isFirst || now - c.lastAt < LATE_MS) return
  const w = await read($, warm)
  const ttlMs = await read($, ttl)
  if (w.capMs === null || warnMin === null || c.tokens < WARN_TOKENS || !canHold(c, ttlMs)) return
  const due = c.lastAt + PING_MS
  const end = w.untilAt ?? w.lastPromptAt + w.capMs
  // Due inside the window: past its end, a missing ping is keep-warm finishing, not missing.
  // A switch-on after the wake needs no test: the first tick after the wake has claimed the cycle.
  if (due >= end) return
  await update($, warnedFor, () => c.lastAt) // this says when it goes cold: no expiry warning on top
  const coldAt = c.lastAt + ttlMs
  // Nor an "Ember ended" for a window that ends before this cache would go cold anyway.
  if (end <= coldAt) await update($, endedFor, () => end)
  const where = await whereOf($)
  const text = `${where}: Ember missed its ping, likely while the computer slept. ${tok(c.tokens)} tokens ${now < coldAt ? 'go cold about' : 'went cold at'} ${fmtClock(coldAt)}`
  const sent = await $.ui.notify(text, { title: 'Keep-warm' }).catch(() => null)
  if (!sent?.isSent) $.ui.toast(text)
}

const toggleWarm = async ($: EngineInterface): Promise<void> => {
  const w = await read($, warm)
  if (w.capMs === null) await setCap($, DEFAULT_CAP_MS)
  else await switchOff($)
}

/** Never throws: a band that cannot note a call must not stop the call. */
const noteTool = async ($: EngineInterface, run: Omit<ToolRun, 'startedAt'>): Promise<void> => {
  try {
    const startedAt = await $.clock.now()
    await update($, tools, list => [...list, { ...run, startedAt }])
  } catch {
    // The row just misses this call.
  }
}

/**
 * A spawned subagent's calls stay off the row: its `N agents` part stands for them. A
 * forked skill runs as a loop with no spawn, so no count holds it and its calls still show.
 * Never throws: a band that cannot tell must not stop the call.
 */
const isCounted = async ($: EngineInterface, agentId: string | undefined): Promise<boolean> => {
  if (!agentId) return false
  try {
    return (await read($, agents)).some(a => a.id === agentId)
  } catch {
    return false
  }
}

/** Puts each counted subagent's tool, and whether it waits, on its row. Never throws. */
const noteRows = async ($: EngineInterface, flights: Flights, ids: readonly string[]): Promise<void> => {
  try {
    if (!(await read($, agents)).some(a => ids.includes(a.id))) return
    // Both are asked of the flights as the rows are written, so two writes that cross leave the latest truth.
    await update($, agents, list =>
      list.map(a => (ids.includes(a.id) ? { ...a, tool: flights.toolOf(a.id) ?? a.tool, isWaiting: flights.isAsking(a.id) } : a)))
  } catch {
    // The rows keep their last word.
  }
}

/**
 * One change to the calls in flight, then to the caller's row: for a call that starts, or when whether
 * it waits changed. Judged by the flights and not the row, since all the reads of one hook see the moment
 * of its first. The main session has no row. Never throws, and waits for nothing: no tool call is held up.
 */
const noteFlight = ($: EngineInterface, flights: Flights, agentId: string | undefined, change: () => void, isStart = false): void => {
  try {
    if (agentId === undefined) return change()
    const wasAsking = flights.isAsking(agentId)
    change()
    if (isStart || flights.isAsking(agentId) !== wasAsking) void noteRows($, flights, [agentId])
  } catch {
    // The row misses this change.
  }
}

/** How often a tick looks at the nested sessions: each time while one shows, else once in `NESTED_IDLE_MS`. */
const NESTED_TICK_MS = 10_000
const NESTED_IDLE_MS = 30_000
/** Without a good answer this long, what shows may no longer be so, and goes. PROPOSED. */
const NESTED_LOST_MS = 60_000

/** A saved progress older than this is of no use to anyone. PROPOSED. */
const PROGRESS_KEPT_MS = 24 * HOUR_MS

/**
 * The app's id for this session, the ticks since it was last asked, when it last answered well, whether this
 * session is itself nested, and the progress it last saved, as JSON. Lost on reload.
 */
type NestedPoll = { readonly me: string; ticks: number; goodAt: number; isNested: boolean; saved?: string }

/** What the store holds under `key`, in a box, since it may hold nothing; null when it fails or is late. */
const stored = ($: EngineInterface, key: string): Promise<{ value: unknown } | null> => inTime($, $.store.get(key).then(value => ({ value })))

/** A nested session with the progress it saved, or with what it was last known to be where the store fails. */
const withProgress = async ($: EngineInterface, n: NestedRun, last: NestedRun | undefined): Promise<NestedRun> => {
  const entry = await stored($, progressKey(n.id))
  const progress = entry ? parseProgress(entry.value) : last?.progress
  return progress ? { ...n, progress } : n
}

/** Saves how far this session has got, for the one it is nested under: only if it is, and only a change. Never throws. */
const saveProgress = async ($: EngineInterface, poll: NestedPoll, tool: string | undefined): Promise<void> => {
  try {
    if (!poll.isNested) return
    const now = await $.clock.now()
    const progress = progressOf(await read($, plan), tool, now)
    const json = JSON.stringify(progress)
    if (json === poll.saved) return
    const isSaved = await inTime($, $.store.set(progressKey(poll.me), { ...progress, at: now }).then(() => true))
    if (isSaved) poll.saved = json
  } catch {
    // The next tick tries again.
  }
}

/** Deletes the progress of sessions that have not saved any for long. Never throws. */
const dropOldProgress = async ($: EngineInterface): Promise<void> => {
  try {
    const now = await $.clock.now()
    for (const key of (await inTime($, $.store.keys())) ?? []) {
      if (!key.startsWith(progressKey(''))) continue
      const entry = await stored($, key)
      if (!entry) continue
      const at = (entry.value as { at?: unknown } | null | undefined)?.at
      if (typeof at !== 'number' || now - at >= PROGRESS_KEPT_MS) await inTime($, $.store.delete(key))
    }
  } catch {
    // The next session's start tries again.
  }
}

/** Asks the app which sessions nested under this one work or wait, and whether this one is nested. It goes to no model and asks for no approval. Never throws. */
const pollNested = async ($: EngineInterface, poll: NestedPoll): Promise<void> => {
  try {
    poll.ticks = 0
    const [answer, own] = await Promise.all([
      inTime($, $.mcp.call('ccd_session_mgmt', 'list_sessions', { linked: true, limit: 100 })),
      inTime($, $.mcp.call('ccd_session_mgmt', 'get_session', { session_id: 'self' })),
    ])
    poll.isNested = (own && !own.isError ? isNestedIn(own.content) : null) ?? poll.isNested
    const sessions = answer && !answer.isError ? sessionsIn(answer.content) : null
    const now = await $.clock.now()
    if (sessions) poll.goodAt = now
    else if (now - poll.goodAt < NESTED_LOST_MS) return
    const held = await read($, nested)
    const put = await Promise.all(nestedFrom(sessions ?? [], poll.me, held, now).map(n => withProgress($, n, held.find(h => h.id === n.id))))
    if (!sameNested(held, put)) await update($, nested, () => put)
  } catch {
    // The next tick tries again.
  }
}

/** Polls when one shows, or when the last poll is long enough ago. Never throws. */
const tickNested = async ($: EngineInterface, poll: NestedPoll): Promise<void> => {
  try {
    // Counted, not timed: a tick that reads the clock a millisecond early would put the poll off to the next.
    const isDue = ++poll.ticks * NESTED_TICK_MS >= NESTED_IDLE_MS
    if (isDue || (await read($, nested)).length > 0) await pollNested($, poll)
  } catch {
    // The next tick tries again.
  }
}

/** Whether the engine holds a subagent as waiting on work of its own. False when its list fails or is late. */
const waitsOnWork = async ($: EngineInterface, id: string): Promise<boolean> => {
  const live = await inTime($, $.agent.list())
  return Array.isArray(live) && live.some(a => a.id === id && a.status === 'waiting')
}

/**
 * A subagent's turn ended at `at`, and so did it, unless it may wait on work of its own and does: then
 * only its approval is over. One that began again since is left alone.
 */
const settleAgent = async ($: EngineInterface, id: string, reason: TurnCompleteReason, at: number, mayWait: boolean): Promise<void> => {
  const isHeld = mayWait && (await waitsOnWork($, id))
  await update($, agents, list => {
    if (list.some(a => a.id === id && runAtOf(a) > at)) return list
    return isHeld ? list.map(a => (a.id === id ? { ...a, isWaiting: false } : a)) : endRun(list, id, reason, at)
  })
}

/**
 * Ends the subagents that the engine no longer runs, so that one which never reports its end goes.
 * Never throws: a list that fails or is late ends nothing.
 */
const endLost = async ($: EngineInterface): Promise<void> => {
  try {
    const held = await read($, agents)
    if (!held.some(a => a.status === 'running')) return
    const now = await $.clock.now() // before the list, so a run that begins while it is out counts as young
    const live = await inTime($, $.agent.list())
    if (!Array.isArray(live)) return
    const put = reconcile(held, live, now)
    if (put.every((a, i) => a === held[i])) return
    await update($, agents, list => reconcile(list, live, now))
  } catch {
    // The next tick tries again.
  }
}

/**
 * A call that starts or stops background work changes the row at once, not at the turn's end.
 * The main agent's alone: a subagent's work reaches the row with the next list. Never throws.
 */
const noteBackground = async <R,>($: EngineInterface, e: { tool: string; agentId?: string; description?: unknown }, done: R): Promise<R> => {
  if (e.agentId) return done
  try {
    const result = (done as { result?: unknown }).result
    const stopped = stoppedBackground(e.tool, result)
    const started = startedBackground(e.tool, e, result, await $.clock.now())
    if (stopped) await update($, background, held => held.filter(b => b.id !== stopped))
    if (started) await update($, background, held => [...held.filter(b => b.id !== started.id), started])
  } catch {
    // The turn-end list brings it.
  }
  return done
}

/** The engine's list of background work in flight, onto the row. Never throws. */
const noteBackgroundList = async ($: EngineInterface, tasks: Parameters<typeof backgroundFrom>[0] | undefined): Promise<void> => {
  try {
    const now = await $.clock.now()
    await update($, background, held => backgroundFrom(tasks ?? [], held, now))
  } catch {
    // The row keeps its last list.
  }
}

const dropTool = async ($: EngineInterface, id: number): Promise<void> => {
  try {
    await update($, tools, list => list.filter(t => t.id !== id))
  } catch {
    // A stale row beats a failed tool.
  }
}

/** `summary` counts locally and sends no request; `full` would call the token-count API. */
const refreshMix = async ($: EngineInterface): Promise<void> => {
  const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => null)
  const breakdown = usage?.context.breakdown
  if (!breakdown) return
  const rows = breakdown.categories.filter(c => c.kind === 'used' && c.tokens > 0).map(c => ({ name: c.name, tokens: c.tokens }))
  await update($, mix, () => ({ rows, window: breakdown.rawMaxTokens }))
}

/** Asks Haiku to label the steps that have no label. The answer goes to the list held when it comes, by exact title. */
const labelSteps = async ($: EngineInterface, list: Plan): Promise<void> => {
  const titles = unlabelled(list)
  if (titles.length === 0) return
  const answer = await $.model.complete({
    model: 'haiku',
    effort: 'low',
    maxTokens: 400,
    timeoutMs: 8000,
    system: LABEL_SYSTEM,
    prompt: JSON.stringify(titles),
  })
  const labels = answer.isAnswered ? parseLabels(answer.text, titles.length) : null
  if (labels) await update($, plan, p => p && withLabels(p, titles, labels))
}

/** Keeps the time of each skip on disk, the only trace that a compaction would have run. */
const recordSkip = async ($: EngineInterface, at: number): Promise<void> => {
  try {
    const old = ((await $.store.get(COMPACT_SKIPS)) ?? []) as number[]
    await $.store.set(COMPACT_SKIPS, [...old, at].slice(-PING_LOG_MAX))
  } catch {
    // The skip stands without its record.
  }
}

/** The usage windows as last reported. */
const noteWindows = async ($: EngineInterface, list: readonly Window[]): Promise<void> => {
  const cleaned = clean(list)
  await update($, windows, () => cleaned)
  // Every session adds to the one log, so the recent pace reaches back past this session's start.
  // A store that fails leaves the forecast on the average since the reset, nothing worse.
  try {
    const now = await $.clock.now()
    const stored = ((await $.store.get(PACE_LOG)) ?? {}) as PaceLog
    let log = stored
    for (const w of cleaned) {
      const resetsAt = w.resetsAt ? Date.parse(w.resetsAt) : NaN
      log = noteReading(log, w.kind, w.percentUsed, Number.isNaN(resetsAt) ? null : resetsAt, now)
    }
    if (log !== stored) await $.store.set(PACE_LOG, log)
    await update($, pace, () => log)
  } catch {
    // The next reading tries again.
  }
}

const pull = async ($: EngineInterface): Promise<void> => {
  const u = await $.session.usage()
  await noteWindows($, u.rateLimits)
}

/** Fresh context figures from the engine onto the cache facts, when it has them. */
const measure = async ($: EngineInterface, lastAt: number | null, model: string | null): Promise<void> => {
  const u = await $.session.usage()
  const m = model ?? (await $.session.model())
  await update($, cache, c => ({
    lastAt: lastAt ?? c?.lastAt ?? 0,
    tokens: u.context.tokens && u.context.tokens > 0 ? u.context.tokens : (c?.tokens ?? 0),
    window: u.context.window || c?.window || 0,
    model: m || c?.model || null,
    hit: c?.hit ?? null,
    costUsd: u.cost?.usd ?? c?.costUsd,
    // A new request time means a request rebuilt the cache; otherwise a switched model's stays cold.
    isCold: lastAt !== null && lastAt !== c?.lastAt ? undefined : c?.isCold,
  }))
}

export const register: Register = (on, options) => {
  // The module variable resets on reload, which at worst lets one warning through mid-turn.
  let inTurn = false
  const guard: PingGuard = { isPinging: false }
  const crState: CrState = { ledger: '', gtask: '', isBusy: false, isAdding: false }
  let toolSeq = 0
  // Reset on reload too: a subagent's next call or the end of its turn puts its row right.
  const flights = newFlights()
  let flightSeq = 0
  /** The tool the main session last started, for the session this one may be nested under. */
  let lastTool: string | undefined
  // Whether the app has sent a stop list this session. Where an organization withholds the stop hooks,
  // nothing would end a live background entry, so it ends with the turn. Reset on reload, which at worst
  // restarts an entry's age when the next list re-adds it.
  let hasStopList = false
  let mixAt = -Infinity

  on('session.start', async ($, e, next) => {
    // Timer first: a failed read or registration must not stop the band ticking.
    $.clock.every(TICK_MS, async () => {
      $.ui.invalidate('ui.render')
      void endLost($) // not awaited: an engine's list that hangs must not hold up the pings
      try {
        const warnMin = warnMinutesOf((await settingsOf($, options)).warn)
        // First, so a tick that wakes past a sleep judges the gap before anything moves the cache's time.
        await missedIfDue($, warnMin, () => !inTurn && !guard.isPinging) // read when it decides, not when the tick began
        // In this order: a ping at 50 minutes idle lands before a warning due in the same tick.
        await pingIfDue($, guard, inTurn)
        // A ping still out from an earlier tick may yet reset the hour: no warning until it lands.
        if (!inTurn && !guard.isPinging) await warnIfDue($, warnMin)
        if (!inTurn && !guard.isPinging) await endIfDue($, warnMin)
        // After the notice had its chance, and whatever the turn or settings: an until time ends on time.
        await expireUntil($)
      } catch {
        // The next tick tries again.
      }
    })
    await pull($).catch(() => null)
    await $.command.register({ name: 'agents-panel', description: 'Show or hide the Running panel: subagents, nested sessions and background tasks' }).catch(() => null)
    await $.command.register({ name: 'keep-warm', description: 'Keep this idle session\'s cache warm: 1h to 12h, until HH:MM, off, ping, or status' }).catch(() => null)
    // Not awaited: a file hook that stalls must not hold up the session's start. Without it the card shows no version.
    void noteVersion($).catch(() => null)
    const home = await $.env.get('HOME').catch(() => undefined)
    crState.ledger = home ? `${home}${CR_LEDGER_REL}` : ''
    crState.gtask = home ? `${home}${CR_GTASK_REL}` : ''
    // Not awaited either: the ledger takes about half a second. Then every 5 minutes, as the Control Room pane reads.
    void refreshCr($, crState).catch(() => null)
    $.clock.every(CR_REFRESH_MS, () => refreshCr($, crState).catch(() => null))
    // Only the desktop app gives a session this id, and only it knows of nested ones. Not awaited: it may be slow to answer.
    const me = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID').catch(() => undefined)
    if (me) {
      const poll: NestedPoll = { me, ticks: 0, goodAt: await $.clock.now(), isNested: false }
      void pollNested($, poll)
      void dropOldProgress($)
      $.clock.every(NESTED_TICK_MS, async () => {
        await tickNested($, poll)
        await saveProgress($, poll, lastTool)
      })
    }
    return next(e)
  })

  on('command.run', { command: 'keep-warm' }, async ($, e) => ({ text: await warmCommand($, e.args, guard, inTurn) }))

  // Only a prompt reopens the idle window. A turn would not do: nothing here can rule
  // out a fork raising turn events, and that would let the pings run on for ever.
  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta || e.command) return next(e) // a wake or a slash command is not the person returning
    const now = await $.clock.now()
    await update($, warm, w => ({ ...w, lastPromptAt: now }))
    return next(e)
  }).catch(($, e, next) => next(e)) // the band never holds up a prompt

  // The panel's own close control lets the button go too.
  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    if (e.id === PANE) $.ui.invalidate('ui.render')
    return r
  })

  on('command.run', { command: 'agents-panel' }, async $ => {
    await togglePane($)
    return { text: 'Running panel toggled.' }
  })

  // The app summarises an idle session over 200k at 54 minutes, which would swap out the
  // very context keep-warm holds. Only that ahead-of-time pass stops; the threshold's runs.
  on('session.compact', { trigger: 'precompute' }, async ($, e, next) => {
    const w = await read($, warm)
    const now = await $.clock.now()
    const c = await read($, cache)
    // Only a cache keep-warm can still hold is worth the full context: the same test as the ribbon's
    // ember readout, so not a switched model's, a 5-minute one, or one past the last possible ping.
    const holds = c !== null && canHold(c, await read($, ttl)) &&
      emberLeftMs({ now, lastAt: c.lastAt, lastPromptAt: w.lastPromptAt, capMs: w.capMs, isBusy: false, untilAt: w.untilAt }) > 0
    if (e.agentId || !holds) return next(e)
    await recordSkip($, now)
    return { skip: 'keep-warm is holding this session' }
  })

  // A turn must still end, and a subagent still stop: the list never throws.
  on('classic.Stop', async ($, e, next) => {
    hasStopList = true
    await noteBackgroundList($, e.background_tasks)
    return next(e)
  })

  on('classic.SubagentStop', async ($, e, next) => {
    hasStopList = true
    await noteBackgroundList($, e.background_tasks)
    return next(e)
  })

  // No .catch: running `next` a second time would run the tool twice. The helpers never throw.
  on('tool.call', async ($, e, next) => {
    const { agentId, tool } = e
    if (agentId === undefined && !tool.startsWith('mcp__ccd_')) lastTool = tool // the app's own tools are its plumbing
    const callId = e.tool_use_id || `call-${++flightSeq}`
    noteFlight($, flights, agentId, () => flights.start(callId, agentId, tool), true)
    try {
      if (!isWatched(tool) || (await isCounted($, agentId))) return await noteBackground($, e, await next(e))
      const id = ++toolSeq
      await noteTool($, { id, name: tool })
      try {
        return await noteBackground($, e, await next(e))
      } finally {
        await dropTool($, id)
      }
    } finally {
      noteFlight($, flights, agentId, () => flights.end(callId))
    }
  })

  // The call was allowed and is about to run, so no prompt of its waits.
  on('tool.run', async ($, e, next) => {
    noteFlight($, flights, e.agentId, () => flights.allow(e.tool_use_id))
    return next(e)
  })

  // Claude Code says so once a prompt has gone 6 s without an answer.
  on('classic.Notification', async ($, e, next) => {
    try {
      const marked = e.notification_type === 'permission_prompt' ? flights.prompt() : []
      if (marked.length > 0) void noteRows($, flights, marked)
    } catch {
      // The rows miss this prompt.
    }
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.deny !== undefined) return started
    // After next the agent runs, so this stays out of a .catch that would start it twice.
    try {
      const at = await $.clock.now()
      const id = started.agentId ?? e.tool_use_id
      // One with no id of its own runs elsewhere and never reports its end, so a tick must let it go.
      const isWorkflow = e.workflow !== undefined && started.agentId !== undefined
      await update($, agents, list => startRun(list, { id, description: e.description, model: started.model, isWorkflow }, at))
    } catch {
      // The panel misses one row; the spawn stands.
    }
    return started
  })

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) inTurn = true
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      await noteWindows($, e.rateLimits)
    }
    if (e.changed.includes('context') && e.context.tokens && e.context.tokens > 0) {
      const tokens = e.context.tokens
      await update($, cache, c => (c ? { ...c, tokens, window: e.context.window || c.window } : c))
    }
    return next(e)
  })

  // A resumed or forked session knows how long it was away and how big it is.
  on('classic.SessionStart', async ($, e, next) => {
    const r = await next(e)
    if (e.source === 'clear' || e.source === 'compact') {
      await update($, cache, () => null)
      await update($, fold, () => null)
      await update($, mix, () => null)
      if (e.source === 'clear') {
        await update($, warm, w => ({ ...w, capMs: null }))
        await update($, ledger, () => null) // a new conversation starts a new tally
        await update($, agents, () => []) // and has run no subagents
        await update($, plan, () => null) // nor a task list
        await update($, hits, () => [])
        await update($, autoOff, () => false) // auto keep-warm may switch on again
      }
    } else if ((e.source === 'resume' || e.source === 'fork') && typeof e.seconds_since_last_response === 'number') {
      const now = await $.clock.now()
      const lastAt = now - e.seconds_since_last_response * 1000
      const window = (await $.session.usage()).context.window
      const model = typeof e.model === 'string' ? e.model : await $.session.model()
      const tokens = typeof e.context_tokens === 'number' ? e.context_tokens : 0
      // The engine knows the real TTL; inside the hour this means a 5-minute cache that lapsed.
      const isCold = e.prompt_cache_likely_expired === true ? true : undefined
      await update($, cache, () => ({ lastAt, tokens, window, model, isCold }))
    }
    return r
  }).catch(($, e, next) => next(e)) // a band that fails to seed never holds up the session

  // A model switch reports how long this session's cache lives. A new model starts its own
  // cache, so the old one stops counting and nothing pings it until the next reply; a resume
  // restores the model the cache was built on, so it stays as it was.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const r = await next(e)
    await update($, ttl, () => (e.cache_ttl === '5m' ? 5 * 60_000 : TTL_MS))
    if (e.source !== 'resume' && e.from_model !== e.to_model) {
      await update($, cache, c => (c ? { ...c, model: e.to_model, isCold: true } : c))
    }
    return r
  }).catch(($, e, next) => next(e)) // a band that fails to note a switch never holds it up

  // The cache's hour runs from a request's start, but only a request that got a
  // response touched it, so the start time lands once the usage has come back.
  on('turn.step', async function* ($, e, next) {
    const agentId = e.agentId
    const startedAt = await $.clock.now()
    const result = yield* next(e)
    // Read here, as the app's own list does: the tool itself can queue behind a long command.
    if (!agentId) {
      const now = await $.clock.now()
      const before = await read($, plan)
      // A list the render no longer shows is gone, though a timer lost to a reload left it held:
      // a stray progress call must not reopen it, nor a continuation inherit its start.
      const live = (p: Plan | null): Plan | null => (p && isShown(p, now) ? p : null)
      for (const use of result.toolUses) {
        if (use.name === UPDATE_PLAN) await update($, plan, p => applyPlan(live(p), use.input as Record<string, unknown>, now))
        if (use.name === WRAP_UP) await update($, plan, p => wrapUpPlan(live(p), now))
      }
      // A list that just finished shows its finish for a while, then goes, unless a later call replaced it.
      // The render hides it by isShown too, for a timer lost to a reload.
      const after = await read($, plan)
      // Not awaited: the turn goes on, and the pill shows its number alone until the labels come, if they do.
      const hasList = result.toolUses.some(use => use.name === UPDATE_PLAN && Array.isArray((use.input as Record<string, unknown> | null)?.items))
      if (hasList && after) void labelSteps($, after).catch(() => null)
      const finishedAt = after?.finishedAt
      if (finishedAt !== undefined && finishedAt !== before?.finishedAt) {
        $.clock.after(FINISH_SHOW_MS, async () => {
          await update($, plan, p => (p?.finishedAt === finishedAt ? null : p))
          $.ui.invalidate('ui.render')
        })
      }
      // A bar that just moved is redrawn without its slide once that is over, so a later redraw cannot replay it.
      const slidAt = after?.slid?.at
      if (slidAt !== undefined && slidAt !== before?.slid?.at) $.clock.after(SLIDE_SHOW_MS, () => $.ui.invalidate('ui.render'))
    }
    const usage = result.usage
    if (!usage) return result
    if (agentId) {
      await update($, agents, list => list.map(a => (a.id === agentId ? addUsage(a, usage.model || e.model, usage) : a)))
    } else {
      const sent = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
      const hit = sent > 0 ? Math.round((usage.cache_read_input_tokens / sent) * 100) : null
      if (hit !== null) await update($, hits, h => [...h, hit].slice(-HITS_MAX))
      // The first reply is the first time the size is known, so read the window once here:
      // waiting for a turn to end would keep a new session's ribbon bare through its first turn.
      const held = await read($, cache)
      const window = held?.window || ((await $.session.usage().catch(() => null))?.context.window ?? 0)
      await update($, cache, c => ({
        lastAt: startedAt,
        tokens: sent || (c?.tokens ?? 0),
        window,
        // The turn's end reads the model too, but a long first turn would show no price until then.
        model: c?.model ?? usage.model ?? e.model ?? null,
        hit,
        costUsd: c?.costUsd,
      }))
      // A long turn would otherwise leave the panel far behind the ribbon's token count.
      if (startedAt - mixAt >= MIX_REFRESH_MS) {
        mixAt = startedAt
        await refreshMix($)
      }
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) inTurn = false
    else flights.clear(e.agentId)
    // Before next, so that a run which begins while a slow hook holds this end counts as a later one.
    const at = e.agentId ? await $.clock.now() : 0
    const r = await next(e)
    if (e.agentId) {
      const id = e.agentId
      // Only one that answered may still wait on its own work. Then it is not awaited: the engine's list must
      // not hold up the turn's end.
      const mayWait = e.reason === 'answer' && (await isCounted($, id))
      const settled = settleAgent($, id, e.reason, at, mayWait)
      if (mayWait) void settled.catch(() => null)
      else await settled
      return r
    }
    void refreshCr($, crState).catch(() => null)
    // The list outlives the turn, as the app's does: a turn woken by an agent sends only
    // progress. wrap_up ticks it done unless its current step waits on a side session,
    // a new list replaces it, /clear drops it.
    await update($, tools, () => [])
    if (!hasStopList) await update($, background, () => [])
    await refreshMix($)
    const now = await $.clock.now()
    const c = await read($, cache)
    // turn.step stamps the exact request time; a turn that answered with no step seen floors at its end.
    const lastAt = e.usage && (!c || now - c.lastAt > e.durationMs) ? now : (c?.lastAt ?? null)
    await measure($, lastAt, e.usage?.model ?? null)
    await autoWarmIfDue($, options)
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = ordered(await read($, agents))
    const bg = [...(await read($, background))].sort((a, b) => a.seenAt - b.seenAt)
    const inner = await read($, nested)
    const now = await $.clock.now()
    if (list.length === 0 && inner.length === 0 && bg.length === 0) return <Text dimColor>No subagents, nested sessions or background tasks yet.</Text>

    const width = Math.max(20, (e.props.bodyColumns ?? 60) - 34)
    return (
      <Box flexDirection="column">
        {list.length > 0 ? <Text key="ag-head" dimColor bold>{`Subagents · ${list.length}`}</Text> : null}
        {list.map(a => (
          <Box key={a.id} flexDirection="row">
            <Text color={a.status === 'failed' ? ERROR : a.status === 'running' ? ACCENT : MUTED}>
              {a.status === 'running' ? '▸' : a.status === 'done' ? '✔' : '✗'}{' '}
            </Text>
            <Text>{clip(a.description, width)} </Text>
            <Text dimColor>
              {a.model.replace('claude-', '')} · {fmtSpan((a.endedAt ?? now) - a.startedAt)} · {Math.round(a.tokens / 1000)}k
              {a.costUsd === null ? '' : ` · ≈${usd(a.costUsd)}`}
            </Text>
          </Box>
        ))}
        {inner.length > 0 ? <Text key="ns-head" dimColor bold>{`Nested sessions · ${inner.length}`}</Text> : null}
        {inner.map(n => (
          <Box key={`ns-${n.id}`} flexDirection="row">
            <Text color={n.isWaiting ? WARN : ACCENT}>▸ </Text>
            <Text>{clip(n.title, width)} </Text>
            <Text dimColor>{panelWords(n, now)}</Text>
          </Box>
        ))}
        {bg.length > 0 ? <Text key="bg-head" dimColor bold>{`Background tasks · ${bg.length}`}</Text> : null}
        {bg.map(b => (
          <Box key={`bg-${b.id}`} flexDirection="row">
            <Text color={ACCENT}>▸ </Text>
            <Text>{clip(b.label, width)} </Text>
            <Text dimColor>{`${b.kind || 'task'} · ${fmtSpan(now - b.seenAt)}`}</Text>
          </Box>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui
    // Svg draws on desktop, mobile and VS Code; the terminal gets the text form.
    // Ask the surface, not the table: the terminal's table still lists Svg.
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    // The mobile app draws no picker, so it keeps the on and off button.
    const Select = e.surface !== 'mobile' && 'Select' in ui ? ui.Select : null
    const list = await read($, windows)
    const now = await $.clock.now()
    const facts = await read($, cache)
    const ttlMs = await read($, ttl)
    const view = viewOf(facts, now, ttlMs)
    const columns = e.props.bodyColumns ?? e.viewport?.columns ?? 100

    const crew = await read($, agents)
    const runningAgents = crew.filter(a => a.status === 'running').length
    const bgRuns = await read($, background)
    const inner = await read($, nested)
    // The Act button, always on the ribbon as a banner of what runs: running subagents first, background
    // tasks second (`Act 1·2`), nested sessions third while there are any. Dimmed at 0·0, drawn as pressed
    // while its panel is open.
    const counts = `${runningAgents}·${bgRuns.length}${inner.length > 0 ? `·${inner.length}` : ''}`
    const agentsText = `Act ${counts}`
    /** What a tight row draws on the button. */
    const tightAgents = counts
    const isPaneOpen = (await $.ui.panes().catch(() => [])).some(p => p.id === PANE)
    // The label is the text drawn: the desktop draws a Button's label, not its children, so a longer
    // spoken name would show, clipped, on the ribbon.
    const agentsButtonOf = (isTight: boolean) => (
      <Box key="agents" flexShrink={0} marginRight={1}>
        <Button
          key="agents-toggle"
          label={isTight ? tightAgents : agentsText}
          variant={isPaneOpen ? 'primary' : undefined}
          dimColor={runningAgents === 0 && bgRuns.length === 0 && inner.length === 0 && !isPaneOpen}
          onPress={() => togglePane($)}
        >
          {isTight ? tightAgents : agentsText}
        </Button>
      </Box>
    )
    // A narrow band draws the counts alone, as a tight row does.
    const agentsButton = agentsButtonOf(kindOf(columns) !== 'wide')
    /** The terminal's estimate of the button on a wide row, `[ Act 1·2 ]`, and on a stacked one, `[ 1·2 ]`. */
    const agentsCells = agentsText.length + 4
    const stackedAgentsCells = tightAgents.length + 4

    const sep = (key: string) => <Text key={key} color={MUTED}>{'  │  '}</Text>
    // Drawings where the surface has them; text in a terminal.
    const bar = (key: string, percent: number, cells: number, width: number, colour: string, alt: string) => {
      if (Svg) {
        const t = ticksSvg(percent, width, colour)
        return <Svg key={key} source={t.source} alt={alt} width={t.w} height={t.h} />
      }
      const d = dots(percent, cells)
      return [<Text key={`${key}-on`} color={colour}>{d.on}</Text>, <Text key={`${key}-off`} color={EMPTY}>{d.off}</Text>]
    }
    const steps = await read($, plan)
    // Something runs: the turn, a subagent, background work or a nested session. Only then do the bar's dots twinkle.
    const isActive = e.props.isWorking || runningAgents > 0 || bgRuns.length > 0 || inner.length > 0
    // A subagent waits for an approval, or a nested session for the person: the bar turns amber.
    const isAsking = crew.some(a => a.status === 'running' && a.isWaiting === true) || inner.some(n => n.isWaiting)
    // The session has an open list and neither a turn nor a subagent of its own at work on it: the bar turns grey.
    const isIdle = !e.props.isWorking && runningAgents === 0
    // The list shows while it is open, between turns too, and for a while after it finishes.
    const shown = steps && isShown(steps, now) ? steps : null
    const step = shown ? currentOf(shown) : undefined
    // Nothing is at work on the list while the session only waits, so the estimate would count down to nothing.
    const eta = shown && !isIdle ? etaMs(shown, now) : null
    const etaText = eta ? `~${fmtSpan(eta)} left` : ''
    // The bar's track in px: the band less its padding and the percentage's slot. The slot is fixed, and the
    // estimate and the running label sit on the row below, so the width depends on the band alone and
    // the drawing stays byte for byte the same as they tick.
    const trackPx = Math.floor((columns - 2 - PCT_SLOT_CELLS) * DRAWN_PX)
    // Where the surface draws and the band has the room, the bar; else the text row.
    const isDrawn = Svg !== null && shown !== null && trackPx >= MIN_BAR_PX && segPx(shown.steps.length, trackPx) >= MIN_SEG_PX
    const toolRuns = await read($, tools)
    // A row per subagent and nested session, on a wide desktop band; the running label then leaves the subagents' count out.
    const agentRuns = e.surface === 'desktop' && Svg && kindOf(columns) === 'wide' ? allRows(crew, inner) : []
    const labelOf = (max: number) => runningLabel(toolRuns, agentRuns.length > 0 ? [] : crew, bgRuns, now, max)
    const title = step ? step.content : shown ? `All ${shown.steps.length} step${shown.steps.length === 1 ? '' : 's'} done` : ''
    // One line: alone the label spans the band; under the bar it takes what the title and the estimate leave,
    // and at least a third of the band; in the text row at most a third, and leaves the step its 12 cells.
    // Short of 12 itself, or of 36 for the band, it moves to its own row under the step.
    const third = Math.floor(columns / 3)
    const besideTitle = columns - 2 - 2 * TITLE_GAP - title.length - (etaText ? etaText.length + TITLE_GAP : 0)
    const beside = isDrawn ? Math.max(third, besideTitle) : Math.min(third, columns - STEP_CELLS - SEP_CELLS - 12)
    const stacks = shown !== null && Math.min(third, beside) < 12
    const busy = labelOf(shown && !stacks ? beside : columns - 2)
    const busyBeside = busy !== null && !stacks
    const busyPart = busy ? <Text key="busy" color={MUTED}>{busy}</Text> : null
    let planRow = busyPart ? <Box key="plan" flexDirection="row" paddingX={1}>{busyPart}</Box> : null
    if (shown) {
      const done = doneOf(shown)
      const total = shown.steps.length
      let parts
      let titleRow = null
      if (isDrawn && Svg) {
        // Interactive only on the desktop, where the frame gives each step its hover tip and may carry Outfit.
        const isFrame = e.surface === 'desktop'
        const from = slideFrom(shown, now)
        // It counts as moving, and not as waiting, while it slides: a turn ending then would change the source, and the bar would slide again.
        const b = planBarSvg(shown, trackPx, isActive || from !== undefined, { embed: isFrame, slideFrom: from, isAsking, isWaiting: isIdle && from === undefined })
        parts = [
          <Svg key="plan-track" source={b.source} alt={b.alt} width={b.w} height={b.h} isInteractive={isFrame} />,
          <Box key="plan-pct" flexShrink={0}><Text color={MUTED}>{` ${Math.round(doneShare(shown) * 100)}%`}</Text></Box>,
        ]
        // A character counts as a whole cell, wider than it is drawn, so the row does not wrap.
        const titleCells = columns - 2 - TITLE_GAP - (busyBeside && busy ? busy.length + TITLE_GAP : 0) - (etaText ? etaText.length + TITLE_GAP : 0)
        // Its parts sit in keyed Boxes, since a Text carries no key.
        titleRow = (
          <Box key="plan-title-row" flexDirection="row" paddingX={1} columnGap={TITLE_GAP}>
            <Box key="plan-title"><Text color={TEXT} maxLines={1}>{clip(title, Math.max(12, titleCells))}</Text></Box>
            {busyBeside ? <Box key="busy" flexShrink={0}>{busyPart}</Box> : null}
            <Box flexGrow={1} />
            {etaText ? <Box key="plan-eta" flexShrink={0}><Text color={MUTED}>{etaText}</Text></Box> : null}
          </Box>
        )
      } else if (step) {
        parts = [
          <Text key="plan-mark" color={ACCENT}>▸ </Text>,
          <Text key="plan-step" color={TEXT}>{clip(step.content, Math.max(12, columns - STEP_CELLS - (busyBeside && busy ? busy.length + SEP_CELLS : 0)))} </Text>,
          bar('plan-bar', (done / total) * 100, TIGHT_CELLS, TIGHT_BAR_W, ACCENT, `${done} of ${total} steps done`),
          <Text key="plan-count" color={MUTED}> {done}/{total}</Text>,
          eta ? <Text key="plan-eta" color={MUTED}> · ~{fmtSpan(eta)} left</Text> : null,
        ]
      } else {
        // The same total as the bar's pill: a finished list always has finishedAt; one stored by v1.8.7 has no startedAt.
        const spent = (shown.finishedAt ?? shown.stepStartedAt) - (shown.startedAt ?? shown.stepStartedAt)
        parts = [<Text key="plan-done" color={USAGE_SCALE.green}>{`✓ ${title} in ${fmtSpan(spent)}`}</Text>]
      }
      planRow = (
        <Box key="plan" flexDirection="row" paddingX={1} alignItems="center">
          {parts}
          {busyBeside && !titleRow ? [sep('sep-busy'), busyPart] : null}
        </Box>
      )
      if (titleRow || (busyPart && !busyBeside)) {
        planRow = (
          <Box key="plan-stack" flexDirection="column">
            {planRow}
            {titleRow}
            {busyPart && !busyBeside ? <Box key="busy-row" flexDirection="row" paddingX={1}>{busyPart}</Box> : null}
          </Box>
        )
      }
    }

    let agentRows = null
    if (Svg && agentRuns.length > 0) {
      const r = agentRowsSvg(agentRuns, Math.floor((columns - 2) * DRAWN_PX), now)
      // In a Box beside the plan's, with a key of its own, so a new drawing here leaves the bar's frame alone.
      // The key is the Box's, since a Svg carries none.
      agentRows = (
        <Box key="agent-rows" flexDirection="row" paddingX={1}>
          <Svg source={r.source} alt={r.alt} width={r.w} height={r.h} />
        </Box>
      )
    }
    // Under the list, or over what else runs.
    const top = shown ? [planRow, agentRows] : [agentRows, planRow]

    if (list.length === 0 && !view) {
      return (
        <Box flexDirection="column">
          {top}
          <Box flexDirection="row" paddingX={1}>
            <Text color={MUTED}>waiting for the first reply</Text>
            <Box flexGrow={1} />
            {agentsButton}
          </Box>
        </Box>
      )
    }


    // When a window runs out at the faster of its pace since the reset and its recent pace, only if that comes before it resets.
    const readings = await read($, pace)
    const outOf = (w: Window): string | null => {
      const resetsAt = w.resetsAt ? Date.parse(w.resetsAt) : NaN
      const at = runOutAt(w.kind, w.percentUsed, Number.isNaN(resetsAt) ? null : resetsAt, now, readings[w.kind]?.samples ?? [])
      return at === null ? null : fmtIdle(at - now)
    }
    const forecasts = list.filter(w => outOf(w) !== null).length

    const parts = (w: Window) => {
      const used = Math.min(100, Math.max(0, Math.round(w.percentUsed * 10) / 10))
      return {
        used,
        col: usageColour(used),
        name: NAMES[w.kind] ?? w.kind.toUpperCase(),
        reset: fmtReset(w.resetsAt, now),
        out: outOf(w),
      }
    }

    // What the cache part of the row shows, needed first: its text sets part of the row's width.
    const held = await read($, warm)
    const { capMs, lastPromptAt, untilAt } = held
    // While Ember holds, each ping restarts the cache hour, so that countdown never
    // reaches zero: show how long Ember has left. Past the cap, the hour is true again.
    // Only while a ping can still come: not mid-turn, not too late, not a cache it cannot hold.
    const hold = { now, lastAt: facts?.lastAt ?? 0, lastPromptAt, capMs, isBusy: inTurn, untilAt }
    const emberMs = view && view.mode !== 'cold' && facts && canHold(facts, ttlMs) ? emberLeftMs(hold) : 0
    /** Keep-warm's time left while it holds: after a flame where the surface draws, after the word in a terminal. */
    const emberLeft = emberMs > 0 ? fmtIdle(emberMs) : null
    const ember = emberLeft === null ? null : Svg ? emberLeft : `ember ${emberLeft}`
    const flame = (key: string, isLit: boolean, isMoving: boolean, alt: string) =>
      // SMIL runs only in an interactive frame on the desktop, as for Robo.
      Svg ? <Svg key={key} source={flameSvg(isLit, isMoving)} alt={alt} width={FLAME_W} height={FLAME_H} isInteractive={isMoving} /> : null
    /** The countdown's own flame stays still: the picker's flickers, and one moving flame is enough. */
    const emberMark = Svg && emberLeft !== null ? [<Text key="ember-gap"> </Text>, flame('ember-flame', true, false, 'Keep-warm holding')] : null
    const capValue = capMs === null ? 'off' : windowLabel(held)
    const pickLabel = (value: string) => (value === 'off' ? 'Off' : value.startsWith('until ') ? `Until ${value.slice(6)}` : value)
    const minsLeft = view ? Math.max(0, view.ttlMin - view.idleMin) : 0
    const myCost = view ? nextCost(view.model, view.mode, view.tokens, view.ttlMin) : null
    const fillLabel = view && view.window > 0 ? `${tok(view.tokens)} · ${Math.round((view.tokens / view.window) * 100)}%` : null
    const windowText = (w: Window, isTight: boolean) => {
      const p = parts(w)
      return ` ${p.used}%${p.reset ? `${isTight ? ' ' : ' · '}${p.reset}` : ''}${p.out ? ` · out ~${p.out}` : ''}`
    }

    // Where the wide row would pass the band, it tightens first: a shorter usage bar, no dot before the
    // reset, 1·2 for the Act button. Past that, the cache stacks. A drawn surface sums what the row shows at its
    // measured widths, hit share left out (it shows only with room to spare). The terminal keeps its
    // estimates, never tightens, and stacks only for forecasts.
    const textW = (text: string) => text.length * DRAWN_TEXT
    const stored = await read($, fold)
    // Folding needs the card, and the card is a drawing: the terminal stays folded.
    const open = Svg !== null && view !== null && view !== undefined && (stored && stored.mode === view.mode ? stored.open : view.mode === 'cold')
    const drawnNeedsOf = (isTight: boolean) => !view
      ? 0
      : 2 +
        (list.length === 0 ? textW('waiting for the first reply') + 3 : 0) +
        list.reduce((n, w, i) => n + (i > 0 ? DRAWN_SEP : 0) + textW(`${parts(w).name} `) + (isTight ? TIGHT_BAR_W : BAR_W) / DRAWN_PX + textW(windowText(w, isTight)), 0) +
        (fillLabel ? DRAWN_SEP + textW(fillLabel) : 0) +
        // An open card shows the cache, and the row leaves it out.
        (open
          ? 0
          : DRAWN_SEP + (ROBO_SIZE + chipSvg(view.mode).w) / DRAWN_PX + textW(' ') +
            textW(view.mode === 'cold' ? ` ${view.idle}${myCost !== null ? ` · ${usd(myCost)}` : ''}` : ` ${ember ?? `${minsLeft}m`}`) +
            (view.mode !== 'cold' && emberMark ? DRAWN_FLAME : 0)) +
        (Select ? DRAWN_FLAME_PICKER + textW(pickLabel(capValue)) : DRAWN_BUTTON + textW(capMs === null ? 'Ember' : `Ember ${windowLabel(held)}`)) +
        DRAWN_BUTTON + textW(isTight ? tightAgents : agentsText) +
        DRAWN_FOLD
    const fullNeeds = drawnNeedsOf(false)
    const isTight = Svg !== null && !!view && fullNeeds > columns && drawnNeedsOf(true) <= columns
    const drawnNeeds = isTight ? drawnNeedsOf(true) : fullNeeds
    const wideNeeds =
      ROW_CELLS + WARM_CELLS + FILL_CELLS + Math.max(1, list.length) * WINDOW_CELLS + agentsCells + forecasts * PACE_CELLS
    const tooWide = Svg ? drawnNeeds > columns : forecasts > 0 && wideNeeds > columns
    const kind = kindOf(columns) === 'wide' && view && tooWide ? 'stacked' : kindOf(columns)
    const isWide = kind === 'wide'
    const cells = kind === 'tight' ? TIGHT_CELLS : CELLS

    // Wide: every window on one row. Narrow: each window is a block of three
    // lines (name and dots, percent used, reset time) so nothing wraps or clips.
    const wide = (w: Window, i: number) => {
      const p = parts(w)
      return (
        <Box key={`w-${i}`} flexDirection="row" flexShrink={0} alignItems="center">
          <Text color={MUTED} bold>{p.name} </Text>
          {bar(`bar-${i}`, p.used, cells, isTight ? TIGHT_BAR_W : BAR_W, p.col, `${p.name} ${p.used}% used`)}
          <Text color={p.col} bold>{` ${p.used}%`}</Text>
          {p.reset ? <Text color={MUTED}>{`${isTight ? ' ' : ' · '}${p.reset}`}</Text> : null}
          {p.out ? <Text color={WARN}>{` · out ~${p.out}`}</Text> : null}
        </Box>
      )
    }

    // A stacked forecast joins the share used, so the block keeps its three lines, where the row has room for the wider blocks.
    const shareCells = (w: Window) => {
      const p = parts(w)
      return `${p.used}%`.length + (p.out ? ` · out ~${p.out}`.length : 0) + 3
    }
    const rowCells = list.reduce((n, w) => n + Math.max(STACK_CELLS, shareCells(w)), 0)
    const besideCells = kind === 'tight' ? 0 : (view ? BLOCK_CELLS + WARM_CELLS + 3 : 0) + stackedAgentsCells
    const isOutBeside = rowCells + besideCells <= columns

    const stacked = (w: Window, i: number) => {
      const p = parts(w)
      return (
        <Box key={`w-${i}`} flexDirection="column" flexShrink={0} marginRight={3}>
          <Box flexDirection="row" alignItems="center">
            <Text color={MUTED} bold>{p.name} </Text>
            {bar(`bar-${i}`, p.used, cells, kind === 'tight' ? TIGHT_BAR_W : BAR_W, p.col, `${p.name} ${p.used}% used`)}
          </Box>
          <Box flexDirection="row">
            <Text color={p.col} bold>{`${p.used}%`}</Text>
            {p.out && isOutBeside ? <Text color={WARN}>{` · out ~${p.out}`}</Text> : null}
          </Box>
          {p.reset ? <Text color={MUTED}>resets {p.reset}</Text> : null}
          {p.out && !isOutBeside ? <Text color={WARN}>{`out ~${p.out}`}</Text> : null}
        </Box>
      )
    }

    const usage = list.length > 0
      ? list.flatMap((w, i) => (isWide ? [i > 0 ? sep(`sep-${i}`) : null, wide(w, i)] : [stacked(w, i)]))
      : [<Box key="wait" flexShrink={0} marginRight={3}><Text color={MUTED}>waiting for the first reply</Text></Box>]

    // Before the first reply there is no cache to show: today's band, as it was.
    if (!view) {
      return (
        <Box flexDirection="column">
          {planRow}
          <Box flexDirection="row" paddingX={1}>
            {usage}
            <Box flexGrow={1} />
            {agentsButton}
          </Box>
        </Box>
      )
    }

    const mode = view.mode
    const cold = mode === 'cold'
    const hue = HUE[mode]
    const settings = await settingsOf($, options)
    const warnMin = warnMinutesOf(settings.warn)
    const hitValue = cold ? null : (facts?.hit ?? null)
    const hitLabel = hitValue === null ? null : `${hitValue}% hit`
    const isHitLow = hitValue !== null && hitValue < HIT_LOW_AT
    const emberView: EmberView | null =
      ember && capMs !== null ? { left: fmtIdle(emberMs), spent: 1 - emberMs / capMs, coldAt: fmtClock(coldAtMs(hold)) } : null
    const offered = [...new Set([...WARM_PICKS, ...untilChoices(now, UNTIL_PICKS).map(t => `until ${fmtClock(t)}`)])]
    const picks = offered.includes(capValue) ? offered : [...offered, capValue]
    const warmButton = (
      <Box key="warm" flexDirection="row" flexShrink={0} marginRight={1} alignItems="center">
        {Select && Svg ? flame('warm-flame', capMs !== null, capMs !== null, capMs === null ? 'Ember keep-warm, off' : 'Ember keep-warm, on') /* read just before the picker, it names it */ : null}
        {Select && Svg ? <Text key="warm-flame-gap"> </Text> : null}
        {Select ? (
          <Select
            key="warm-pick"
            label={Svg ? undefined : 'Ember'}
            value={capValue}
            options={[
              ...picks.map(value => ({ value, label: pickLabel(value) })),
              { value: CUSTOM_PICK, label: 'Custom…' },
              { value: PING_PICK, label: 'Ping now' },
              { value: STATUS_PICK, label: 'Status' },
            ]}
            onSelect={value => pickWarm($, value, guard, inTurn)}
          />
        ) : (
          <Button key="warm-toggle" label={capMs === null ? 'Ember' : `Ember ${windowLabel(held)}`} onPress={() => toggleWarm($)} />
        )}
      </Box>
    )
    // The tokens always show; only what is left after them is spare.
    // Against the full row: a tightened row has none to spare, as the extras go before it tightens.
    const spare = Svg
      ? columns - fullNeeds
      : columns - ROW_CELLS - WARM_CELLS - FILL_CELLS - Math.max(1, list.length) * WINDOW_CELLS - agentsCells - (ember ? ember.length + 1 - COUNTDOWN_CELLS : 0) - forecasts * PACE_CELLS
    const hitCells = Svg ? (hitLabel ? textW(` · ${hitLabel}`) : 0) : HIT_CELLS
    const miniCells = Svg ? textW(' ') + MINI_W / DRAWN_PX : MINI_CELLS
    const costText = facts?.costUsd !== undefined ? ` · ${usd(facts.costUsd)}` : null
    const showHit = kind !== 'wide' || spare >= hitCells
    const composition = await read($, mix)
    const showMini = kind === 'wide' && spare >= hitCells + miniCells
    const mini = Svg && composition && showMini ? contextMiniSvg(composition) : null
    const costLabel = showMini && costText !== null && spare >= hitCells + miniCells + (Svg ? textW(costText) : COST_CELLS) ? costText : null
    const toggle = () =>
      update($, fold, f => ({ mode, open: !(f && f.mode === mode ? f.open : mode === 'cold') }))

    const badge = Svg
      ? [
          <Svg key="robo" source={roboSvg(mode)} alt={cold ? 'Robo, frozen' : 'Robo, bobbing'} width={ROBO_SIZE} height={ROBO_SIZE} isInteractive />,
          <Text key="gap"> </Text>,
          (() => {
            const c = chipSvg(mode)
            return <Svg key="chip" source={c.source} alt={WORD[mode]} width={c.w} height={c.h} />
          })(),
        ]
      : [<Text key="chip" backgroundColor={hue} color={INK} bold>{` ${WORD[mode]} `}</Text>]

    const summary = cold
      ? [
          <Text key="idle" color={hue} bold>{` ${view.idle}`}</Text>,
          myCost !== null ? <Text key="dot" color={MUTED}> · </Text> : null,
          myCost !== null ? <Text key="cost" color={TEXT} bold>{usd(myCost)}</Text> : null,
        ]
      : [
          emberMark,
          ember
            ? <Text key="left" color={hue} bold>{` ${ember}`}</Text>
            : <Text key="left" color={warnMin !== null && minsLeft <= warnMin ? WARN : hue} bold>{` ${minsLeft}m`}</Text>,
          hitLabel && showHit ? (
            <Text key="hit" color={isHitLow ? TEXT : MUTED} bold={isHitLow}>{` · ${hitLabel}`}</Text>
          ) : null,
        ]
    const fill = fillLabel ? <Text key="fill" color={TEXT}>{fillLabel}</Text> : null

    const button = Svg ? (
      <Box key="fold" flexShrink={0} alignItems="flex-start">
        <Button key="cache-fold" label={open ? '✕' : 'ⓘ'} plain dimColor onPress={toggle} />
      </Box>
    ) : null
    const grow = <Box key="grow" flexGrow={1} />

    let rows
    if (kind === 'wide') {
      rows = (
        <Box key="row" flexDirection="row" paddingX={1} alignItems="center">
          <Box key="usage" flexDirection="row" flexShrink={0}>{usage}</Box>
          {fill ? sep('sep-fill') : null}
          {fill ? (
            <Box key="context" flexDirection="row" flexShrink={0} alignItems="center">
              {fill}
              {mini && Svg ? <Text key="mini-gap"> </Text> : null}
              {mini && Svg ? <Svg key="mix" source={mini.source} alt={mini.alt} width={mini.w} height={mini.h} /> : null}
              {costLabel ? <Text key="cost" color={MUTED}>{costLabel}</Text> : null}
            </Box>
          ) : null}
          {open ? null : sep('sep-cache')}
          {open ? null : (
            <Box key="inline" flexDirection="row" flexShrink={0} alignItems="center">
              {badge}
              {summary}
            </Box>
          )}
          {grow}
          <Box key="controls" flexDirection="row" flexShrink={0} alignItems="center">
            {warmButton}
            {agentsButtonOf(isTight)}
            {button}
          </Box>
        </Box>
      )
    } else if (kind === 'stacked') {
      // The cache becomes a third stacked block, three lines like 7D and 5H: the badge with its minutes as on the wide row.
      rows = (
        <Box key="row" flexDirection="row" paddingX={1}>
          {usage}
          {open ? null : (
            <Box key="block" flexDirection="column" flexShrink={0} marginRight={2}>
              <Box flexDirection="row" alignItems="center">
                {badge}
                {cold ? null : emberMark}
                <Text color={hue} bold>{` ${cold ? `${view.idle} idle` : (ember ?? `${minsLeft}m`)}`}</Text>
              </Box>
              {myCost !== null ? (
                <Box flexDirection="row">
                  <Text color={TEXT} bold>{usd(myCost)}</Text>
                  <Text color={MUTED}> next</Text>
                </Box>
              ) : null}
              {hitLabel || fillLabel ? <Text color={MUTED}>{[hitLabel, fillLabel].filter(Boolean).join(' · ')}</Text> : null}
            </Box>
          )}
          {grow}
          {warmButton}
          {agentsButtonOf(true)}
          {button}
        </Box>
      )
    } else {
      // Narrow: the cache gets its own row under the usage blocks.
      rows = [
        <Box key="row" flexDirection="row" paddingX={1}>
          {usage}
        </Box>,
        <Box key="cache" flexDirection="row" paddingX={1} alignItems="center">
          {badge}
          {summary}
          {fill ? sep('sep-fill') : null}
          {fill}
          {grow}
          {warmButton}
          {agentsButtonOf(true)}
          {button}
        </Box>,
      ]
    }

    let card = null
    if (open && Svg) {
      const tally = await read($, ledger)
      const recache = nextCost(view.model, 'cold', view.tokens, view.ttlMin)
      const note = tally
        ? `Ember: ${tally.count} ping${tally.count === 1 ? '' : 's'}, ${tally.isFloor ? 'at least ' : ''}${usd(tally.costUsd)} spent` +
          (recache === null ? '' : `, against ${usd(recache)} to re-cache`) +
          `. Last ping ${fmtClock(tally.lastAt)} read ${tok(tally.lastServed)}.`
        : null
      const limitRows: LimitRow[] = list.map(w => {
        const p = parts(w)
        const resetsAt = w.resetsAt ? Date.parse(w.resetsAt) : NaN
        const at = Number.isNaN(resetsAt) ? null : resetsAt
        return { name: p.name, used: p.used, colour: p.col, resets: at === null ? '' : fmtWhen(at, now), out: p.out, evenShare: elapsedShare(w.kind, at, now) }
      })
      const c = cardSvg(view, emberView, note, await read($, hits), limitRows)
      const isContextOpen = await read($, contextOpen)
      const hasMix = composition !== null && composition.rows.length > 0
      // The header shares its line with the triangle; the table below keeps the card's full width.
      const panel = hasMix ? contextPanelSvg(composition, { part: 'header', width: CARD_PX - CONTEXT_FOLD_PX }) : null
      const table = hasMix && isContextOpen ? contextPanelSvg(composition, { part: 'table' }) : null
      const prices = isContextOpen ? pricesSvg(view) : null
      // What the folded row has no room for: the settings, and on
      // mobile, which draws no picker, the whole Ember menu. A picker where there is one, else a
      // button that steps to the next value.
      const choice = (key: string, label: string, value: string, values: readonly string[], name: (v: string) => string, onPick: (v: string) => void) =>
        Select ? (
          <Select key={key} label={label} value={value} options={values.map(v => ({ value: v, label: name(v) }))} onSelect={onPick} />
        ) : (
          <Button key={key} label={`${label} ${name(value)} ▸`} onPress={() => onPick(values[(values.indexOf(value) + 1) % values.length] ?? values[0]!)} />
        )
      const warnSet = String(settings.warn)
      const autoSet = String(settings.auto)
      const warnValue = WARN_PICKS.includes(warnSet) ? warnSet : String(DEFAULT_WARN_MIN)
      const autoValue = WARM_PICKS.includes(autoSet) ? autoSet : 'off'
      const shown = await read($, version)
      // The spec's surfaces, said here although AbovePrompt is not raised on VS Code and the terminal draws no card: Tier 2 on desktop and mobile.
      const cr = e.surface === 'desktop' || e.surface === 'mobile' ? await read($, crView) : null
      const crLine = cr ? statusLine(cr) : ''
      const crBadge = cr ? badgeText(cr) : null
      // Mobile's line and badge (the desktop group draws its own below), in keyed Boxes, since a Text carries no key.
      // The badge is no link: a remote surface draws any href but https: as plain text.
      const crStatus = crLine !== '' ? <Box key="cr-status"><Text color={MUTED}>{crLine}</Text></Box> : null
      const crDue = crBadge === null ? null : <Box key="cr-due"><Text>{crBadge}</Text></Box>
      // Tier 1 is desktop only: mobile may draw an Input as an empty Box, and a hook cannot tell.
      const Input = cr && e.surface === 'desktop' && Select && 'Input' in ui ? ui.Input : null
      const formRead = Input ? await read($, crForm) : null
      // No Park form while parked: Unpark stands in its place.
      const hasTask = await read($, crHasTask)
      const openForm = (formRead === 'park' && cr?.parked) || (formRead === 'task' && !hasTask) ? null : formRead
      // Where there is a picker, the group is a row of its own under the card row, the card's width: the side
      // column is too narrow for three buttons. Label and buttons left, status and due count right; each part
      // wraps on a narrow band instead of clipping. The label is set like the card's section headers, so the
      // count drops the "CR" that mobile's badge needs.
      const crInfo = cr && (crLine !== '' || cr.due > 0) ? (
        <Box key="cr-info" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2}>
          {crLine !== '' ? <Box key="cr-status"><Text color={MUTED} size="footnote">{crLine}</Text></Box> : null}
          {cr.due > 0 ? <Box key="cr-due"><Text color={WARN}>{`${cr.due} due`}</Text></Box> : null}
        </Box>
      ) : null
      const crGroup = cr && Select ? (
        <Box key="cr-group" flexDirection="row" flexWrap="wrap" alignItems="center" justifyContent="space-between" columnGap={2} marginTop={1}>
          <Box key="cr-actions" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
            <Text color={MUTED} size="caption" weight="semibold">CONTROL ROOM</Text>
            {/* The open form is marked on its button, in place of a heading that would take a row of the band's height. */}
            {Input
              ? [
                  cr.parked
                    ? <Button key="cr-unpark" label="Unpark" onPress={() => void unparkCr($, crState)} />
                    : <Button key="cr-park" label="Park" {...(openForm === 'park' ? { variant: 'primary' as const } : {})} onPress={() => void update($, crForm, () => 'park')} />,
                  <Button key="cr-note" label="Note" {...(openForm === 'note' ? { variant: 'primary' as const } : {})} onPress={() => void update($, crForm, () => 'note')} />,
                  <Button key="cr-handoff" label="Handoff" {...(openForm === 'handoff' ? { variant: 'primary' as const } : {})} onPress={() => void openHandoff($)} />,
                  ...(hasTask ? [<Button key="cr-task" label="Task" {...(openForm === 'task' ? { variant: 'primary' as const } : {})} onPress={() => void update($, crForm, () => 'task')} />] : []),
                ]
              : null}
          </Box>
          {crInfo}
        </Box>
      ) : null
      let crFormRow = null
      if (Input && Select && openForm !== null) {
        const fields = await read($, crFields)
        // The band's height is limited and the desktop draws each Input at a fixed width (about a quarter of the
        // band), so the form is two rows of two groups: the first two fields, then When with the Mode picker (Park)
        // and Save and Cancel. Each label has one width, so the second groups of both rows start at the same x.
        // The label is a Text, not the field's own `label`, which draws at the label's own width.
        // Enter saves like Save; a submit reaches only onSubmit, so it keeps the field's text first.
        const field = (name: CrTextField, label: string, placeholder?: string) => (
          <Box key={`cr-r-${name}`} flexDirection="row" alignItems="center" columnGap={1}>
            <Box key={`cr-l-${name}`} width={CR_LABEL_W} flexShrink={0}><Text color={MUTED}>{label}</Text></Box>
            <Box key={`cr-c-${name}`} flexDirection="column" alignItems="stretch" flexGrow={1}>
              <Input
                key={`cr-f-${name}`}
                value={fields[name]}
                {...(placeholder ? { placeholder } : {})}
                onInput={v => void setCrField($, name, v)}
                onSubmit={v => void setCrField($, name, v).then(() => saveCr($, crState))}
              />
            </Box>
          </Box>
        )
        const whenHint = openForm === 'handoff' ? undefined : openForm === 'task' ? 'empty: no due date' : 'empty: review reminder'
        // Each row wraps, so on a narrow band its second group drops under the first instead of clipping.
        const formRow = (n: 1 | 2, groups: JSX.Element[]) => (
          <Box key={`cr-row-${n}`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={3}>{groups}</Box>
        )
        crFormRow = (
          // The smallest step between the rows, so the fields do not touch without the form growing much.
          <Box key="cr-form" flexDirection="column" rowGap="xs" marginTop={1}>
            {formRow(1, openForm === 'park'
              ? [field('who', 'Waiting on'), field('what', 'Expecting')]
              : openForm === 'note'
                ? [field('text', 'Text'), field('close', 'Close when')]
                : openForm === 'task'
                  ? [field('text', 'Text')]
                  : [field('text', 'Text'), field('folder', 'Folder')])}
            {formRow(2, [
              field('when', 'When', whenHint),
              <Box key="cr-side" flexDirection="row" alignItems="center" columnGap={2}>
                {openForm === 'park' ? (
                  <Select
                    key="cr-f-mode"
                    label="Mode"
                    value={fields.mode}
                    options={CR_MODES}
                    onSelect={v => void update($, crFields, f => ({ ...f, mode: CR_MODES.find(m => m.value === v)?.value ?? 'remind' }))}
                  />
                ) : null}
                <Box key="cr-f-actions" flexDirection="row" alignItems="center" columnGap={1}>
                  <Button key="cr-save" label="Save" onPress={() => void saveCr($, crState)} />
                  <Button key="cr-cancel" label="Cancel" onPress={() => void closeCrForm($)} />
                </Box>
              </Box>,
            ])}
          </Box>
        )
      }
      card = (
        <Box key="card" flexDirection="column" paddingX={1}>
          <Box key="context-row" flexDirection="row" alignItems="center">
            <Box key="context-fold-box" flexShrink={0}>
              <Button key="context-fold" label={isContextOpen ? '▾' : '▸'} plain dimColor onPress={() => update($, contextOpen, o => !o)} />
            </Box>
            {/* Before the first count of the context, the triangle still opens the models' prices. */}
            {panel ? <Svg key="context" source={panel.source} alt={panel.alt} /> : <Text key="context-wait" color={MUTED}>Context and prices</Text>}
          </Box>
          {table ? <Svg key="context-table" source={table.source} alt={table.alt} /> : null}
          {prices ? <Svg key="prices" source={prices.source} alt={prices.alt} /> : null}
          {/* Where there is a picker (desktop, VS Code) the settings stack in a column beside the card, which
              leaves room below them for more controls; mobile, narrower and without pickers, keeps its row under it. */}
          <Box key="card-row" flexDirection="row" alignItems="flex-start">
            <Svg key="cache-card" source={c.source} alt={c.alt} />
            {Select ? (
              <Box key="expanded" flexDirection="column" flexShrink={0} marginLeft={1}>
                {choice('set-warn', 'Warn', warnValue, WARN_PICKS, v => (v === 'off' ? 'off' : `${v}m`), v => void setOption($, 'warnMinutes', v))}
                {choice('set-auto', 'Auto', autoValue, WARM_PICKS, v => v, v => void setOption($, 'autoKeepWarm', v))}
                {shown ? <Text key="version" color={MUTED}>{`v${shown}`}</Text> : null}
              </Box>
            ) : null}
          </Box>
          {crGroup}
          {/* An open form takes a row of its own under the group, the card's width. */}
          {crFormRow}
          {Select ? null : (
            <Box key="expanded" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2}>
              <Button key="m-ember" label={`Ember ${capValue} ▸`} onPress={() => pickWarm($, nextEmber(capMs), guard, inTurn)} />
              <Button key="m-ping" label="Ping now" onPress={() => pickWarm($, PING_PICK, guard, inTurn)} />
              <Button key="m-status" label="Status" onPress={() => pickWarm($, STATUS_PICK, guard, inTurn)} />
              {choice('set-warn', 'Warn', warnValue, WARN_PICKS, v => (v === 'off' ? 'off' : `${v}m`), v => void setOption($, 'warnMinutes', v))}
              {choice('set-auto', 'Auto', autoValue, WARM_PICKS, v => v, v => void setOption($, 'autoKeepWarm', v))}
              {shown ? <Text key="version" color={MUTED}>{`v${shown}`}</Text> : null}
              {crStatus}
              {crDue}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {top}
        {rows}
        {card}
      </Box>
    )
  })
}
