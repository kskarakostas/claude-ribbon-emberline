// The Control Room side of the ribbon: the When parser, the payloads the ledger takes, what its answers
// become, and the status text. Pure: no process, file or state, so the drawing and the saves stay in register.tsx.

import type { CrFields, CrForm, CrParked, CrRelay, CrView } from '../types'

/** Where the Control Room ledger lives under the home folder. */
export const CR_LEDGER_REL = '/.claude/skills/cr-park/scripts/ledger.py'
/** Where Control Room's Google Tasks script lives under the home folder. */
export const CR_GTASK_REL = '/.claude/skills/cr-task/scripts/gtask.py'
/**
 * How long one task add may run before it is killed: room for the script's own timeouts (20 s per request:
 * a token refresh, the list lookup, the insert), so it usually reports its own failures. A kill still reads
 * as unconfirmed.
 */
export const GTASK_TIMEOUT_MS = 90_000
/** How often the view is read again, as the Control Room pane does. */
export const CR_REFRESH_MS = 300_000
export const EMPTY_FIELDS: CrFields = { who: '', what: '', when: '', mode: 'remind', text: '', close: '', folder: '' }
/** The fields each form sends. The forms share one set, so text typed in one shows in another that has the field. */
export const FORM_FIELDS: Record<CrForm, readonly (keyof CrFields)[]> = {
  park: ['who', 'what', 'when', 'mode'],
  note: ['text', 'close', 'when'],
  handoff: ['text', 'folder', 'when'],
  task: ['text', 'when'],
}

/** A field as sent: text compared trimmed, as every payload trims it. */
const sameValue = (a: string, b: string): boolean => a.trim() === b.trim()

/**
 * The fields after a save of `form`: each field that form sends goes back to empty while it still holds what
 * was sent, so the same text cannot be saved twice; a field changed since, and every other form's, stays.
 * Mode too, whatever the form: it counts only for Park, and a Fresh left there must not outlast a save.
 */
export const clearSent = (now: CrFields, sent: CrFields, form: CrForm): CrFields => {
  const next = { ...now }
  const keys: readonly (keyof CrFields)[] = FORM_FIELDS[form].includes('mode') ? FORM_FIELDS[form] : [...FORM_FIELDS[form], 'mode']
  for (const k of keys) if (sameValue(now[k], sent[k])) (next as Record<keyof CrFields, string>)[k] = EMPTY_FIELDS[k]
  return next
}

/** The fields after a rejected queued save of `form`: each of its fields that is empty gets back what was sent. */
export const restoreSent = (now: CrFields, sent: CrFields, form: CrForm): CrFields => {
  const next = { ...now }
  for (const k of FORM_FIELDS[form]) if (now[k] === EMPTY_FIELDS[k]) (next as Record<keyof CrFields, string>)[k] = sent[k]
  return next
}

/** The ledger refuses a title over this many characters. */
const TITLE_MAX = 60
/** A park or note with no time of its own wakes here: 09:00, as the skills do for a bare weekday. */
const DEFAULT_HOUR = 9
const FIRE_MESSAGE = 'The wake time you set when parking has come.'
const DUE_FORMS = 'When must be today, tomorrow, a weekday (Tue) or YYYY-MM-DD; a time after it is dropped'
const UNCONFIRMED_TAIL = 'the task may have been added: check Inbox before adding it again'
const WHEN_FORMS =
  'When must be HH:MM, tomorrow HH:MM, a weekday with HH:MM (Tue 09:00) or YYYY-MM-DD HH:MM; a weekday or tomorrow alone means 09:00'
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CLOCK = /^(\d{1,2}):(\d{2})$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const REPLY_WORDS = new Map([
  ['accept', 'accepted'],
  ['decline', 'declined'],
  ['landed', 'landed (claimed)'],
])

const pad = (n: number): string => String(n).padStart(2, '0')

