# Nested Progress Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A nested session's row fills to the share of its steps done, and names its current step and last tool.

**Architecture:** Every nested session's own Emberline saves a small progress entry to `$.store`, which all sessions of the machine share; the parent's reads it when it polls. A new pure `hooks/progress.ts` makes, checks and words an entry. `hooks/agents-art.ts` draws it; `hooks/register.tsx` saves and reads it on the timer that release 1.12.0 added.

**Tech Stack:** TypeScript Claude Code mod (`claude-code` engine API), JSX UI (`Box`, `Text`, `Svg`), tests with `claude-code/testing` run by `claude plugin test .`.

**Spec:** `docs/superpowers/specs/2026-12-10-nested-progress-design.md`

## Global Constraints

- Branch `nested-progress`, in the worktree `.worktrees/dotted-bar`. Never edit the main checkout: every live session loads it. Never `git stash`.
- The sandbox blocks writes in this worktree: run tests, edits by script and commits outside it. One plain line per commit, no attribution.
- The app is asked two things only, both read-only: `list_sessions` as today, and `$.mcp.call('ccd_session_mgmt', 'get_session', { session_id: 'self' })`.
- Store keys: `progress:<the app's session id>`. A session writes its own key only, at most every 10 seconds, only when the entry changed, and only while the app says it is nested.
- Never throws, and never holds up a tick, a turn, a tool call or a session's start. Every store call goes through `inTime` (2 s).
- The last tool is the main session's (no `agentId`); the app's own `mcp__ccd_` tools never count.
- Colours from `hooks/cache-art.ts`: working `ACCENT`, waiting `WARN`, the grey words `MUTED`.
- No em or en dashes and no middle dot in prose (README, comments). The UI's existing drawn separators stay.
- Tests register every mock before `$.session.start`, and answer an engine call as `{ value: ... }`.
- Run `claude plugin test .` (590 pass today, about 35 s) and `claude plugin validate .` (41 TS items today; add none).

## Review Focus

1. A store entry from another version, or damaged: no progress shown, the row as in 1.12.0, nothing thrown. (Task 2)
2. A store that hangs or refuses: rows stay as they are, the next tick tries again, and a keep-warm ping still goes. (Task 4)
3. A long label, markup in a label, 100 steps, or a band of 78 cells: nothing meets the time, and the drawing is valid. (Task 3)
4. A list that finishes, is wrapped up or cleared: `8/8` and a full row, then no fill; never a bar stuck at its last step. (Tasks 2 and 4)
5. A session that is not nested, or runs in a terminal: it never writes a progress entry. (Task 4)

---

### Task 1: Measure the store, and ask the app about oneself

Done by the main session, not a subagent: it needs a live desktop session. Nothing of it is kept.

- [x] **Step 1: Write a throwaway mod** as in the 2026-12-10 nested sessions plan, Task 1. On load it fills its own store with 10 KB, times 30 `$.store.set` calls of one key and 30 `$.store.get` calls, makes the `get_session` call, and writes times, the answer's block types and its first 300 characters to a file in the scratchpad.

- [x] **Step 2: Read the result.** Pass: the median `set` is under 50 ms and none over 500 ms; the `get_session` answer's first text block parses as a JSON object whose `sessionId` is this session's; no permission prompt.

- [x] **Step 3: Record it** in the SDD ledger, and remove the mod and its store file.
  A slow store: save every 30 seconds instead, and say so. A `get_session` that fails: **stop and tell Kostas.**

---

### Task 2: The progress entry

**Files:**
- Create: `hooks/progress.ts`
- Modify: `types/index.d.ts`, `hooks/nested.ts` (`sameNested`, the rows of `allRows`)
- Test: `tests/progress.test.ts` (new), `tests/nested.test.ts`

