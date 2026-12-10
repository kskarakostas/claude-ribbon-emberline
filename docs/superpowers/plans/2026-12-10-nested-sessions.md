# Nested Sessions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A nested session that works, or waits for the person, shows on its parent's ribbon: a row, a third number on the Act button, and a section in its panel.

**Architecture:** A new pure `hooks/nested.ts` turns the app's session list into what shows, and into rows. `hooks/agents-art.ts` learns to draw those rows. `hooks/register.tsx` asks the app on a timer, keeps the answer in an atom, and places it.

**Tech Stack:** TypeScript Claude Code mod (`claude-code` engine API), JSX UI (`Box`, `Text`, `Svg`), tests with `claude-code/testing` run by `claude plugin test .`.

**Spec:** `docs/superpowers/specs/2026-12-10-nested-sessions-design.md`

## Global Constraints

- Branch `nested-sessions`, in the worktree `.worktrees/dotted-bar`. Never edit the main checkout: every live session loads it. Never `git stash`.
- `.git` is read-only in the sandbox: run `git commit` outside it. One plain line per commit, no attribution.
- The call is exactly `$.mcp.call('ccd_session_mgmt', 'list_sessions', { linked: true, limit: 100 })`. No other tool of the app is ever called.
- Without `CLAUDE_CODE_HOST_SESSION_ID` (read with `$.env.get`), the app is never asked.
- Rows show only when `e.surface === 'desktop'` and the band is wide (78 cells), at most three with subagents and nested sessions together.
- Words: `Session` in the model's place, `Working`, `Needs you`, panel heading `Nested sessions`. Colours from `hooks/cache-art.ts`: working `ACCENT`, waiting `WARN`.
- Never throws, and never holds up a tick, a turn or a session's start: the poll is not awaited by any of them.
- With no nested session, every drawing is byte for byte what 1.11.0 draws.
- No em or en dashes and no middle dot in prose (README, comments). The UI's existing drawn separators stay.
- Tests register every mock before `$.session.start`, and answer an engine call as `{ value: ... }`.
- Run `claude plugin test .` (552 pass today, about 35 s) and `claude plugin validate .` (41 TS items today; add none).

## Review Focus

1. The app's answer is not a list (an error text, an empty block, `isError: true`): rows stay, then go after 60 s; nothing throws. (Tasks 2 and 4)
2. An app that never answers: each poll is given up after 2 s, its late answer is ignored, and a tick's keep-warm ping still goes. (Task 4)
3. A child session's own ribbon: its list holds its parent and siblings, and none of them shows. (Task 2)
4. A title with `<`, `&`, a line break or 200 letters: clipped and valid. (Task 3)
5. Nested sessions and subagents at once, more than three: whatever waits is among the three shown. (Task 2)

---

### Task 1: Prove that a mod can ask the app

Done by the main session, not a subagent: it needs a live desktop session. Nothing of it is kept.

- [x] **Step 1: Write a throwaway mod** where the `plugin-authoring` skill says a mod made in this session goes. Its `session.start` hook, and a `/nested-probe` command, read `$.env.get('CLAUDE_CODE_HOST_SESSION_ID')`, make the call of the Global Constraints, and log the id, the time taken, `isError` and the first 300 characters with `$.ui.log`.

- [x] **Step 2: Run it** and read the log. If only Kostas can load it, ask him for that one step.
  Pass: the id is this session's (`local_5d0f9ccf-ef7b-479e-ad2e-67e7122621b4`), the answer parses as a JSON array, no permission prompt comes, no row joins the transcript, and it takes under 500 ms.

- [x] **Step 3: Record the answer's shape and time** in the SDD ledger, and remove the probe.
  Any fail but the time: **stop and tell Kostas.** Over 500 ms: poll at 60 and 20 seconds instead of 30 and 10, and say so.

---

### Task 2: Which nested sessions show

**Files:**
- Create: `hooks/nested.ts`
- Modify: `types/index.d.ts`
- Test: `tests/nested.test.ts` (new)

