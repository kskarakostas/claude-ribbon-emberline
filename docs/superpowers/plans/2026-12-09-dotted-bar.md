# Dotted Bar and Step Labels Implementation Plan (release 1 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the segmented plan bar with one dotted bar that fills as steps finish, a sliding pill with a two-word label written by Haiku, and a title row under it.

**Architecture:** List state stays in the pure `hooks/plan.ts`, which gains a label per step and the last move. `hooks/plan-art.ts` (pure) draws the new bar. A new pure `hooks/labels.ts` holds the Haiku instructions and checks its reply. `hooks/register.tsx` lays out the rows, times the slide and sends the label request in the background.

**Tech Stack:** TypeScript Claude Code mod (`claude-code` engine API), JSX UI (`Box`, `Text`, `Svg`), tests with `claude-code/testing` run by `claude plugin test .`.

**Spec:** `docs/superpowers/specs/2026-12-09-dotted-bar-and-agent-rows-design.md`, section "Release 1". Release 2 has its own plan, `2026-12-09-agent-rows.md`.

## Global Constraints

- Branch `dotted-bar`. `.git` is read-only in the sandbox: run `git commit` outside it. Commit messages carry no attribution lines.
- Colours from `hooks/cache-art.ts`: `ACCENT`, `MUTED`, `EMPTY`, `TEXT`, `INK`, `WARN`, `USAGE_SCALE.green`.
- `PILL_FONT` 11.5 px; `BAR_H` 18 px; dots on a 4 px grid; slide 0.6 s; `SLIDE_SHOW_MS = 1_000`.
- Haiku request: `model: 'haiku'`, `effort: 'low'`, `maxTokens: 400`, `timeoutMs: 8000`. It never holds up a turn, never shows an error, and is not retried before the next list.
- A label is at most two words and 16 characters.
- A drawing that is not interactive embeds no font. An Svg source stays under 131,072 characters.
- The bar's `alt` keeps today's wording exactly (`pillText`, then the count done): many band tests read it.
- Hover areas keep `class="seg` as the start of their class, which the `planBar` test helper looks for.
- No em or en dashes and no middle dot in prose (README, comments). The UI's existing drawn separators stay.
- Tests register every mock before `$.session.start` (later is an error), and answer an engine call as `{ value: ... }`. With no mock, `$.model.complete` rejects.
- Run `claude plugin test .` (about 35 s; network denials in its output are harmless) and `claude plugin validate .` (41 TS items today; add none).

## Review Focus

1. A title or a Haiku label with `<`, `&` or a control character: the SVG stays valid. (Task 2)
2. A list replaced while Haiku is still answering: the late labels land on no step they were not written for. (Task 4)
3. A list of one step: pill at the left edge and `0%`, then the whole track and `100%`. (Task 2)
4. A finished step reopened (`start` on it): the fill moves back, with no negative width or `NaN`. (Tasks 1 and 2)
5. A list stored by 1.9.5, with no label or slide, after a hot reload: it draws. (Task 2)

---

### Task 1: Labels and the last move in the list's state

**Files:**
- Modify: `types/index.d.ts` (`PlanStep`, `Plan`)
- Modify: `hooks/plan.ts` (`applyPlan`, new exports)
- Test: `tests/plan.test.ts`

**Interfaces:**
- Produces:
  - `PlanStep` gains `label?: string`.
  - `Plan` gains `slid?: { from: number; at: number }`.
  - `SLIDE_SHOW_MS = 1_000`
  - `doneShare(plan: Plan): number`: steps done over all steps, 0 to 1.
  - `slideFrom(plan: Plan, now: number): number | undefined`: `slid.from` while `now - slid.at < SLIDE_SHOW_MS`, else undefined.

- [ ] **Step 1: Write the failing tests** in `tests/plan.test.ts` (`ITEMS` has three steps):
  - `a continuation keeps a label by exact title`: give step 1 of a list `label: 'Read code'`, re-send as `continuation` with step 1's title unchanged and step 2 renamed. Step 1's label is `'Read code'`, step 2's is undefined. The same re-send as `new_task` leaves every label undefined.
  - `a step finishing records the move`: items at 0, `advance` at 1_000, so `slid` is `{ from: 0, at: 1_000 }`. A second `advance` at 2_000 makes `from` `1 / 3` and `at` `2_000`.
  - `a change that moves nothing keeps the last move`: after the first advance, `{ start: 3 }` at 1_500 leaves `slid` as `{ from: 0, at: 1_000 }`.
  - `a reopened step moves the bar back`: `advance` at 1_000, then a `continuation` at 2_000 with every step pending or in progress, so `slid` is `{ from: 1 / 3, at: 2_000 }` and `doneShare` is 0.
  - `a new list has no move`: `applyPlan(null, { items: ITEMS }, 0)?.slid` is undefined, and so is it after a `new_task` re-send over a list that moved.
  - `the slide counts for a second`: with `slid: { from: 0, at: 1_000 }`, `slideFrom` is 0 at 1_999 and undefined at 2_000.