**Interfaces:**
- Consumes: `isShown`, `doneOf`, `currentOf` from `hooks/plan.ts`; `shortName` and `fmtSpan` from `hooks/running.ts`.
- Produces:
  - In `types/index.d.ts`: `Progress = { tool?: string; list?: { done: number; total: number; step: number; label?: string } }`. `NestedRun` and `AgentRun` gain `progress?: Progress`.
  - `progressKey(id: string): string`
  - `progressOf(plan: Plan | null, tool: string | undefined, now: number): Progress`: `list` while the plan `isShown`. `step` is the current step's position from 1; on a finished list, `total`, with no label. Absent fields are left out, not `undefined`.
  - `parseProgress(value: unknown): Progress | undefined`: a saved entry, its `at` dropped. Undefined when it is no object. A `tool` or `label` that is no non-empty string is dropped; a `list` is dropped unless its three numbers are integers with `1 <= step <= total` and `0 <= done <= total`.
  - `sameProgress(a: Progress | undefined, b: Progress | undefined): boolean`
  - `stepText(p: Progress | undefined): string`: `4/8 Evaluation`, `4/8` with no label, empty with no list.
  - `shareOf(p: Progress | undefined): number`: done over total, 0 with no list.
  - `isNestedIn(content: readonly { type: string; text?: string }[]): boolean | null`: from a `get_session` answer. `nestedUnder` a string: true. Else a `state`: false, as it stands at the top level. Else a `parentSessionId` string with `detached` not true. Null when it is no JSON object.
  - `panelWords(n: NestedRun, now: number): string`: `working · Bash · 20s`, `4/8 Evaluation · Bash · 20s`, `needs you · 4/8 Evaluation · 20s`, each part left out where it is not there. The tool shows through `shortName`.

- [x] **Step 1: Write the failing tests.** In `tests/progress.test.ts`:
  - `progress is the list's, while it shows`: 8 steps, 3 completed, the fourth in progress with label `Evaluation`, tool `Bash`: `{ tool: 'Bash', list: { done: 3, total: 8, step: 4, label: 'Evaluation' } }`.
  - `with no list, the tool alone`, and with neither, `{}`.
  - `a finished list is full, and goes when it no longer shows`: all 8 done, finished at 1_000: at 1_000 `{ list: { done: 8, total: 8, step: 8 } }`, at `1_000 + FINISH_SHOW_MS` `{}`.
  - `a saved entry reads back`: each of the above through `JSON.parse(JSON.stringify({ ...p, at: 5 }))`.
  - `an entry of another shape is dropped`: `null`, `7`, `'x'`, `[]` give undefined or `{}`; `step: 9` of 8, `total: 0`, `done: -1`, `done: 1.5`, `step: '4'` each leave the tool and drop the list.
  - `the step reads as words` and `the share is done over total`: the cases in the Interfaces.
  - `whether this session is nested`: the four cases in the Interfaces, and text `oops`, `[]`, no blocks: null.
  - `the panel's words`: the three examples, and `working · 20s` with no progress.

  In `tests/nested.test.ts`: `a changed progress is a changed list` (`sameNested`), and `a row carries its session's progress` (`allRows`).

- [x] **Step 2: Run them to see them fail.** Expected: `tests/progress.test.ts` fails to load.

- [x] **Step 3: Implement.**

- [x] **Step 4: Run the tests.** All pass; validate reads 41.

- [x] **Step 5: Commit** "Nested progress: what a session saves, and how it reads".

---

### Task 3: Draw it

**Files:**
- Modify: `hooks/agents-art.ts`
- Test: `tests/agents-art.test.ts`

**Interfaces:**
- Consumes: `AgentRun.progress`, `stepText`, `shareOf`, `shortName`.
- Produces: `ROWS_FOOT = 8`; `agentRowsSvg` keeps its signature, and its height gains `ROWS_FOOT`.

A session's row reads, after its title, up to three words: grey, in colour, grey.

| | first | in colour | last |
|---|---|---|---|
| a list, working | | `4/8 Evaluation` | `Bash` |
| a list, waiting | | `Needs you` | `4/8 Evaluation` |
| no list, working | `Session` | `Working` | `Bash` |
| no list, waiting | `Session` | `Needs you` | |

The fill is `<rect class="fill">` right after the row's own, from its left edge, `shareOf` of its width, same colour, height and corners, opacity `FILL_TINT = 0.22`; none at a share of 0. The last word is class `tail`. The room left after the title's own goes to the first word, then the coloured one, then the last, each clipped. A subagent's row keeps its words and has no fill.

- [x] **Step 1: Write the failing tests.**
  - `a session's row fills to the share of its steps done`: 3 of 8 on 800 px: one `fill` rect, width 300, `ACCENT`; waiting, `WARN`; 0 of 8, none; 8 of 8, width 800.
  - `a session's words`: the four rows of the table, as the `model`, `state` and `tail` texts; with `mcp__x__getIssue` the last word is `getIssue`.
  - `a subagent's row has no fill and no last word`, with `progress` set by mistake too.
  - `a session's words never meet the time`: labels of 1, 40 and 200 letters, 100 steps, at 300, 600 and 900 px.
  - `a label's markup is escaped`.
  - `the alt reads the step out`: `Running: Library: fix the branch, 4/8 Evaluation, Bash, 52s`.
  - `the rows leave room under them`: the height is the rows' plus `ROWS_FOOT`. Update `the height follows the rows`.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.**

