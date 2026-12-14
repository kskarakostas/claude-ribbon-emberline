# Ribbon Task Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `Task` button in the desktop `CONTROL ROOM` row adds one to-do to the Google Tasks list "Inbox" by running Control Room's `gtask.py add`, with no model turn.

**Architecture:** Pure helpers in `hooks/cr.ts` (due-date parser, payload, three-way outcome, toast text); `hooks/register.tsx` draws the button and form and runs the script as Note runs the ledger. The button shows only where the row already shows (the ledger answers) and `gtask.py` exists.

**Tech Stack:** TypeScript plugin on the Claude Code engine; tests with `claude-code/testing`, run by `claude plugin test .`.

**Spec:** the brief from the starting session (shared notes `emberline-task-button-questions.md`) with Kostas's answers, 2026-12-12: option 1 on all eight questions.

## Global Constraints

- Script: `~/.claude/skills/cr-task/scripts/gtask.py`, home-relative (`CR_GTASK_REL = '/.claude/skills/cr-task/scripts/gtask.py'`); run as `['python3', path, 'add', '--json', payload]` with `env: { CLAUDE_CODE_SESSION_ID }` and `timeoutMs: 90_000`. No hardcoded interpreter or home.
- Payload: `{ "title": <Text trimmed> }` plus `"due": "YYYY-MM-DD"` when When names a day. Never `notes`.
- Emberline only runs `gtask.py add`: never complete, edit, delete, never the ledger for a task.
- Fields: Text and When. When empty means no due date.
- When accepts `today`, `tomorrow`, a weekday (full or 3 letters; its next occurrence, today's weekday means next week), `YYYY-MM-DD` (a real date); an optional trailing `HH:MM` (valid clock) is dropped; anything else, a bare clock included, is refused; a past date is refused.
- Toasts: `Task added to Inbox: <title via noteTitle>, due Tue 15 Dec` or `..., no due date`; `Not saved: <why>`; `Unconfirmed: <why>`.
- Unconfirmed (gtask's "may have been added", a rejected or killed run, a crash without a JSON answer, exit 0 without JSON): form closes and clears, no retry. Refused (a JSON `error` without that phrase, exit 2 usage): form and text kept.
- One press, one run: the existing `isBusy` guard.
- Desktop only; tests use fakes; no network. Version 1.15.0. No em dashes, en dashes or middle dots.

## Review Focus

1. A second Save press while the add runs: one run only (test in Task 2).
2. Title with apostrophes, quotes and `$`: reaches the payload verbatim, argv not shell (test in Task 2).
3. When = today's weekday: next week, not today (test in Task 1).
4. A run that hangs past the timeout: unconfirmed, form cleared, not "Not saved" (test in Task 2).
5. gtask.py removed while the Task form is open: button and form disappear on the next refresh (test in Task 2).

---

### Task 1: Pure helpers in `hooks/cr.ts`

**Files:**
- Modify: `hooks/cr.ts`, `types/index.d.ts` (`CrForm` gains `'task'`)
- Test: `tests/cr.test.ts`

**Interfaces:**
- Produces:
  - `CR_GTASK_REL: string`, `GTASK_TIMEOUT_MS = 90_000`
  - `parseDue(text: string, nowMs: number): { due: string | null } | { error: string }`
  - `taskPayload(f: CrFields, due: string | null): { title: string; due?: string }`
  - `taskOutcome(r: { exitCode: number; stdout: string; stderr: string }): { task: { title: string; due: string | null } } | { error: string } | { unconfirmed: string }`
  - `taskUnconfirmed(why: string): string` = `${why}; the task may have been added: check Inbox before adding it again`
  - `taskText(task: { title: string; due: string | null }): string`

- [x] **Step 1: failing tests** (`tests/cr.test.ts`), local-time expectations built with `new Date(y, m, d)` so they hold in any time zone:
  - constants: `CR_GTASK_REL` and `GTASK_TIMEOUT_MS` values.
  - `parseDue('')` and `'  '` give `{ due: null }`.
  - `today`, `tomorrow`, `Tue`, `tuesday`, `TUE 09:00`, `2099-03-01`, `2099-03-01 18:30` give the expected `YYYY-MM-DD`; today's weekday gives today + 7.
  - errors: `09:00` alone, `someday`, `tue wed`, `2099-02-30`, `2099-03-01 25:00`, `tomorrow 9`, a date before today; the error for a past date names the date; the forms error starts `When must be`.
  - `taskPayload` trims and omits `due` when null; never has `notes`.
  - `taskOutcome`: exit 0 JSON `{id,title,list,due}` gives `task`; JSON error gives `error`; JSON error containing `may have been added` gives `unconfirmed` with gtask's text as is; exit 2 with usage on stderr gives `error` (first stderr line); exit 1 traceback without JSON gives `unconfirmed`; exit 0 non-JSON gives `unconfirmed`.
  - `taskText`: due and no-due forms; a 70-char title is cut by `noteTitle`; no bad punctuation (`BAD_PUNCTUATION`).
- [x] **Step 2:** run `claude plugin test .`; the new tests fail (missing exports).
- [x] **Step 3:** implement. `parseDue` reuses `CLOCK`, `DATE`, `dayIndex`, `pad`; compares dates as local calendar days. `taskText` formats the due day as `Tue 15 Dec` from the local date (`DAY_NAMES`, `MONTH_NAMES`).
- [x] **Step 4:** suite green.
- [x] **Step 5:** commit `cr: due-date parser, payload, outcome and toast text for a Google Task`.

### Task 2: Button, form and save in `hooks/register.tsx`

**Files:**
- Modify: `hooks/register.tsx`, `types/index.d.ts` (atom `crHasTask: boolean`)
- Test: `tests/cr-band.test.ts` (`start` gains `hasGtask` (default false) and `gtask(args)`; the `process.run` fake accepts `argv[1] === GTASK` only with `python3`, the session id and `timeoutMs === 90_000`)

**Interfaces:**
- Consumes: Task 1 exports.
- Produces: button key `cr-task`, label `Task`, after Handoff; form row 1 `[cr-r-text]`, row 2 `[cr-r-when, cr-side]`; When placeholder `empty: no due date`.

- [x] **Step 1: failing tests:**
  - with gtask: `Task` shows on desktop after Handoff; without gtask (or ledger) it does not; never on mobile or vscode.
  - Task form: Text and When only, the layout rules of the other forms, `cr-task` marked primary.
  - Save with `call Maria's "CSV" $HOME` and When `Tue`: one run `['python3', GTASK, 'add', '--json', <payload>]`, payload `{title, due}` equal to `taskPayload`, toast `Task added to Inbox: ..., due <day>`, form closed, fields cleared.
  - empty When: payload without `due`, toast ends `, no due date`.
  - bad When or empty Text: no run, `Not saved: ...`, fields kept.
  - gtask refusal JSON: `Not saved: <error>`, form and text kept.
  - gtask `may have been added`: `Unconfirmed: <its text>`, form closed, fields cleared.
  - rejected run (timeout): `Unconfirmed: ...; the task may have been added: check Inbox before adding it again`, form closed.
  - Save twice while the first runs: one run.
  - gtask.py gone at the next refresh (5-minute tick): button and open form gone.
  - Task save never runs the ledger beyond its `ribbon` reads.
- [x] **Step 2:** suite: new tests fail.
- [x] **Step 3:** implement: `CrState` gains `gtask: string`; session start sets it from HOME; `refreshCr` also sets `crHasTask` from `$.fs.exists(gtask)`; one `runPython($, script, args, timeoutMs?)` behind both the ledger and gtask runs; `saveCr` sends `task` to a `saveTask` branch before the When parse used by the other forms; drawing gates the button and the form on `crHasTask`.
- [x] **Step 4:** suite green.
- [x] **Step 5:** commit `Task button: adds a to-do to Google Tasks Inbox through cr-task, no model turn`.

### Task 3: README and version

**Files:** `README.md` (Control Room paragraph), `.claude-plugin/plugin.json` (1.15.0)

- [x] **Step 1:** README: the Task button, when it shows (ledger answers and `~/.claude/skills/cr-task/scripts/gtask.py` exists), what it stores, When forms, the three outcomes, `python3` on the app's PATH needs google-auth.
- [x] **Step 2:** version 1.15.0; `claude plugin validate .` passes; suite green.
- [x] **Step 3:** commit `1.15.0: Task button in the Control Room row`.

### Task 4: Verify

- [x] Full suite `N/N`; `claude plugin validate .`; the diff holds none of the banned punctuation; adversarial review of the branch; control-room README note written to the shared notes folder.
