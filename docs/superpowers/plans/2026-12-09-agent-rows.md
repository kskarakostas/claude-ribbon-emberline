# Subagent Rows Implementation Plan (release 2 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One row per running subagent under the bar: its task, model, current tool, time, and whether it waits for an approval.

**Architecture:** Who runs, and what shows, is decided by pure functions in `hooks/agents.ts`. A new pure `hooks/flights.ts` tracks each subagent's calls in flight, so an approval is tied to its own call. A new pure `hooks/agents-art.ts` draws the rows as one image. `hooks/register.tsx` feeds them from engine events and places the image.

**Tech Stack:** TypeScript Claude Code mod (`claude-code` engine API), JSX UI (`Box`, `Text`, `Svg`), tests with `claude-code/testing` run by `claude plugin test .`.

**Spec:** `docs/superpowers/specs/2026-12-09-dotted-bar-and-agent-rows-design.md`, section "Release 2". Starts after release 1 (`2026-12-09-dotted-bar.md`) has passed its live check.

## Global Constraints

- Branch `agent-rows`, off release 1. `.git` is read-only in the sandbox: run `git commit` outside it. Commit messages carry no attribution lines.
- Rows show only when `e.surface === 'desktop'`, `columns >= WIDE_AT` (78) and a subagent runs. At most three, then one line for the rest.
- Rows are 22 px tall and 3 px apart, in one Svg that is not interactive and embeds no font.
- Colours from `hooks/cache-art.ts`: running `ACCENT`, approval `WARN`, failed `ERROR`, stopped `MUTED`, done `USAGE_SCALE.green`.
- A hook on a tool call or a permission passes it through unchanged and never throws because of the rows.
- The Running panel keeps each subagent's original start time and totals.
- No em or en dashes and no middle dot in prose (README, comments). The UI's existing drawn separators stay.
- Tests register every mock before `$.session.start` (later is an error), and answer an engine call as `{ value: ... }`. With no mock, `$.agent.list` rejects.
- Run `claude plugin test .` (about 35 s; network denials in its output are harmless) and `claude plugin validate .` (41 TS items today; add none).

## Review Focus