**Interfaces:**
- Consumes: `rowsOf(list: readonly AgentRun[]): AgentRun[]` and `runAtOf(a: AgentRun): number` from `hooks/agents.ts`.
- Produces:
  - In `types/index.d.ts`: `NestedRun = { id: string; title: string; isWaiting: boolean; seenAt: number }`; `AgentRun` gains `isSession?: true`; `PluginState.emberline` gains `nested: NestedRun[]`.
  - `sessionsIn(content: readonly { type: string; text?: string }[]): readonly unknown[] | null`: the array in the first text block; empty for the app's own `No other sessions found.`, which it answers in place of an empty list; else null.
  - `nestedFrom(sessions: readonly unknown[], me: string, held: readonly NestedRun[], now: number): NestedRun[]`: those that show, the waiting first, then the newest `seenAt`. An entry held already keeps its `seenAt`, also when it goes from working to waiting.
  - `sameNested(a: readonly NestedRun[], b: readonly NestedRun[]): boolean`: so that an unchanged list is not written.
  - `allRows(crew: readonly AgentRun[], nested: readonly NestedRun[]): AgentRun[]`: `rowsOf(crew)` with one running `isSession` entry per nested session (`description` its title, `model: 'Session'`, `startedAt` and `runAt` its `seenAt`). Waiting, running, then ended; the newest first within the first two, and the ended keep the order of `rowsOf`.

- [x] **Step 1: Write the failing tests** in `tests/nested.test.ts`, on entries shaped as the app's: `{ sessionId, title, isRunning, state, nestedUnder, startedBy, sideChat }`.
  - `a nested session that works or waits shows`: with `me` `'p'`, of five under `p` with states `working`, `needs_input`, `idle`, `unread`, `failed`, the result is the second (`isWaiting: true`), then the first.
  - `only those directly under this session`: one nested under `q`, one with no parent, and the parent of `p` itself give `[]`.
  - `startedBy stands in where the app cannot say what nests where` (neither `nestedUnder` nor `state`); `nestedUnder: 'q'` with `startedBy: 'p'` gives `[]`, and so does a `state` with no `nestedUnder`, one moved to the top level.
  - `a side chat does not count`: `sideChat: true` gives `[]`.
  - `with no state, isRunning stands in`: `true` works, `false` gives `[]`.
  - `the time counts from when it was first seen`: held at `seenAt: 100`, polled at 900 as waiting: 100. Dropped by a poll at 900, back at 950: 950.
  - `an entry of another shape is passed over`: `null`, `7`, `{}` and one with no `sessionId` beside a good one give the good one. One with no title reads `Untitled session`.
  - `the list is read from the first text block`: `[{ type: 'text', text: '[]' }]` gives `[]`, as does the text `No other sessions found.`; `'oops'`, `'{}'`, no blocks, and an image block alone give null.
  - `what waits comes first, whoever it is`: `allRows` of two running subagents, a waiting one, a working session and a waiting one: the two waiting lead, and all five are there.
  - `a nested session shows with no subagent running`: `allRows([], [one])` has one entry.
  - `without nested sessions the rows are the subagents'`: equal to `rowsOf(crew)`.

- [x] **Step 2: Run them to see them fail.** Run: `claude plugin test .` Expected: the new file fails to load, `../hooks/nested` missing.

- [x] **Step 3: Implement.**

- [x] **Step 4: Run the tests.** All pass; `claude plugin validate .` still reads 41.

- [x] **Step 5: Commit** "Nested sessions: which ones show, and in what order".

---

### Task 3: Draw their rows

**Files:**
- Modify: `hooks/agents-art.ts` (`stateWord`, the alt of `agentRowsSvg`)
- Test: `tests/agents-art.test.ts`

**Interfaces:**
- Consumes: `AgentRun.isSession` (Task 2).
- Produces: `agentRowsSvg` keeps its signature. Its alt starts `Running: ` in place of `Subagents: ` when any row, hidden ones too, is a session.

- [x] **Step 1: Write the failing tests.**
  - `a session reads as working or needing you`: `stateWord` of a running `isSession` run gives `Working`, with `isWaiting: true` `Needs you`.
  - `a session's row names itself one`: the source holds its title, `>Session<` and `>Working<`, and the row's fill is `ACCENT`; waiting, `WARN`.
  - `a session's title is clipped and escaped`: 200 letters end in `…`; `a <b> & c` is escaped; a line break becomes a space.
  - `the alt says what runs`: a session among the rows, or only among the hidden ones, starts it `Running: `; subagents alone, `Subagents: `.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.**

- [x] **Step 4: Run the tests.** All pass, the old `agents-art` ones unchanged.

- [x] **Step 5: Commit** "Nested sessions: their rows".

---

### Task 4: Ask the app, and place what it says

**Files:**
- Modify: `hooks/register.tsx` (atom, poll, `session.start`, the `AbovePrompt` render, the Pane render, the `agents-panel` description)
- Test: `tests/nested.test.ts`