/** ISO 8601 with the local offset at that moment, which the ledger needs: `2026-11-24T09:00:00+02:00`. */
const isoLocal = (d: Date): string => {
  const offset = -d.getTimezoneOffset()
  const abs = Math.abs(offset)
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
  return `${stamp}${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

const dayIndex = (word: string): number => DAYS.findIndex(d => d === word || d.slice(0, 3) === word)

/**
 * Reads the When field as a local time, written with its offset. Empty means no time, so the ledger sets
 * its review reminder. `HH:MM` is today when still ahead, else tomorrow; a weekday is its next occurrence,
 * and the weekday it is today means next week; a weekday or `tomorrow` alone is 09:00. A date in the past
 * passes through: the ledger refuses it and says so.
 */
export const parseWhen = (text: string, nowMs: number): { wakeAt: string | null } | { error: string } => {
  const tokens = text.toLowerCase().split(/\s+/).filter(t => t !== '')
  if (tokens.length === 0) return { wakeAt: null }
  const error = { error: WHEN_FORMS }
  const clock = CLOCK.exec(tokens[tokens.length - 1]!)
  const lead = clock ? tokens.slice(0, -1) : tokens
  if (lead.length > 1) return error
  const hour = clock ? Number(clock[1]) : DEFAULT_HOUR
  const minute = clock ? Number(clock[2]) : 0
  if (hour > 23 || minute > 59) return error
  const now = new Date(nowMs)
  const on = (days: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, minute)
  const head = lead[0]
  let target: Date
  if (head === undefined) {
    target = on(0)
    if (target.getTime() <= nowMs) target = on(1)
  } else if (head === 'tomorrow') {
    target = on(1)
  } else if (dayIndex(head) >= 0) {
    target = on((dayIndex(head) - now.getDay() + 7) % 7 || 7)
  } else {
    const date = DATE.exec(head)
    if (date === null || clock === null) return error
    const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])]
    target = new Date(year, month - 1, day, hour, minute)
    // A date that does not exist (30 Feb) rolls over into the next month: refuse it instead.
    if (target.getFullYear() !== year || target.getMonth() !== month - 1 || target.getDate() !== day) return error
  }
  return { wakeAt: isoLocal(target) }
}

/** A local calendar day as `YYYY-MM-DD`. */
const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * Reads the When field of a task as a local day, since Google Tasks keeps a date and no time. Empty means
 * no due date. `today`, `tomorrow`, a weekday (its next occurrence; the weekday it is today means next
 * week) or `YYYY-MM-DD`, each with an optional `HH:MM` after it that is checked and dropped. A day before
 * today is refused.
 */
export const parseDue = (text: string, nowMs: number): { due: string | null } | { error: string } => {
  const tokens = text.toLowerCase().split(/\s+/).filter(t => t !== '')
  if (tokens.length === 0) return { due: null }
  const error = { error: DUE_FORMS }
  const clock = tokens.length === 2 ? CLOCK.exec(tokens[1]!) : null
  if (tokens.length > 2 || (tokens.length === 2 && (clock === null || Number(clock[1]) > 23 || Number(clock[2]) > 59))) return error
  const head = tokens[0]!
  const now = new Date(nowMs)
  const on = (days: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
  if (head === 'today') return { due: ymd(on(0)) }
  if (head === 'tomorrow') return { due: ymd(on(1)) }
  if (dayIndex(head) >= 0) return { due: ymd(on((dayIndex(head) - now.getDay() + 7) % 7 || 7)) }
  const date = DATE.exec(head)
  if (date === null) return error
  const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])]
  const target = new Date(year, month - 1, day)
  // A date that does not exist (30 Feb) rolls over into the next month: refuse it instead.
  if (target.getFullYear() !== year || target.getMonth() !== month - 1 || target.getDate() !== day) return error
  if (target.getTime() < on(0).getTime()) return { error: `When ${head} is in the past` }
  return { due: head }
}

/** A stored time as the person reads it, local: `Tue 24 Nov 09:00`. Text that is not a time comes back as it was. */
export const fmtWake = (iso: string): string => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * The first non-blank line of a note, within the ledger's title limit: a longer line is cut at the last
 * word boundary that leaves room for `...`, or hard when it is one long word. Counted in characters, as
 * the ledger counts, and never cut inside one.
 */
export const noteTitle = (text: string): string => {
  const line = text.split('\n').map(l => l.trim()).find(l => l !== '') ?? ''
  const chars = Array.from(line)
  if (chars.length <= TITLE_MAX) return line
  const room = TITLE_MAX - 3
  const head = chars.slice(0, room).join('')
  const whole = /\s/.test(chars[room]!) ? head : head.replace(/\s+\S*$/, '')
  return `${whole.trimEnd()}...`
}

/** The label of the first required field of the form that is blank, or null when the form can be saved. */
export const missingField = (form: CrForm, f: CrFields): string | null => {
  const required: [string, string][] =
    form === 'park' ? [['Waiting on', f.who], ['Expecting', f.what]]
    : form === 'note' ? [['Text', f.text], ['Close when', f.close]]
    : [['Text', f.text]]
  return required.find(([, value]) => value.trim() === '')?.[0] ?? null
}

/**
 * What `ledger.py park --json` takes for a remind or fire park. The note is the fields as they would be
 * typed, the brief is fixed (the pane's Fire now sends it on a remind park too), and a fire park adds the
 * mode and its message. Without a wake time the ledger sets its review reminder. Never for mode `fresh`:
 * that park goes through `freshParkArgs`, and this would read it as remind.
 */
export const parkPayload = (f: CrFields, wakeAt: string | null): Record<string, string> => {
  const who = f.who.trim()
  const what = f.what.trim()
  const when = f.when.trim()
  return {
    note: `waiting on ${who} for ${what}${when !== '' ? `, ${when}` : ''}`,
    waiting_on: who,
    expecting: what,
    resume_brief: `Waiting on ${who} for ${what}. Check whether it has arrived, then continue.`,
    ...(wakeAt ? { wake_at: wakeAt } : {}),
    ...(f.mode === 'fire' ? { wake_mode: 'fire', fire_message: FIRE_MESSAGE } : {}),
  }
}

/** What `ledger.py add --json` takes for a note: the text as typed, a title from its first line. */
export const notePayload = (f: CrFields, wakeAt: string | null): Record<string, string> => {
  const text = f.text.trim()
  return {
    kind: 'note',
    note: text,
    title: noteTitle(text),
    close_when: f.close.trim(),
    ...(wakeAt ? { wake_at: wakeAt } : {}),
  }
}

/** What `gtask.py add --json` takes: the text as the title, the due day only when set. */
export const taskPayload = (f: CrFields, due: string | null): { title: string; due?: string } => ({
  title: f.text.trim(),
  ...(due !== null ? { due } : {}),
})

/** The arguments of `/cr-handoff`: the text, the time as typed, and the folder only when it is not the session's own. */
export const handoffArgs = (f: CrFields, sessionFolder: string): string => {
  const when = f.when.trim()
  const folder = f.folder.trim()
  return [f.text.trim(), when, folder !== '' && folder !== sessionFolder ? `open in ${folder}` : ''].filter(p => p !== '').join(', ')
}

/** The arguments of `/cr-park` for a fresh park. */
export const freshParkArgs = (f: CrFields): string => {
  const when = f.when.trim()
  return `fresh waiting on ${f.who.trim()} for ${f.what.trim()}${when !== '' ? `, restart ${when}` : ''}`
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string'
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

const asObject = (text: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(text)
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

const firstLine = (text: string): string => text.split('\n').map(l => l.trim()).find(l => l !== '') ?? ''

/**
 * What a ledger call came to: the stored item, or the reason it was not saved. A `{"error": ...}` answer
 * gives its text; any other failure, or an answer that is not a JSON object, gives the first line of
 * stderr (a usage error comes there), else a plain statement.
 */
export const ledgerOutcome = (r: { exitCode: number; stdout: string; stderr: string }): { item: Record<string, unknown> } | { error: string } => {
  const out = asObject(r.stdout)
  if (out !== null && isText(out.error) && out.error !== '') return { error: out.error }
  if (r.exitCode === 0 && out !== null) return { item: out }
  return { error: firstLine(r.stderr) || (r.exitCode === 0 ? 'the ledger did not answer with JSON' : `the ledger exited with code ${r.exitCode}`) }
}

/** The list an add without a `list` goes to, as the script reports it. */
const TASK_LIST = 'Inbox'
/** A stored task as the script reports it: the title, the list it went to, and the due day or null. */
export type TaskItem = { title: string; list: string; due: string | null }

const lastLine = (text: string): string => text.split('\n').map(l => l.trim()).filter(l => l !== '').at(-1) ?? ''

/** An unconfirmed add in words: the reason, then what to do before adding it again. */
export const taskUnconfirmed = (why: string): string => `${why}; ${UNCONFIRMED_TAIL}`

/**
 * What a task add came to. Stored: exit 0 with a JSON object. Refused, so nothing was added: a JSON error,
 * or a malformed command line (exit 2, before any request). Unconfirmed, so the task may exist: an error in
 * which the script says so, and anything else (a crash or an answer that is not JSON), since the insert
 * may have gone through before it.
 */
export const taskOutcome = (r: { exitCode: number; stdout: string; stderr: string }): { task: TaskItem } | { error: string } | { unconfirmed: string } => {
  const out = asObject(r.stdout)
  if (out !== null && isText(out.error) && out.error !== '') return out.error.includes('may have been added') ? { unconfirmed: out.error } : { error: out.error }
  if (r.exitCode === 0 && out !== null) return { task: { title: isText(out.title) ? out.title : '', list: isText(out.list) && out.list !== '' ? out.list : TASK_LIST, due: isText(out.due) ? out.due : null } }
  const why = lastLine(r.stderr) || (r.exitCode === 0 ? 'gtask.py did not answer with JSON' : `gtask.py exited with code ${r.exitCode}`)
  return r.exitCode === 2 ? { error: why } : { unconfirmed: taskUnconfirmed(why) }
}

/** A stored task as a toast: `Task added to Inbox: call Maria, due Tue 24 Nov`, or `..., no due date`. */
export const taskText = (task: TaskItem): string => {
  const d = task.due === null ? null : DATE.exec(task.due)
  const day = d ? new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])) : null
  const when = day ? `due ${DAY_NAMES[day.getDay()]} ${day.getDate()} ${MONTH_NAMES[day.getMonth()]}` : 'no due date'
  return `Task added to ${task.list}: ${noteTitle(task.title)}, ${when}`
}

/**
 * The ledger's `ribbon` answer as a view, or null when it is not JSON or lacks a key the drawing reads, so
 * the group hides rather than draws a guess. Keys the drawing does not read are dropped.
 */
export const toCrView = (stdout: string): CrView | null => {
  const root = asObject(stdout)
  if (root === null) return null
  const { parked, mine, due } = root
  if (!isObject(mine) || !Array.isArray(mine.relay)) return null
  if (!isCount(mine.note) || !isCount(mine.handoff) || !isCount(due)) return null
  let park: CrParked | null = null
  if (parked !== null) {
    if (!isObject(parked) || !isText(parked.park_id) || !isText(parked.waiting_on) || !isText(parked.expecting) || !isText(parked.status)) return null
    // shortcut: a park older than wake modes lacks them, so they read as a remind park on a date; upgrade if the ledger ever reports them as errors.
    park = {
      park_id: parked.park_id,
      waiting_on: parked.waiting_on,
      expecting: parked.expecting,
      wake_at: isText(parked.wake_at) ? parked.wake_at : '',
      wake_kind: parked.wake_kind === 'review' ? 'review' : 'date',
      wake_mode: parked.wake_mode === 'fire' ? 'fire' : 'remind',
      status: parked.status,
    }
  }
  const relay: CrRelay[] = []
  for (const r of mine.relay as unknown[]) {
    if (!isObject(r) || !isText(r.park_id)) return null
    // shortcut: a reply the ledger may add later is kept as text and shown as it is (relayWord), not refused.
    relay.push({ park_id: r.park_id, title: isText(r.title) ? r.title : '', reply: isText(r.reply) ? (r.reply as CrRelay['reply']) : null })
  }
  return { parked: park, mine: { note: mine.note, handoff: mine.handoff, relay }, due }
}

/** A relay's state in the pane's words: no reply is `sent`; a reply the pane does not know shows as it is. */
export const relayWord = (reply: CrRelay['reply']): string => (reply === null ? 'sent' : REPLY_WORDS.get(reply) ?? reply)

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * This session's Control Room state in one line: the park (waiting on whom, how and when it wakes, and
 * `fired` or `due` once it is), then its open notes and handoffs, then each relay with its state. Empty
 * when nothing is open.
 */
export const statusLine = (v: CrView): string => {
  const parts: string[] = []
  const p = v.parked
  if (p !== null) {
    const wakes = p.wake_kind === 'review' ? 'review' : p.wake_mode
    const state = p.status === 'fired' ? ', fired' : p.status === 'due' || p.status === 'review_due' ? ', due' : ''
    parts.push(`Parked: waiting on ${p.waiting_on}, ${wakes}${p.wake_at !== '' ? ` ${fmtWake(p.wake_at)}` : ''}${state}`)
  }
  if (v.mine.note > 0) parts.push(plural(v.mine.note, 'note'))
  if (v.mine.handoff > 0) parts.push(plural(v.mine.handoff, 'handoff'))
  for (const r of v.mine.relay) parts.push(`relay ${relayWord(r.reply)}`)
  return parts.join(' | ')
}

/** The due badge, or null when nothing is due. */
export const badgeText = (v: CrView): string | null => (v.due > 0 ? `CR ${v.due} due` : null)