- [x] **Step 4: Run the tests.** All pass.

- [x] **Step 5: Commit** "Nested progress: rows that fill up, and room under them".

---

### Task 4: Save it and read it

**Files:**
- Modify: `hooks/register.tsx`
- Test: `tests/nested.test.ts`, `tests/warm.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3; `pollNested`, `tickNested`, `NestedPoll`, `inTime` in `register.tsx`.

How it behaves:
- `NestedPoll` gains `isNested: boolean` (false at first) and `saved?: string`, the JSON of the last entry saved.
- A poll asks `list_sessions` and `get_session` at the same time. A null from `isNestedIn` leaves `isNested` as it is.
- For each session that shows, the poll reads `progressKey(id)`. A read that fails or is late keeps the progress it held; a key that is not set means none.
- The last tool is a variable in `register`, set by the `tool.call` hook as a call starts.
- Every tick, after its poll if any, saves `{ ...progressOf(plan, tool, now), at: now }` when `isNested` and its JSON without `at` differs from `saved`. Only a save that landed sets `saved`.
- At `session.start`, in the app, entries whose `at` is missing or over a day old are deleted. Not awaited.
- The panel's line uses `panelWords`.

- [x] **Step 1: Write the failing tests.** The `start` helper of `tests/nested.test.ts` gets a store of its own in place of `mock.store`: a Map behind `store.get`, `store.set`, `store.delete` and `store.keys`, that counts sets and can hang or refuse. Its `mcp.call` mock answers by `e.tool`, and the 1.12.0 tests count `list_sessions` alone.
  - `the call asks for this session's family only` becomes: the two calls of the Global Constraints, no other.
  - `a nested session saves its progress`: after a list of two steps and a `Bash` call, the entry under `progress:local_p` within 10 s is `{ tool: 'Bash', list: { done: 0, total: 2, step: 1 }, at: ... }`.
  - `an unchanged entry is saved once`: over 60 s, one set.
  - `one that is not nested saves nothing`: 0 sets over 5 minutes, and 0 outside the app.
  - `a subagent's tool and the app's own do not count`.
  - `a list that is wrapped up leaves the entry`: after `wrap_up` and 40 s, it has no `list`.
  - `the parent's row shows what its session saved`: the store holds `progress:a`; the row's alt has `4/8 Evaluation`, and the drawing a `fill`. The entry changes; the next poll shows it.
  - `a store that fails keeps the progress it held`, for a refusal and a hang.
  - `a save that fails is tried again`.
  - `old entries go when a session starts`: one of two days ago and one with no `at` go; one of an hour ago, and `pingLog`, stay.
  - In `tests/warm.test.ts`, `a store that never answers for progress does not hold up a ping`.

- [x] **Step 2: Run them to see them fail.**

- [x] **Step 3: Implement.**

- [x] **Step 4: Run the tests** on both engines: `claude plugin test .`, then the same with `/home/kara/.config/Claude/claude-code/2.1.335/e72c0f72b1e3/claude`. All pass on each; validate reads 41.

- [x] **Step 5: Commit** "Nested progress: each session saves its own, and its parent shows it".

---

### Task 5: Docs, version, live check

**Files:**
- Modify: `README.md`, `.claude-plugin/plugin.json` (`1.13.0`)

- [x] **Step 1: README.** The `Nested sessions.` bullet: the fill, the step, the tool, up to 20 seconds late, and that a nested session keeps its step count, step label and last tool in Emberline's local store, on this machine, for at most a day after it last changed and until a session next starts. Every sentence is checked against the code.

- [x] **Step 2: Set the version** to `1.13.0`.

- [x] **Step 3: Run the tests and validate** as in Task 4, Step 4.

- [x] **Step 4: Commit** "1.13.0: progress on nested sessions".

- [ ] **Step 5: Live check, by Kostas** after he merges and runs `/reload-plugins` in the parent and in each nested session:
  1. A nested session with a list: its row names the step and the tool, and fills as steps finish.
  2. Its list ends: the fill goes.
  3. The Act button no longer touches the last row.