- [ ] **Step 2: Run them to see them fail.** `claude plugin test .`: the new tests fail, all else passes.

- [ ] **Step 3: Implement** in `hooks/plan.ts`. Set `slid` wherever `applyPlan` returns a list that continues `prev`, by comparing `doneShare` before and after. `wrapUpPlan` goes through `applyPlan`, so it needs nothing.

- [ ] **Step 4: Run the tests.** All pass.

- [ ] **Step 5: Commit** `types/index.d.ts hooks/plan.ts tests/plan.test.ts`: "Task list: keep each step's label and the bar's last move".

---

### Task 2: Draw the dotted bar

**Files:**
- Modify: `hooks/plan-art.ts`
- Modify: `hooks/register.tsx` (the one `planBarSvg` call: its fourth argument becomes `{ embed: isFrame }`)
- Test: `tests/plan-art.test.ts`

**Interfaces:**
- Consumes: `doneShare` from Task 1.
- Produces:
  - `BarOptions = { embed?: boolean; slideFrom?: number; isAsking?: boolean }`
  - `planBarSvg(plan: Plan, widthPx: number, isMoving: boolean, opts: BarOptions = {}): { source: string; w: number; h: number; alt: string }`
  - `pillWords(plan: Plan): { number: string; label: string }`: `{ number: '5/6', label: 'Fifth' }` while open, with the label `''` when the step has none; `{ number: 'Done in 18m', label: '' }` when finished.
  - `textPx(text: string, size = PILL_FONT): number`, and `esc` exported, both for release 2.
  - `segPx(n, widthPx)` becomes `widthPx / n`. `MIN_SEG_PX` and `MIN_BAR_PX` stay, as the test for the text row.
  - `pillText` stays, as the words of the `alt` alone.

What the source holds, so tests can find it:
- `<rect class="fill" ...>`: from x 0, width `widthPx * doneShare`, the faint tint.
- `<path class="dots ...">`, three of them: the dots, clipped to the fill. Draw each dot as a zero-length stroke with round caps (`M3 4h0`), which keeps the source small.
- `<circle class="mark" ...>`, one fewer than the steps: the step boundaries.
- `<rect class="pill" ...>` and `<text class="pill-text" ...>`: the number, then the label in a `<tspan class="pill-label" dx="5">` when there is one.
- `<rect class="seg" ...>` with its `<title>`, one per step, transparent, equal shares of the track.
- `class="slide"` on what the slide moves, only when `slideFrom` is given and differs from `doneShare`.

- [ ] **Step 1: Rewrite the tests** in `tests/plan-art.test.ts`. Remove the tests of segments, patterns, the sweep, and the pill's 45% clip and one-character minimum. Keep those on escaping, forbidden characters, tips, the reopened step, equal inputs and the `alt`, with their calls updated; the two on escaping now look in the tips and in a step's `label`. Add:
  - `the fill is the share done`: on six steps at width 600, the fill's width is 0 after no advance, 200 after two, 600 when finished.
  - `one step: the left edge, then all of it`: a one-step list has fill 0 and pill `x` at most 1; finished, fill 400 at width 400.
  - `the pill rides the end of the fill, inside the track`: after three of six at width 600, the pill's centre is within 1 px of 300. After none and after five with label `Final checks`, `x >= 0` and `x + width <= 600`.
  - `the pill carries the number and the label`: with `label: 'Fifth'` on the current step, `pillWords` is `{ number: '5/6', label: 'Fifth' }`, and the source holds both `5/6` and `Fifth`. With no label the source has no `pill-label`.
  - `a pill too wide for its share drops the label`: at width 160 with label `Consensus checks`, the source has `5/6` and no `pill-label`.
  - `the finish is green and timed`: source contains `Done in 18m` and `USAGE_SCALE.green`, and not `ACCENT`.
  - `asking turns it amber`: with `isAsking: true` the pill's fill is `WARN` and its text starts with `? 5/6`; a finished list ignores it.
  - `twinkle only while moving`: `@keyframes` present with `isMoving` true, absent with it false and no slide.
  - `the slide only when asked for`: `class="slide"` present with `slideFrom: 0` after two advances; absent with no `slideFrom`, and with `slideFrom` equal to the share done.
  - `reduced motion stills it all`: a moving, sliding source contains `prefers-reduced-motion`.
  - `a list stored by 1.9.5 draws`: a `Plan` literal with no `label` or `slid` has no `NaN` or `undefined` in its source.
  - `the widest band stays inside the drawing's limit`: twelve steps, eleven done, width 2400, moving, sliding, `embed: true`: `source.length < 131_072`.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Implement.** The dots: for each grid point left of the fill's end, draw it when `hash(x, y) < 0.22 + 0.78 * (x / end) ** 1.3`, with `hash` a fixed arithmetic hash to 0..1 (no `Math.random`). The label is dropped when the pill with it would pass `PILL_SHARE` of the track. The slide and the twinkle are CSS, both off under `prefers-reduced-motion`.