1. Twelve subagents at once: three rows and `9 more`. (Task 2)
2. A 200-character description, or one with `<` or `&`: clipped and valid. (Task 2)
3. `$.agent.list()` failing: nothing is ended, and the rows stay as they are. (Task 4)
4. A plugin reload while a prompt is open: the row cannot stay amber past the end of that subagent's turn. (Task 3)
5. A subagent spawned with no `agentId` (a workflow's remote one): its row reads `Starting`, then goes on a tick. (Task 4)

---

### Task 1: Which subagents show

**Files:**
- Modify: `types/index.d.ts` (`AgentStatus`, `AgentRun`)
- Modify: `hooks/agents.ts`
- Modify: `hooks/register.tsx` (`agent.spawn` and `turn.complete` use the new functions; the Running panel's mark)
- Test: `tests/agents.test.ts`

**Interfaces:**
- Produces:
  - `AgentStatus` gains `'stopped'`. `AgentRun` gains `tool?: string`, `isWaiting?: boolean`, `runAt?: number`.
  - `startRun(list: readonly AgentRun[], run: { id: string; description: string; model: string }, now: number): AgentRun[]`: a new or resumed subagent, running, with `runAt: now` and no `tool`, `isWaiting` or `endedAt`. A resumed one keeps `startedAt`, `tokens`, `costUsd` and its first description. At most 100 kept, as today.
  - `endRun(list: readonly AgentRun[], id: string, reason: 'answer' | 'aborted' | 'refusal' | 'error', now: number): AgentRun[]`: `answer` is `done`, `aborted` is `stopped`, the rest `failed`; clears `isWaiting`.
  - `reconcile(list: readonly AgentRun[], live: readonly { id: string; status: string }[], now: number): AgentRun[]`: each running one whose run began at least 30 s ago and that `live` does not hold as `pending`, `running` or `waiting` ends: `failed` if `live` says so, `stopped` if `killed`, else `done`.
  - `rowsOf(list: readonly AgentRun[]): AgentRun[]`: what the rows show, in order; empty when none runs.

- [x] **Step 1: Write the failing tests** in `tests/agents.test.ts`:
  - `rows: the running ones, in order`: waiting, running, failed, stopped, done; newest `runAt` first within each.
  - `rows: a finished one stays while one that began before it ended still runs`: A begins at 10 and runs, B began at 20 and ended at 30: both show. With A begun at 40: only A.
  - `rows: none when none runs`.
  - `a resumed subagent begins again on the rows`: A, B and C start at 0 and end by 100; A resumed at 1_000 gives `rowsOf` A alone, with `runAt` 1_000 and `startedAt` 0.
  - `a list stored by an older version has no run time`: with `runAt` missing, `startedAt` stands in.
  - `endRun names the end`: the four reasons give `done`, `stopped`, `failed`, `failed`.
  - `reconcile ends what the engine no longer runs`: missing or `completed` or `idle` gives `done`; `failed` gives `failed`; `killed` gives `stopped`; `waiting` stays running; one begun under 30 s ago stays running; an already ended one is unchanged.
  - Band level: `an interrupted subagent shows as stopped`: `turn.complete` with reason `aborted` gives the panel a `✗` in `MUTED`.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.** Read `runAt ?? startedAt` everywhere the rows need a start.

- [x] **Step 4: Run the tests.** All pass, `a resumed agent keeps its tokens and start time` among them.

- [x] **Step 5: Commit** "Subagents: which ones a row would show, and how each run ended".

---

### Task 2: Draw the rows

**Files:**
- Create: `hooks/agents-art.ts`
- Test: `tests/agents-art.test.ts` (new)

**Interfaces:**
- Consumes: `AgentRun` (Task 1); `textPx(text, size)` and `esc` from `hooks/plan-art.ts`; `svgDoc` and colours from `hooks/cache-art.ts`; `fmtSpan` from `hooks/running.ts`.
- Produces:
  - `MAX_ROWS = 3`, `ROW_H = 22`, `ROW_GAP = 3`
  - `modelName(id: string): string`
  - `stateWord(run: AgentRun): string`
  - `agentRowsSvg(rows: readonly AgentRun[], widthPx: number, now: number): { source: string; w: number; h: number; alt: string }`

Each row is `<rect class="row">` then its dot and texts; the last line, when there are more than three, is `<rect class="rest">` and its text.

- [x] **Step 1: Write the failing tests.**
  - `a model reads as its name`: `claude-opus-5-5` gives `Opus 5.5`; `claude-opus-5` gives `Opus 5`; `claude-haiku-4-5-20251001` gives `Haiku 4.5`; `my-model` stays.
  - `a state reads as a word`: running with no tool `Starting`; running with `Bash` `Bash`; with `mcp__dd72da63__getJiraIssue` `getJiraIssue`; waiting `Needs approval`; then `Failed`, `Stopped`, `Done`.
  - `one row per subagent up to three, then the rest`: three give three `class="row"` and no `class="rest"`; twelve give three and `9 more`; five of which two hidden ones are done give `2 more, 2 finished`.
  - `the height follows the rows`: one row is 22, three are 72, four or more are 97.
  - `each state has its colour`: the five colours of the Global Constraints, each in its row.
  - `a long description is clipped and markup is escaped`: 200 characters end in `…`; `a <b> & c` appears as `a &lt;b&gt; &amp; c`.
  - `the time runs from this run, and stops when it ends`: `runAt` 0, `now` 120_000 gives `2m`; with `endedAt` 60_000 it gives `1m`.
  - `it embeds no font`: no `@font-face`, no `data:`.
  - `the alt reads the rows out`: starts `Subagents: Review the diff, Opus 5.5, Bash, 2m`.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.** Dot, description, model and state word from the left, 12 px apart by `textPx(text, 12)`; the time ends 12 px from the right. The description takes what is left and is clipped with `…`. Move `shortName` in `hooks/running.ts` to an export rather than copy it.

- [x] **Step 4: Run the tests.** All pass.

- [x] **Step 5: Commit** "Subagent rows: the drawing".

---

### Task 3: The current tool and the approval

Amended 2026-12-10: the approval comes from Claude Code's notification and not from a `classic.PermissionRequest` hook, which changes how the engine treats prompts (see the spec). `session.state` was considered too, and 2.1.327 does not have it.

**Files:**
- Create: `hooks/flights.ts`
- Modify: `hooks/register.tsx` (`tool.call`, `turn.complete`; new `tool.run` and `classic.Notification` handlers)
- Test: `tests/agents.test.ts`

**Interfaces:**
- Consumes: `AgentRun.tool` and `isWaiting` (Task 1).
- Produces, in `hooks/flights.ts`: `newFlights()` returning
  - `start(callId: string, agentId: string | undefined, tool: string): void`; no `agentId` is the main session
  - `allow(callId: string): void`: the call was allowed, so it is no longer held.
  - `end(callId: string): void`
  - `clear(agentId: string): void`
  - `prompt(): string[]`: a permission prompt waits. Marks every held call of a subagent as asking and returns those subagents' ids, each once; marks none while the main session has a held call.
  - `toolOf(agentId: string): string | undefined`: the tool this subagent last started, until `clear`.
  - `isAsking(agentId: string): boolean`: one of its calls is marked.

- [x] **Step 1: Write the failing tests.** On `newFlights` alone:
  - `a prompt marks a subagent whose call is held`, and not one whose call was allowed, ended or never began.
  - `a call the main session holds takes the prompt for itself`: none marked; once that call is allowed or ends, the next `prompt` marks.
  - `allowing or ending the marked call ends it`, and an allowed call leaves another marked call of the same subagent asking.
  - `two held subagents are both marked, and each stops on its own`.
  - `clear` empties one subagent's calls and not another's; `toolOf` is the last started, even after its call ends.

  Band level, with a spawned `a1`:
  - `a subagent's call names its tool`, and it stays after the call ends; of two parallel calls the later one's name stands.
  - `an approval shows and goes when the call is allowed`: a held call and a `classic.Notification` of type `permission_prompt` set `isWaiting`; the call's `tool.run` clears it.
  - `an approval goes when the call is refused`.
  - `another notification raises nothing`: type `idle_prompt`.
  - `a prompt of the main session's raises nothing`.
  - `the end of its turn clears an approval`: with none in flight after a reload (set `isWaiting` in the stored list), `turn.complete` clears it.
  - `an unknown subagent changes nothing`.
  - `the calls pass through`: each handler returns what `next` returned, and a `tool.call` whose `next` rejects rejects with the same error and ends its flight.

  Read the atoms through the Running panel or a stored-list helper like `seedPlan` in `tests/regressions.test.ts`.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.** In `tool.call`, every call starts a flight under `e.tool_use_id` (a counter of its own where absent) and ends it in a `finally`; a counted subagent's sets `tool` once at its start. `isWaiting` is written only when it changes. `classic.Notification` marks and passes on. Each piece of bookkeeping sits in its own `try`.

- [x] **Step 4: Run the tests.** All pass; `validate` lists no new item.

- [x] **Step 5: Commit** "Subagents: the tool each one uses and the approval it waits for".

---

### Task 4: The rows on the band

**Files:**
- Modify: `hooks/register.tsx` (the AbovePrompt render, the 30 s tick, `turn.complete`)
- Test: `tests/regressions.test.ts`, `tests/agents.test.ts`

**Interfaces:**
- Consumes: `rowsOf`, `reconcile` (Task 1); `agentRowsSvg` (Task 2); `isWaiting` (Task 3); `planBarSvg`'s `isAsking` option (release 1).
- Produces: the element key `agent-rows`.

- [x] **Step 1: Write and update the tests.** New:
  - `a running subagent has a row on a wide desktop band, and the label drops its count`: at 120 cells `agent-rows` exists with the description in its `alt`, and no text matches `/1 agent/`.
  - `where no rows show, the count stays`: at 60 cells on the desktop, and on the terminal and the mobile app at 120: no `agent-rows`, and `/1 agent/` is there.
  - `the rows go when the last subagent ends`.
  - `the rows come under the title row, and first with no list`: compare the order of `plan-title-row`, `agent-rows` and the running label.
  - `the rows show before the first reply too`: with no usage reading yet.
  - `an approval turns the bar amber`: with a list open and `a1` waiting, the bar's source contains `WARN`.
  - `a subagent that waits on its own work still runs`: with `on('agent.list')` answering `a1` as `waiting`, its `turn.complete` keeps `Act 1·0`.
  - `one that never reports its end goes on a tick`: with `agent.list` answering none, 60 s of clock gives `Act 0·0` and no rows.
  - `a failed list ends nothing`: with `agent.list` rejecting, 60 s of clock keeps `Act 1·0`.
  - `the ribbon row is unchanged by the rows`.

  Updated to 60 cells, where the count still shows: `a subagent call stays off the upper row; the agent count covers it` and `running subagents show on the upper row and leave when they end`.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.** The rows' width is `(columns - 2) * DRAWN_PX`. With a list: plan rows, then subagent rows; without one: subagent rows, then the running label. Both `return`s of the render place them. On the tick, only while one runs, in a `try` of its own: `$.agent.list()`, then `reconcile`; a rejection skips it. In `turn.complete`, one the list calls `waiting` keeps running.

- [x] **Step 4: Run the tests.** All pass; `validate` still lists 41.

- [x] **Step 5: Commit** "Subagent rows on the band, and an amber bar while one waits for an approval".

---

### Task 5: Release 1.11.0

**Files:**
- Modify: `.claude-plugin/plugin.json`, `README.md`, `docs/superpowers/plans/2026-12-09-agent-rows.md` (ticks)

- [ ] **Step 1: Version** `1.11.0`.

- [ ] **Step 2: README**, "The upper row": the rows, where they show, their order and colours, and the amber bar; the count remains where they do not show. "On request": a subagent waiting on its own background work counts as running on the Act button.

- [ ] **Step 3: Run** `claude plugin test .` (all pass) and `claude plugin validate .` (41).

- [ ] **Step 4: Commit** "Subagent rows docs, version 1.11.0".

- [ ] **Step 5: Live check on the desktop, by K. S. Karakostas,** with four or more subagents running:
  1. Do the rows flicker as tools change? If so, tool names update at most once a second.
  2. Is the ribbon still in view with the card open? If not, show two rows.
  3. Does amber come on when a real approval prompt has waited six seconds, and go off when it is answered?
  4. Does a call that auto mode allows by itself leave the row blue?