**Interfaces:**
- Consumes: Task 2's functions; `inTime($, call)` (2 s) in `register.tsx`.
- Produces: the atom `nested`; `NESTED_TICK_MS = 10_000`, `NESTED_IDLE_MS = 30_000`, `NESTED_LOST_MS = 60_000`.

How it behaves:
- The poll's state (the host id, the ticks since the last try, the last good answer's time) starts afresh on a reload. The last good answer's time starts as the session start's.
- `session.start` reads the host id and, with one, polls once and starts `$.clock.every(NESTED_TICK_MS, ...)`. Nothing awaits either.
- A tick polls when `nested` is not empty or `NESTED_IDLE_MS` worth of ticks have passed since the last try. `inTime` ends each poll within 2 s, so two never overlap.
- A good answer (not `isError`, and `sessionsIn` not null) writes `nested` only when `sameNested` says it changed. Any other leaves it, and clears it once the last good answer is `NESTED_LOST_MS` old.
- Render: `agentRuns` is `allRows(crew, nested)` under today's conditions; `isActive` and the Act button's dimming count nested sessions too; `isAsking` is also true when one waits.

- [x] **Step 1: Write the failing tests** in `tests/nested.test.ts`, with `on('mcp.call', ...)` counting calls and `mock.env(on, { HOME: '/home/k', CLAUDE_CODE_HOST_SESSION_ID: 'local_p' })`. Start from the `start` helper of `tests/agents.test.ts`.
  - `a nested session shows on the ribbon`: one working. The button reads `Act 0·0·1` and is not dimmed, and the band has a Svg whose alt holds its title and `Working`.
  - `the call asks for this session's family only`: server, tool and args are exactly those of the Global Constraints.
  - `no nested session, no third number`: the button reads `Act 0·0`, dimmed, and there is no `agent-rows` Box.
  - `outside the app it never asks`: without the variable, 0 calls after 5 minutes.
  - `it asks every 30 seconds, and every 10 while one shows`: with none, 3 calls at 60 s (0, 30, 60). With one from the start, 7.
  - `it goes when the session finishes`: working, then `idle` in the next answer: no row, and the button reads `Act 0·0`.
  - `a failed answer keeps the rows, and a minute of them drops them`: a rejection, `isError: true` and the text `oops`, each in turn: the row is there at 30 s, gone by 70 s.
  - `a late answer is ignored`: a call that answers after 5 s, with a working session, leaves no row.
  - `a hung app holds up nothing`: with a call that never settles, `$.session.start` resolves, the band draws, a second call comes at 30 s, and a due keep-warm ping still goes.
  - `one that waits turns the bar amber`: with a list open and `needs_input`, the bar's pill reads with `?` before its number.
  - `the panel lists them`: `Nested sessions`, the title, and `needs you` for one that waits; with none, no such heading.
  - `an unchanged answer writes nothing`: over three polls of the same list, the atom is written once.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.** The panel's section goes between `Subagents` and `Background tasks`, its lines in their form: mark `▸` (`WARN` when it waits, else `ACCENT`), title, then `working` or `needs you` and the time. The empty text becomes `No subagents, nested sessions or background tasks yet.`; the command's description, `Show or hide the Running panel: subagents, nested sessions and background tasks`.

- [x] **Step 4: Run the tests** on both engines: `claude plugin test .`, then the same with `/home/kara/.config/Claude/claude-code/2.1.335/e72c0f72b1e3/claude`. All pass on each; validate reads 41.

- [x] **Step 5: Commit** "Nested sessions on the ribbon, its Act button and its panel".

---

### Task 5: Docs, version, live check

**Files:**
- Modify: `README.md`, `.claude-plugin/plugin.json` (`1.12.0`)

- [x] **Step 1: README.** A bullet `Nested sessions.` after `Approval.`: what shows and when, the two words, the shared limit of three, direct children only, desktop only, up to 30 seconds late, nothing sent to a model. The Act bullet gains the third number and the panel's section; the twinkle bullet, nested sessions. Every sentence is checked against the code.

- [x] **Step 2: Set the version** to `1.12.0`.

- [x] **Step 3: Run the tests and validate** as in Task 4, Step 4.

- [x] **Step 4: Commit** "1.12.0: nested sessions on the ribbon".

- [ ] **Step 5: Live check, by Kostas** after he merges and runs `/reload-plugins`, in a session with nested ones:
  1. Start work in a nested session: a row, and a third number, within 30 seconds.
  2. Let it ask for an approval: `Needs you`, row and bar amber.
  3. Let it finish: the row and the number go within about 10 seconds.
  4. The app feels no slower with many sessions open.