- [ ] **Step 4: Run the tests.** All pass. The band tests in `tests/regressions.test.ts` still find the bar through `class="seg"`.

- [ ] **Step 5: Commit** `hooks/plan-art.ts hooks/register.tsx tests/plan-art.test.ts`: "Plan bar: one dotted fill with a solid pill at its end".

---

### Task 3: The title row, the percentage and the slide's timer

**Files:**
- Modify: `hooks/register.tsx` (the AbovePrompt plan block, the `turn.step` handler, the width constants)
- Test: `tests/regressions.test.ts`, `tests/plan.test.ts`

**Interfaces:**
- Consumes: `slideFrom`, `SLIDE_SHOW_MS`, `doneShare` (Task 1); `planBarSvg` options (Task 2).
- Produces: the element keys `plan-pct`, `plan-title-row`, `plan-title`, `plan-eta`, which release 2 places its rows under.

Layout where the bar is drawn:
- **Bar row:** the Svg, then `<Text key="plan-pct">` with ` 56%`. `ETA_SLOT_CELLS` becomes `PCT_SLOT_CELLS = ' 100%'.length * DRAWN_TEXT`.
- **Title row** (`key="plan-title-row"`): `plan-title`, then the running label (`key="busy"`, muted), then a spacer, then `plan-eta` reading `~9m left` with no leading space. Finished, the title reads `All 6 steps done` (`All 1 step done` for one), so the band keeps its height.
- **Running label:** at most `Math.floor(columns / 3)` characters, beside the title. Where that is under 12, it takes `busy-row` under the title row, as today.
- **Title:** clipped to what the estimate and the label leave, at least 12 characters.
- The text row for the terminal and narrow bands does not change.

- [ ] **Step 1: Write and update the tests.** New, in `tests/regressions.test.ts`:
  - `the title row holds the step, what runs and the time left`: at 120 cells with one Bash call past 5 s and one step finished, `plan-title` is the current step's title, `busy` matches `/^Bash/`, `plan-eta` matches `/^~\d+m left$/`, and there is no `busy-row`.
  - `a finished list keeps its title row`: after `wrapUp`, `plan-title` reads `All 2 steps done` and `plan-pct` reads ` 100%`.
  - `a long title is clipped beside a label`: a 200-character title with a Bash call running ends in `…`.
  - `the slide plays once`: after an `advance` the bar's source contains `class="slide"`; after `clock.advance(1_000)` the redraw count has grown and the source does not contain it, nor after a later `end` of the turn.
  - `the ribbon row is unchanged by the bar`: the texts of the ribbon's row are the same with a list open and with none.

  Updated: `the running label takes its own row under the bar...` becomes a check that it is beside the title at 120 cells and in `busy-row` at 34, with the width slot `5 * 0.82`; the two tests on the label's age look for `busy` in place of `busy-row`; `the bar keeps its width and drawing as the estimate changes length` advances the clock 2 s before its first reading, and its patterns lose the leading space; `a list with more steps than the bar can split` uses 27 cells in place of 34.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Implement.** In `turn.step`, when a call changed `slid`, `$.clock.after(SLIDE_SHOW_MS, () => $.ui.invalidate('ui.render'))`. In the render, pass `slideFrom: slideFrom(shown, now)`.

