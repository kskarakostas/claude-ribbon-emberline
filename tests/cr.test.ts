import { expect, test } from 'claude-code/testing'

import {
  badgeText,
  CR_GTASK_REL,
  CR_LEDGER_REL,
  clearSent,
  CR_REFRESH_MS,
  EMPTY_FIELDS,
  FORM_FIELDS,
  fmtWake,
  freshParkArgs,
  GTASK_TIMEOUT_MS,
  handoffArgs,
  ledgerOutcome,
  missingField,
  noteTitle,
  notePayload,
  parkPayload,
  parseDue,
  parseWhen,
  relayWord,
  restoreSent,
  statusLine,
  taskOutcome,
  taskPayload,
  taskText,
  taskUnconfirmed,
  toCrView,
} from '../hooks/cr'
import type { CrFields, CrView } from '../types'

// Sunday 22 Nov 2026, 10:00 local. Every expected time is built with the local constructor, so the tests hold in any time zone.
const NOW = new Date(2026, 10, 22, 10, 0).getTime()
const pad = (n: number) => String(n).padStart(2, '0')
/** The ISO form with the local offset at that moment, e.g. 2026-11-24T09:00:00+02:00. */
const iso = (d: Date) => {
  const offset = -d.getTimezoneOffset()
  const abs = Math.abs(offset)
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
  return `${stamp}${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}
const at = (day: number, h: number, m: number, month = 10) => new Date(2026, month, day, h, m)
/** The wake time parseWhen answers, or the error it raised. */
const wake = (text: string, now = NOW) => {
  const r = parseWhen(text, now)
  if (!('wakeAt' in r) || r.wakeAt === null) throw new Error(`no wake time for ${JSON.stringify(text)}: ${JSON.stringify(r)}`)
  return r.wakeAt
}
/** What the parse must be: the ISO text, and the same instant. */
const expectAt = (text: string, expected: Date, now = NOW) => {
  const got = wake(text, now)
  expect(got).toBe(iso(expected))
  expect(Date.parse(got)).toBe(expected.getTime())
}
const FIELDS: CrFields = { ...EMPTY_FIELDS }
const BAD_PUNCTUATION = /[\u2013\u2014\u00b7\u0387]/

test('cr: the constants and the empty form', async () => {
  expect(CR_LEDGER_REL).toBe('/.claude/skills/cr-park/scripts/ledger.py')
  expect(CR_REFRESH_MS).toBe(300_000)
  expect(EMPTY_FIELDS).toEqual({ who: '', what: '', when: '', mode: 'remind', text: '', close: '', folder: '' })
})

test('parseWhen: empty is the review default', async () => {
  expect(parseWhen('  ', NOW)).toEqual({ wakeAt: null })
  expect(parseWhen('', NOW)).toEqual({ wakeAt: null })
})

test('parseWhen: HH:MM ahead is today, behind or equal is tomorrow', async () => {
  expectAt('18:30', at(22, 18, 30))
  expectAt('10:01', at(22, 10, 1))
  expectAt('10:00', at(23, 10, 0))
  expectAt('09:59', at(23, 9, 59))
  expectAt('00:00', at(23, 0, 0))
  expectAt('23:59', at(22, 23, 59))
})

test('parseWhen: HH:MM a few seconds into the minute is tomorrow, never the past', async () => {
  expectAt('10:00', at(23, 10, 0), NOW + 30_000)
  expectAt('10:01', at(22, 10, 1), NOW + 30_000)
})

test('parseWhen: weekday is its next occurrence, today means next week', async () => {
  expectAt('Tue 09:00', at(24, 9, 0))
  expectAt('Mon 09:00', at(23, 9, 0))
  expectAt('Sat 18:15', at(28, 18, 15))
  expectAt('Sun 09:00', at(29, 9, 0))
  expectAt('Sun 23:00', at(29, 23, 0)) // later today is still next week: the skills' rule
})

test('parseWhen: tomorrow', async () => {
  expectAt('tomorrow 08:30', at(23, 8, 30))
})

test('parseWhen: loose forms', async () => {
  const tue = at(24, 9, 0)
  expectAt('tue 9:00', tue)
  expectAt(' Tue  09:00 ', tue)
  expectAt('tuesday 09:00', tue)
  expectAt('TUESDAY 9:00', tue)
  expectAt('Tue\t09:00', tue)
  expectAt('TOMORROW 9:00', at(23, 9, 0))
  expectAt(' tomorrow   9:00', at(23, 9, 0))
  expectAt('9:00', at(23, 9, 0))
})

test('parseWhen: every weekday in short and full form', async () => {
  const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  names.forEach((name, i) => {
    // From Sunday 22 Nov: Mon is the 23rd, ... Sat the 28th, and Sun itself the 29th.
    const day = i === 0 ? 29 : 22 + i
    expectAt(`${name} 07:05`, at(day, 7, 5))
    expectAt(`${name.slice(0, 3)} 07:05`, at(day, 7, 5))
  })
})

test('parseWhen: bare weekday or tomorrow means 09:00', async () => {
  expectAt('tue', at(24, 9, 0))
  expectAt('Tuesday', at(24, 9, 0))
  expectAt('tomorrow', at(23, 9, 0))
  expectAt(' Sun ', at(29, 9, 0))
})

test('parseWhen: weekday counts across a month end and a year end', async () => {
  const lateDec = new Date(2026, 11, 30, 10, 0).getTime() // a Wednesday
  expectAt('Fri 09:00', new Date(2027, 0, 1, 9, 0), lateDec)
  expectAt('Wed 09:00', new Date(2027, 0, 6, 9, 0), lateDec)
  expectAt('tomorrow 09:00', new Date(2026, 11, 31, 9, 0), lateDec)
})

test('parseWhen: YYYY-MM-DD HH:MM', async () => {
  expectAt('2026-12-03 14:30', at(3, 14, 30, 11))
  expectAt('2026-12-03 9:05', at(3, 9, 5, 11))
  expectAt('2026-11-24  09:00', at(24, 9, 0))
  // A past date passes through; the ledger refuses it and its error is shown (spec section 4).
  expectAt('2026-11-01 09:00', at(1, 9, 0))
})

test('parseWhen: garbage is an error listing the forms', async () => {
  for (const text of ['soon', '25:00', 'Tue 9', '09:60', '9', 'Tue 9:5', 'tomorrow 9', '2026-02-30 09:00', '2026-13-01 09:00', 'next tue 9:00', 'tues 9:00', 'Tue 25:00', '2026-12-03']) {
    const r = parseWhen(text, NOW)
    expect(r).toEqual({ error: expect.stringContaining('HH:MM') })
    expect('wakeAt' in r).toBe(false)
  }
})

test('parseWhen: output carries an offset', async () => {
  for (const text of ['18:30', 'tue 9:00', 'tomorrow', '2026-12-03 14:30']) {
    expect(wake(text)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00[+-]\d\d:\d\d$/)
  }
})

test('parseWhen: the offset is the one at the target time, not at now, across a daylight saving change', async () => {
  // Each "now" is the Saturday before the clocks move, so the Tuesday after is an hour off now's offset:
  // EU in spring and autumn (Athens, 29 Mar and 25 Oct 2026), US in spring and autumn (8 Mar and 1 Nov 2026).
  // Where this zone does not change on that day the case reads the same either way.
  for (const [nowAt, targetAt] of [
    [new Date(2026, 2, 28, 10, 0), new Date(2026, 2, 31, 9, 0)],
    [new Date(2026, 9, 24, 10, 0), new Date(2026, 9, 27, 9, 0)],
    [new Date(2026, 2, 7, 10, 0), new Date(2026, 2, 10, 9, 0)],
    [new Date(2026, 9, 31, 10, 0), new Date(2026, 10, 3, 9, 0)],
  ] as const) {
    expect(nowAt.getDay()).toBe(6)
    expect(targetAt.getDay()).toBe(2)
    expectAt('Tue 09:00', targetAt, nowAt.getTime())
  }
})

test('parseWhen: a local time that does not exist is shifted forward, and written as the instant it is', async () => {
  // Athens skips 03:00 to 04:00 on Sun 29 Mar 2026 and New York skips 02:00 to 03:00 on Sun 8 Mar: the clock time asked for
  // is not there, the Date constructor reads it as the hour after, and the text must carry that instant with its new offset.
  const now = new Date(2026, 2, 7, 10, 0).getTime()
  const athens = new Date(2026, 2, 29, 3, 30)
  const newYork = new Date(2026, 2, 8, 2, 30)
  expectAt('2026-03-29 03:30', athens, now)
  expectAt('2026-03-08 02:30', newYork, now)
  if (athens.getHours() !== 3) expect(wake('2026-03-29 03:30', now)).toBe(iso(new Date(2026, 2, 29, 4, 30)))
  if (newYork.getHours() !== 2) expect(wake('2026-03-08 02:30', now)).toBe(iso(new Date(2026, 2, 8, 3, 30)))
})

test('noteTitle: up to 60 characters stays as it is', async () => {
  const fifty9 = 'a'.repeat(29) + ' ' + 'b'.repeat(29)
  const sixty = 'a'.repeat(29) + ' ' + 'b'.repeat(30)
  expect(fifty9).toHaveLength(59)
  expect(sixty).toHaveLength(60)
  expect(noteTitle(fifty9)).toBe(fifty9)
  expect(noteTitle(sixty)).toBe(sixty)
  expect(noteTitle('check the Q3 numbers')).toBe('check the Q3 numbers')
})

test('noteTitle: 61 characters is cut at a word boundary and ends with three dots, within 60', async () => {
  const words = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu'
  const title = noteTitle(words)
  expect(words.length).toBeGreaterThan(60)
  expect(title.length).toBeLessThanOrEqual(60)
  expect(title.endsWith('...')).toBe(true)
  // The cut keeps whole words: what precedes the dots is a prefix of the text that ends where a word does.
  const kept = title.slice(0, -3)
  expect(words.startsWith(kept)).toBe(true)
  expect(words[kept.length]).toBe(' ')
  // And it is the longest such prefix within 57 characters.
  expect(kept).toBe('alpha beta gamma delta epsilon zeta eta theta iota kappa')
  const sixtyOne = 'x'.repeat(30) + ' ' + 'y'.repeat(30)
  expect(sixtyOne).toHaveLength(61)
  expect(noteTitle(sixtyOne)).toBe('x'.repeat(30) + '...')
})

test('noteTitle: a word ending exactly at 57 characters is kept whole', async () => {
  const text = 'a'.repeat(28) + ' ' + 'b'.repeat(28) + ' ' + 'c'.repeat(10)
  expect(text.charAt(57)).toBe(' ')
  expect(noteTitle(text)).toBe('a'.repeat(28) + ' ' + 'b'.repeat(28) + '...')
})

test('noteTitle: a blank first line is skipped, only the first non-blank line counts', async () => {
  expect(noteTitle('\n  \n\t\nsecond line wins\nthird line')).toBe('second line wins')
  expect(noteTitle('  padded  \nnext')).toBe('padded')
})

test('noteTitle: one 70-character word is cut hard to 57 plus three dots', async () => {
  const word = 'w'.repeat(70)
  expect(noteTitle(word)).toBe('w'.repeat(57) + '...')
  expect(noteTitle(word)).toHaveLength(60)
})

test('noteTitle: a cut never splits a character outside the basic plane', async () => {
  // 56 letters, then an emoji (two UTF-16 units) crossing the cut at 57, then more text with no space before it.
  const text = 'z'.repeat(56) + '\u{1F600}' + 'z'.repeat(20)
  const title = noteTitle(text)
  expect(title).toBe('z'.repeat(56) + '\u{1F600}...')
  expect(Array.from(title)).toHaveLength(60)
  expect(JSON.parse(JSON.stringify(title))).toBe(title)
})

test('noteTitle: a text of only blanks gives an empty title', async () => {
  expect(noteTitle(' \n \n')).toBe('')
})

const PARK: CrFields = { ...EMPTY_FIELDS, who: 'Maria', what: 'the CSV', when: 'tue 9:00' }
// The payloads the ledger's own tests hold (control-room tests/test_ledger_cli.py, RIBBON_PARK, RIBBON_FIRE_PARK, RIBBON_NOTE),
// already proven to pass ledger validation. In Athens in November the wake time reads 2026-11-24T09:00:00+02:00.
const TUE_WAKE = iso(at(24, 9, 0))
const LEDGER_PARK = {
  note: 'waiting on Maria for the CSV, tue 9:00',
  waiting_on: 'Maria',
  expecting: 'the CSV',
  resume_brief: 'Waiting on Maria for the CSV. Check whether it has arrived, then continue.',
  wake_at: TUE_WAKE,
}
const LEDGER_FIRE_PARK = { ...LEDGER_PARK, wake_mode: 'fire', fire_message: 'The wake time you set when parking has come.' }
const LEDGER_NOTE = {
  kind: 'note',
  note: 'check the Q3 numbers',
  title: 'check the Q3 numbers',
  close_when: 'numbers checked',
  wake_at: TUE_WAKE,
}

test('parkPayload remind: exactly the ledger test payload', async () => {
  const wakeAt = wake(PARK.when)
  expect(wakeAt).toBe(TUE_WAKE)
  expect(parkPayload(PARK, wakeAt)).toEqual(LEDGER_PARK)
  expect(Object.keys(parkPayload(PARK, wakeAt)).sort()).toEqual(['expecting', 'note', 'resume_brief', 'waiting_on', 'wake_at'])
  if (at(24, 9, 0).getTimezoneOffset() === -120) {
    expect(parkPayload(PARK, wakeAt).wake_at).toBe('2026-11-24T09:00:00+02:00')
  }
})

test('parkPayload fire: adds the wake mode and the fire message', async () => {
  const wakeAt = wake(PARK.when)
  const payload = parkPayload({ ...PARK, mode: 'fire' }, wakeAt)
  expect(payload).toEqual(LEDGER_FIRE_PARK)
  expect(payload.wake_mode).toBe('fire')
  expect(payload.fire_message).toBe('The wake time you set when parking has come.')
})

test('parkPayload: no wake_at when there is no wake time, and no When in the note', async () => {
  const payload = parkPayload({ ...PARK, when: '' }, null)
  expect(payload).toEqual({
    note: 'waiting on Maria for the CSV',
    waiting_on: 'Maria',
    expecting: 'the CSV',
    resume_brief: LEDGER_PARK.resume_brief,
  })
  expect('wake_at' in payload).toBe(false)
  expect('wake_mode' in payload).toBe(false)
  expect('fire_message' in parkPayload({ ...PARK, when: '', mode: 'fire' }, null)).toBe(true)
})

test('parkPayload: fields are trimmed, the When stays as typed', async () => {
  const payload = parkPayload({ ...PARK, who: '  Maria ', what: ' the CSV  ', when: ' Tue  09:00 ' }, TUE_WAKE)
  expect(payload.waiting_on).toBe('Maria')
  expect(payload.expecting).toBe('the CSV')
  expect(payload.note).toBe('waiting on Maria for the CSV, Tue  09:00')
  expect(payload.resume_brief).toBe(LEDGER_PARK.resume_brief)
})

test('notePayload: kind note, the text verbatim, a derived title, the close condition', async () => {
  const f: CrFields = { ...EMPTY_FIELDS, text: 'check the Q3 numbers', close: 'numbers checked', when: 'tue 9:00' }
  expect(notePayload(f, wake(f.when))).toEqual(LEDGER_NOTE)
  const bare = notePayload({ ...f, when: '' }, null)
  expect(bare).toEqual({ kind: 'note', note: 'check the Q3 numbers', title: 'check the Q3 numbers', close_when: 'numbers checked' })
  expect('wake_at' in bare).toBe(false)
})

test('notePayload: a long multi-line text keeps every line in the note and derives the title from the first', async () => {
  const text = '\nfirst line\nsecond line'
  const payload = notePayload({ ...EMPTY_FIELDS, text, close: ' done ' }, null)
  expect(payload.note).toBe('first line\nsecond line')
  expect(payload.title).toBe('first line')
  expect(payload.close_when).toBe('done')
  const long = notePayload({ ...EMPTY_FIELDS, text: 'v'.repeat(70), close: 'c' }, null)
  expect(long.title).toHaveLength(60)
})

test('handoffArgs: text, then When, then the folder only when it differs', async () => {
  const f: CrFields = { ...EMPTY_FIELDS, text: 'finish X', when: 'Tue 09:00', folder: '/work/a' }
  expect(handoffArgs(f, '/work/a')).toBe('finish X, Tue 09:00')
  expect(handoffArgs({ ...f, folder: '/other' }, '/work/a')).toBe('finish X, Tue 09:00, open in /other')
  expect(handoffArgs({ ...f, when: '' }, '/work/a')).toBe('finish X')
  expect(handoffArgs({ ...f, when: '', folder: '/other' }, '/work/a')).toBe('finish X, open in /other')
  expect(handoffArgs({ ...f, folder: '' }, '/work/a')).toBe('finish X, Tue 09:00')
  expect(handoffArgs({ ...f, text: '  finish X ', when: ' Tue 09:00 ', folder: ' /other ' }, '/work/a')).toBe('finish X, Tue 09:00, open in /other')
})

test('freshParkArgs: fresh, who and what, then the restart time', async () => {
  expect(freshParkArgs({ ...PARK, when: 'Tue 09:00' })).toBe('fresh waiting on Maria for the CSV, restart Tue 09:00')
  expect(freshParkArgs({ ...PARK, when: '' })).toBe('fresh waiting on Maria for the CSV')
})

test('missingField: the first required field that is blank, by its label', async () => {
  expect(missingField('park', FIELDS)).toBe('Waiting on')
  expect(missingField('park', { ...FIELDS, who: 'Maria' })).toBe('Expecting')
  expect(missingField('park', { ...FIELDS, who: '  ', what: 'the CSV' })).toBe('Waiting on')
  expect(missingField('park', { ...FIELDS, who: 'Maria', what: 'the CSV' })).toBeNull()
  expect(missingField('park', { ...FIELDS, who: 'Maria', what: 'the CSV', mode: 'fresh' })).toBeNull()
  expect(missingField('note', FIELDS)).toBe('Text')
  expect(missingField('note', { ...FIELDS, text: 'x', close: ' ' })).toBe('Close when')
  expect(missingField('note', { ...FIELDS, text: 'x', close: 'y' })).toBeNull()
  expect(missingField('handoff', FIELDS)).toBe('Text')
  expect(missingField('handoff', { ...FIELDS, text: 'x' })).toBeNull()
  // Fields of another form do not count.
  expect(missingField('handoff', { ...FIELDS, text: 'x', who: '', close: '' })).toBeNull()
  expect(missingField('note', { ...FIELDS, text: 'x', close: 'y', who: '' })).toBeNull()
})

test('ledgerOutcome: exit 0 with a JSON object is the stored item', async () => {
  expect(ledgerOutcome({ exitCode: 0, stdout: '{"park_id": "a1b2c3d4", "status": "parked"}\n', stderr: '' })).toEqual({
    item: { park_id: 'a1b2c3d4', status: 'parked' },
  })
  // The ledger prints indented JSON with non-ASCII text as is.
  expect(ledgerOutcome({ exitCode: 0, stdout: '{\n "note": "caf\u00e9"\n}\n', stderr: 'ignored' })).toEqual({ item: { note: 'caf\u00e9' } })
})

test('ledgerOutcome: a ledger error, a usage error and garbage', async () => {
  expect(ledgerOutcome({ exitCode: 1, stdout: '{"error": "wake_at is in the past: 2026-11-01T09:00:00+02:00"}\n', stderr: '' })).toEqual({
    error: 'wake_at is in the past: 2026-11-01T09:00:00+02:00',
  })
  expect(ledgerOutcome({ exitCode: 1, stdout: '{"error":"x"}', stderr: 'noise' })).toEqual({ error: 'x' })
  expect(
    ledgerOutcome({ exitCode: 2, stdout: '', stderr: 'usage: ledger.py [-h] {park,add} ...\nledger.py: error: argument command: invalid choice\n' }),
  ).toEqual({ error: 'usage: ledger.py [-h] {park,add} ...' })
  expect(ledgerOutcome({ exitCode: 2, stdout: '', stderr: '\n  \nTraceback line\nmore' })).toEqual({ error: 'Traceback line' })
  expect(ledgerOutcome({ exitCode: 3, stdout: '', stderr: '' })).toEqual({ error: expect.stringContaining('3') })
  expect(ledgerOutcome({ exitCode: 1, stdout: 'not json', stderr: '' })).toEqual({ error: expect.any(String) })
  expect(ledgerOutcome({ exitCode: 1, stdout: '{"other": 1}', stderr: 'boom' })).toEqual({ error: 'boom' })
  const garbage = ledgerOutcome({ exitCode: 0, stdout: 'garbage', stderr: '' })
  expect('error' in garbage && garbage.error !== '').toBe(true)
  expect(ledgerOutcome({ exitCode: 0, stdout: 'garbage', stderr: 'python: boom' })).toEqual({ error: 'python: boom' })
})

test('ledgerOutcome: exit 0 without an object or with an error key is not a saved item', async () => {
  for (const stdout of ['', '[]', 'null', '5', '"x"', '{"error": "late"}']) {
    const r = ledgerOutcome({ exitCode: 0, stdout, stderr: '' })
    expect('error' in r).toBe(true)
  }
  expect(ledgerOutcome({ exitCode: 0, stdout: '{"error": "late"}', stderr: '' })).toEqual({ error: 'late' })
})

const VIEW = {
  parked: { park_id: 'a1b2c3d4', waiting_on: 'Maria', expecting: 'the CSV', wake_at: '2026-11-24T07:00:00+00:00', wake_kind: 'date', wake_mode: 'fire', status: 'parked' },
  mine: { note: 2, handoff: 1, relay: [{ park_id: 'e5f6a7b8', title: 'ask Noesis', reply: 'accept' }] },
  due: 3,
}

test('toCrView: a valid answer becomes the view, and anything else is null', async () => {
  expect(toCrView(JSON.stringify(VIEW))).toEqual(VIEW)
  expect(toCrView(JSON.stringify({ ...VIEW, parked: null }))).toEqual({ ...VIEW, parked: null })
  expect(toCrView(JSON.stringify({ parked: null, mine: { note: 0, handoff: 0, relay: [] }, due: 0 }))).toEqual({
    parked: null,
    mine: { note: 0, handoff: 0, relay: [] },
    due: 0,
  })
  // Extra keys are dropped, whatever they hold: an older ledger's control_room among them.
  expect(toCrView(JSON.stringify({ ...VIEW, extra: 1 }))).toEqual(VIEW)
  expect(toCrView(JSON.stringify({ ...VIEW, control_room: 'local_x' }))).toEqual(VIEW)
  expect(toCrView(JSON.stringify({ ...VIEW, control_room: 7 }))).toEqual(VIEW)
  expect(toCrView(JSON.stringify(VIEW, null, 1) + '\n')).toEqual(VIEW)
})

test('toCrView: missing keys, wrong types or text that is not JSON give null', async () => {
  const without = (key: string) => {
    const copy: Record<string, unknown> = { ...VIEW }
    delete copy[key]
    return JSON.stringify(copy)
  }
  for (const key of ['parked', 'mine', 'due']) expect(toCrView(without(key))).toBeNull()
  for (const bad of ['', 'garbage', '[]', 'null', '5', '{}', '{"error": "x"}']) expect(toCrView(bad)).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, due: '3' }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, due: -1 }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, mine: { note: 1, handoff: 0 } }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, mine: { ...VIEW.mine, note: 'x' } }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, mine: { ...VIEW.mine, relay: 'x' } }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, mine: { ...VIEW.mine, relay: [{ title: 'no id', reply: null }] } }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, parked: { ...VIEW.parked, waiting_on: 5 } }))).toBeNull()
  expect(toCrView(JSON.stringify({ ...VIEW, parked: 'yes' }))).toBeNull()
})

test('toCrView: a relay without a title or with an unknown reply still draws', async () => {
  const view = toCrView(JSON.stringify({ ...VIEW, mine: { ...VIEW.mine, relay: [{ park_id: 'a', title: null, reply: null }, { park_id: 'b', title: 'x', reply: 'maybe' }] } }))
  expect(view?.mine.relay[0]).toEqual({ park_id: 'a', title: '', reply: null })
  expect(relayWord(view?.mine.relay[1]?.reply ?? null)).toBe('maybe')
})

test('toCrView: a park record from before wake modes read as a remind park', async () => {
  const view = toCrView(JSON.stringify({ ...VIEW, parked: { park_id: 'a', waiting_on: 'M', expecting: 'C', wake_at: null, wake_kind: null, wake_mode: null, status: 'parked' } }))
  expect(view?.parked).toEqual({ park_id: 'a', waiting_on: 'M', expecting: 'C', wake_at: '', wake_kind: 'date', wake_mode: 'remind', status: 'parked' })
})

test('fmtWake: the local weekday, day, month and 24-hour time', async () => {
  expect(fmtWake(iso(at(24, 9, 0)))).toBe('Tue 24 Nov 09:00')
  expect(fmtWake(iso(at(5, 14, 5, 11)))).toBe('Sat 5 Dec 14:05')
  expect(fmtWake(new Date(2026, 10, 22, 0, 0).toISOString())).toBe('Sun 22 Nov 00:00') // a UTC string reads in local time
  expect(fmtWake('not a time')).toBe('not a time')
  expect(fmtWake('')).toBe('')
})

test('relayWord: the pane words', async () => {
  expect(relayWord(null)).toBe('sent')
  expect(relayWord('accept')).toBe('accepted')
  expect(relayWord('decline')).toBe('declined')
  expect(relayWord('landed')).toBe('landed (claimed)')
})

test('statusLine: the park, then the counts, then each relay', async () => {
  const view = VIEW as unknown as CrView
  const wakeAt = iso(at(24, 9, 0))
  const parked = { ...view.parked!, wake_at: wakeAt }
  expect(statusLine({ ...view, parked })).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00 | 2 notes | 1 handoff | relay accepted')
  expect(statusLine({ ...view, parked: { ...parked, wake_mode: 'remind' } })).toBe('Parked: waiting on Maria, remind Tue 24 Nov 09:00 | 2 notes | 1 handoff | relay accepted')
  expect(statusLine({ ...view, parked: { ...parked, wake_kind: 'review' } })).toBe('Parked: waiting on Maria, review Tue 24 Nov 09:00 | 2 notes | 1 handoff | relay accepted')
  expect(statusLine({ ...view, parked: { ...parked, wake_at: '' } })).toBe('Parked: waiting on Maria, fire | 2 notes | 1 handoff | relay accepted')
})

test('statusLine: a fired or due park says so, a parked one adds nothing', async () => {
  const view = VIEW as unknown as CrView
  const parked = { ...view.parked!, wake_at: iso(at(24, 9, 0)) }
  const line = (status: string, wake_at = parked.wake_at) => statusLine({ ...view, mine: { note: 0, handoff: 0, relay: [] }, parked: { ...parked, status, wake_at } })
  expect(line('parked')).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00')
  expect(line('fired')).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00, fired')
  expect(line('due')).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00, due')
  expect(line('review_due')).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00, due')
  expect(line('due', '')).toBe('Parked: waiting on Maria, fire, due')
  expect(statusLine({ ...view, parked: { ...parked, status: 'fired' } })).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00, fired | 2 notes | 1 handoff | relay accepted')
})

test('statusLine: zero counts are left out, nothing open is empty, one is singular', async () => {
  const empty: CrView = { parked: null, mine: { note: 0, handoff: 0, relay: [] }, due: 0 }
  expect(statusLine(empty)).toBe('')
  expect(statusLine({ ...empty, due: 5 })).toBe('') // due is the badge, not the line
  expect(statusLine({ ...empty, mine: { ...empty.mine, note: 1 } })).toBe('1 note')
  expect(statusLine({ ...empty, mine: { ...empty.mine, note: 2, handoff: 3 } })).toBe('2 notes | 3 handoffs')
  expect(statusLine({ ...empty, mine: { ...empty.mine, handoff: 1 } })).toBe('1 handoff')
  expect(statusLine({ ...empty, parked: { ...(VIEW.parked as CrView['parked'])!, wake_at: iso(at(24, 9, 0)) } })).toBe('Parked: waiting on Maria, fire Tue 24 Nov 09:00')
})

test('statusLine: each relay shows its own state', async () => {
  const empty: CrView = { parked: null, mine: { note: 0, handoff: 0, relay: [] }, due: 0 }
  const relay = (reply: 'accept' | 'decline' | 'landed' | null) => ({ park_id: 'x', title: 't', reply })
  expect(statusLine({ ...empty, mine: { ...empty.mine, relay: [relay(null)] } })).toBe('relay sent')
  expect(statusLine({ ...empty, mine: { ...empty.mine, relay: [relay('landed')] } })).toBe('relay landed (claimed)')
  expect(statusLine({ ...empty, mine: { ...empty.mine, relay: [relay('decline'), relay(null)] } })).toBe('relay declined | relay sent')
})

test('badgeText: hidden at 0, the count otherwise', async () => {
  const view = VIEW as unknown as CrView
  expect(badgeText({ ...view, due: 0 })).toBeNull()
  expect(badgeText({ ...view, due: 3 })).toBe('CR 3 due')
  expect(badgeText({ ...view, due: 1 })).toBe('CR 1 due')
})

test('no dashes or middle dots in any produced text', async () => {
  const texts: string[] = []
  const add = (...values: unknown[]) => {
    for (const v of values) {
      if (typeof v === 'string') texts.push(v)
      else if (v !== null && typeof v === 'object') add(...Object.values(v))
    }
  }
  for (const text of ['', 'soon', '25:00', 'Tue 9', '18:30', 'tue 9:00', 'tomorrow', '2026-12-03 14:30']) add(parseWhen(text, NOW))
  for (const text of ['x'.repeat(61), 'one two three '.repeat(10), 'w'.repeat(70), 'short']) add(noteTitle(text))
  add(fmtWake(iso(at(24, 9, 0))), fmtWake('not a time'))
  for (const form of ['park', 'note', 'handoff'] as const) {
    add(missingField(form, FIELDS), missingField(form, { ...FIELDS, who: 'M', text: 'x' }))
  }
  const wakeAt = wake('tue 9:00')
  for (const mode of ['remind', 'fire', 'fresh'] as const) {
    add(parkPayload({ ...PARK, mode }, wakeAt), parkPayload({ ...PARK, mode, when: '' }, null))
  }
  add(notePayload({ ...EMPTY_FIELDS, text: 'check the Q3 numbers', close: 'numbers checked', when: 'tue 9:00' }, wakeAt))
  add(handoffArgs({ ...EMPTY_FIELDS, text: 'finish X', when: 'Tue 09:00', folder: '/other' }, '/work'), handoffArgs(EMPTY_FIELDS, ''))
  add(freshParkArgs(PARK), freshParkArgs({ ...PARK, when: '' }))
  for (const r of [
    { exitCode: 0, stdout: '{"a": 1}', stderr: '' },
    { exitCode: 0, stdout: 'garbage', stderr: '' },
    { exitCode: 1, stdout: '{"error": "x"}', stderr: '' },
    { exitCode: 1, stdout: '', stderr: '' },
    { exitCode: 2, stdout: '', stderr: 'usage: x' },
    { exitCode: 0, stdout: '[]', stderr: '' },
  ]) {
    const out = ledgerOutcome(r)
    if ('error' in out) add(out.error)
  }
  for (const reply of [null, 'accept', 'decline', 'landed'] as const) add(relayWord(reply))
  const view = VIEW as unknown as CrView
  const empty: CrView = { parked: null, mine: { note: 0, handoff: 0, relay: [] }, due: 0 }
  for (const v of [view, empty, { ...view, parked: { ...view.parked!, wake_kind: 'review' as const, wake_mode: 'remind' as const } }]) add(statusLine(v), badgeText(v))
  for (const status of ['fired', 'due', 'review_due']) add(statusLine({ ...view, parked: { ...view.parked!, status } }))
  expect(texts.length).toBeGreaterThan(40)
  for (const text of texts) expect(text).not.toMatch(BAD_PUNCTUATION)
})

// The Task button: a Google Task in Inbox through Control Room's gtask.py. NOW is Sunday 22 Nov 2026.

const TASK_ITEM = { id: 'g1', title: 'call Maria', list: 'Inbox', due: '2026-11-24' }
const run = (exitCode: number, stdout: string, stderr = '') => ({ exitCode, stdout, stderr })
const MAYBE = 'the insert was not confirmed (ReadTimeout): the task may have been added; check Inbox before retrying'
const DUE_FORMS = /^When must be today, tomorrow, a weekday \(Tue\) or YYYY-MM-DD/

test('task: the script path and the run time limit', async () => {
  expect(CR_GTASK_REL).toBe('/.claude/skills/cr-task/scripts/gtask.py')
  expect(GTASK_TIMEOUT_MS).toBe(90_000)
})

test('parseDue: empty is no due date', async () => {
  expect(parseDue('', NOW)).toEqual({ due: null })
  expect(parseDue('   ', NOW)).toEqual({ due: null })
})

test('parseDue: today, tomorrow, weekdays and dates as local days', async () => {
  const cases: [string, string][] = [
    ['today', '2026-11-22'],
    ['Tomorrow', '2026-11-23'],
    ['Tue', '2026-11-24'],
    ['tuesday', '2026-11-24'],
    ['TUE 09:00', '2026-11-24'],
    ['tomorrow 23:59', '2026-11-23'],
    ['2099-03-01', '2099-03-01'],
    ['2099-03-01 18:30', '2099-03-01'],
    ['2026-11-22', '2026-11-22'],
  ]
  for (const [text, due] of cases) expect(parseDue(text, NOW)).toEqual({ due })
})

test("parseDue: today's weekday means next week", async () => {
  expect(parseDue('sun', NOW)).toEqual({ due: '2026-11-29' })
  expect(parseDue('Sunday 08:00', NOW)).toEqual({ due: '2026-11-29' })
})

test('parseDue: a weekday across a month and a year end', async () => {
  // Wednesday 30 Dec 2026: Fri is 1 Jan 2027.
  expect(parseDue('fri', new Date(2026, 11, 30, 12, 0).getTime())).toEqual({ due: '2027-01-01' })
  expect(parseDue('tomorrow', new Date(2026, 11, 31, 23, 59).getTime())).toEqual({ due: '2027-01-01' })
})

test('parseDue: forms it cannot read are refused with the forms it takes', async () => {
  for (const text of ['09:00', 'someday', 'tue wed', '2099-02-30', '2099-13-01', '2099-03-01 25:00', 'tue 9:60', 'tomorrow 9', '1/3/2099', 'next tue']) {
    const r = parseDue(text, NOW)
    expect('error' in r ? r.error : `no error for ${text}`).toMatch(DUE_FORMS)
  }
})

test('parseDue: a past date is refused and named', async () => {
  expect(parseDue('2026-11-21', NOW)).toEqual({ error: 'When 2026-11-21 is in the past' })
  expect(parseDue('2025-01-01 09:00', NOW)).toEqual({ error: 'When 2025-01-01 is in the past' })
})

test('taskPayload: the title trimmed, due only when set, never notes', async () => {
  const f: CrFields = { ...FIELDS, text: '  call Maria\'s "CSV" $HOME  ', close: 'ignored', folder: '/x', who: 'w', what: 'w' }
  expect(taskPayload(f, '2026-11-24')).toEqual({ title: 'call Maria\'s "CSV" $HOME', due: '2026-11-24' })
  expect(taskPayload(f, null)).toEqual({ title: 'call Maria\'s "CSV" $HOME' })
})

test('taskOutcome: a stored task', async () => {
  expect(taskOutcome(run(0, JSON.stringify(TASK_ITEM, null, 1)))).toEqual({ task: { title: 'call Maria', list: 'Inbox', due: '2026-11-24' } })
  expect(taskOutcome(run(0, JSON.stringify({ ...TASK_ITEM, due: null })))).toEqual({ task: { title: 'call Maria', list: 'Inbox', due: null } })
  // The list the script reports is the one named; an answer without one is Inbox, where an add with no list goes.
  expect(taskOutcome(run(0, JSON.stringify({ ...TASK_ITEM, list: 'noesis' })))).toEqual({ task: { title: 'call Maria', list: 'noesis', due: '2026-11-24' } })
  expect(taskOutcome(run(0, JSON.stringify({ id: 'g1', title: 'call Maria' })))).toEqual({ task: { title: 'call Maria', list: 'Inbox', due: null } })
})

test('taskOutcome: a refusal keeps its text', async () => {
  const error = 'no task list named Inbox: create it in Google Tasks; nothing added'
  expect(taskOutcome(run(1, JSON.stringify({ error })))).toEqual({ error })
})

test('taskOutcome: an insert gtask could not confirm is unconfirmed, in its own words', async () => {
  expect(taskOutcome(run(1, JSON.stringify({ error: MAYBE })))).toEqual({ unconfirmed: MAYBE })
})

test('taskOutcome: a malformed command line (exit 2) is a refusal: nothing ran', async () => {
  const stderr = 'usage: gtask.py [-h] {add,check,auth} ...\ngtask.py add: error: the following arguments are required: --json\n'
  expect(taskOutcome(run(2, '', stderr))).toEqual({ error: 'gtask.py add: error: the following arguments are required: --json' })
  expect(taskOutcome(run(2, ''))).toEqual({ error: 'gtask.py exited with code 2' })
})

test('taskOutcome: a crash or an answer that is not JSON may have stored the task', async () => {
  const trace = 'Traceback (most recent call last):\n  File "gtask.py", line 1\nKeyError: \'id\'\n'
  expect(taskOutcome(run(1, '', trace))).toEqual({ unconfirmed: taskUnconfirmed("KeyError: 'id'") })
  expect(taskOutcome(run(1, ''))).toEqual({ unconfirmed: taskUnconfirmed('gtask.py exited with code 1') })
  expect(taskOutcome(run(0, 'not json'))).toEqual({ unconfirmed: taskUnconfirmed('gtask.py did not answer with JSON') })
  expect(taskOutcome(run(0, '[1]'))).toEqual({ unconfirmed: taskUnconfirmed('gtask.py did not answer with JSON') })
})

test('taskUnconfirmed: the reason, then what to do', async () => {
  expect(taskUnconfirmed('timed out')).toBe('timed out; the task may have been added: check Inbox before adding it again')
})

test('taskText: the list, the title and the due day, or no due date', async () => {
  expect(taskText({ title: 'call Maria', list: 'Inbox', due: '2026-11-24' })).toBe('Task added to Inbox: call Maria, due Tue 24 Nov')
  expect(taskText({ title: 'call Maria', list: 'Inbox', due: null })).toBe('Task added to Inbox: call Maria, no due date')
  expect(taskText({ title: 'call Maria', list: 'noesis', due: null })).toBe('Task added to noesis: call Maria, no due date')
  const long = 'send the quarterly numbers to Maria before the board meeting on Friday morning'
  expect(taskText({ title: long, list: 'Inbox', due: null })).toBe(`Task added to Inbox: ${noteTitle(long)}, no due date`)
  for (const t of [taskText({ title: 'a', list: 'Inbox', due: '2099-03-01' }), taskUnconfirmed('x')]) expect(t).not.toMatch(BAD_PUNCTUATION)
})

// The forms share one set of fields; a save touches only the fields its form sends.

const ALL: CrFields = { who: 'Maria', what: 'the CSV', when: 'Tue 09:00', mode: 'fire', text: 'call Maria', close: 'she has it', folder: '/work' }

test('FORM_FIELDS: what each form sends', async () => {
  expect(FORM_FIELDS).toEqual({
    park: ['who', 'what', 'when', 'mode'],
    note: ['text', 'close', 'when'],
    handoff: ['text', 'folder', 'when'],
    task: ['text', 'when'],
  })
})

test('clearSent: only the saved form fields, each while it still holds what was sent', async () => {
  expect(clearSent(ALL, ALL, 'park')).toEqual({ ...ALL, who: '', what: '', when: '', mode: 'remind' })
  // Mode counts only for Park, so any form's save puts it back to remind while it is still what was sent.
  expect(clearSent(ALL, ALL, 'note')).toEqual({ ...ALL, text: '', close: '', when: '', mode: 'remind' })
  expect(clearSent(ALL, ALL, 'handoff')).toEqual({ ...ALL, text: '', folder: '', when: '', mode: 'remind' })
  expect(clearSent(ALL, ALL, 'task')).toEqual({ ...ALL, text: '', when: '', mode: 'remind' })
  expect(clearSent({ ...ALL, mode: 'fresh' }, ALL, 'note').mode).toBe('fresh')
  // A field changed since the save stays; spaces added around it do not count as a change.
  expect(clearSent({ ...ALL, text: 'call Maria again', when: ' Tue 09:00 ' }, ALL, 'note')).toEqual({ ...ALL, text: 'call Maria again', close: '', when: '', mode: 'remind' })
})

test('restoreSent: the form fields that are empty get back what was sent; the rest stay', async () => {
  const sent = ALL
  const now: CrFields = { ...EMPTY_FIELDS, folder: '/elsewhere', close: 'typed since' }
  expect(restoreSent(now, sent, 'handoff')).toEqual({ ...now, text: 'call Maria', when: 'Tue 09:00' })
  expect(restoreSent(now, sent, 'park')).toEqual({ ...now, who: 'Maria', what: 'the CSV', when: 'Tue 09:00', mode: 'fire' })
})