- [ ] **Step 4: Run the tests.** All pass; `claude plugin validate .` still lists 41.

- [ ] **Step 5: Commit** `hooks/register.tsx tests/regressions.test.ts tests/plan.test.ts`: "Plan bar: the step's title, what runs and the time left on one row under it".

---

### Task 4: Labels from Haiku

**Files:**
- Create: `hooks/labels.ts`
- Modify: `hooks/register.tsx` (the `turn.step` handler)
- Test: `tests/labels.test.ts` (new)

**Interfaces:**
- Consumes: `PlanStep.label` (Task 1).
- Produces, in `hooks/labels.ts` (pure):
  - `LABEL_SYSTEM: string`: the spec's instructions, verbatim.
  - `cleanLabel(text: string): string`
  - `parseLabels(reply: string, count: number): string[] | null`
  - `unlabelled(plan: Plan): string[]`: the distinct titles with no label, in order.
  - `withLabels(plan: Plan, titles: readonly string[], labels: readonly string[]): Plan`: sets each non-empty label on every step with that exact title.

- [ ] **Step 1: Write the failing tests.**
  - `a label is cut to two words and 16 characters`: `Fix fallback flag` gives `Fix fallback`; `Inventory cleanup` gives `Inventory`; `Waves 1, 2, 5 merged` gives `Waves 1`; `Update CLAUDE.md` stays; `Verify, merge, push` gives `Verify merge`; `"Ship it."` gives `Ship it`; `...` gives `''`; a 30-letter word gives its first 16.
  - `a reply counts only as an array of that many strings`: `["A","B"]` for 2 gives both; the same inside a code fence gives both; for 3, or with a number in it, or `sorry`, or `[`, gives null.
  - `labels land by exact title`: a list with the same title twice gets the label on both; a title not in the list changes nothing; an empty label sets none.
  - Band level, with `on('model.complete', ...)` recording each request and answering `["Read code","Ship"]`:
    - `a new list asks once, for its titles`: one request, `model` `'haiku'`, `effort` `'low'`, `maxTokens` 400, `timeoutMs` 8000, `JSON.parse(prompt)` equal to the titles; the pill then shows `Read code`.
    - `progress asks nothing; a continuation asks only for new titles`: `advance` sends none; a `continuation` with one new title sends that title alone.
    - `a failed or malformed answer leaves the number`: for a rejection, `isAnswered: false`, and the text `sorry`, the pill has no `pill-label`, and no toast or notice is sent.
    - `a turn does not wait for the labels`: with an answer that never comes, `say` resolves.
    - `a late answer changes nothing on a replaced list`: the first list's answer arrives after a second list with other titles; no step of the second has a label.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Implement.** `cleanLabel` splits on spaces and commas, trims what is not a letter or digit from each word's ends, keeps two words, then drops the second if they pass 16 characters together, then cuts to 16. In `turn.step`, after the list is updated, start the request without awaiting it when a call to `update_plan` carried `items`. Two requests in flight are fine: each is matched by title.

- [ ] **Step 4: Run the tests.** All pass, and the other test files still pass without a `model.complete` mock.

- [ ] **Step 5: Commit** `hooks/labels.ts hooks/register.tsx tests/labels.test.ts`: "Plan bar: a two-word label for the pill, written by Haiku".

---

### Task 5: Release 1.10.0

**Files:**
- Modify: `.claude-plugin/plugin.json`, `README.md`, this plan (ticks)

- [ ] **Step 1: Version** `1.10.0`.

- [ ] **Step 2: README**, "The upper row": the dotted bar, its pill, the percentage and the title row replace the segments, the sweep and the label's own row. Add, under its own bold heading, that each new task list sends its step titles to Haiku once, on the session's own account, to label the pill; that it counts in `/cost`; and that there is no switch. Credits: add the dotted fill and the sliding pill to the plan-progress line.

- [ ] **Step 3: Run** `claude plugin test .` (all pass) and `claude plugin validate .` (41).

- [ ] **Step 4: Commit** "Plan bar docs, version 1.10.0".

- [ ] **Step 5: Live check on the desktop, by K. S. Karakostas,** after `/reload-plugins`:
  1. Does the bar flash, or the slide repeat, when a step finishes or a turn ends? If so: stop passing `slideFrom` and drop its timer.
  2. Do the labels arrive within a few seconds, and do they help?
  3. Do the words fit the pill?
  4. Does hovering still name each step?
