# Plan bar: a full-width progress bar for the task list

Author: K. S. Karakostas. Status: draft, awaiting approval. Branch: `plan-bar` (off `fix-plan-row-wrap-up`, commit 39804e7).

## Intent

K. S. Karakostas wants Emberline to give a clear, continuous feeling of progress through the app's task list. What drew him was the progress bar of zycck's plan-progress mod (github.com/zycck/claude-mods, MIT): a full-width bar, one segment per step, a pill riding the bar at the current step, a green finish. He chose to build that look inside Emberline rather than install plan-progress, because plan-progress adds its own tool and system-prompt rules, double-tracks the plan next to the app's `update_plan`, and updates itself from a third-party repo.

Today's plan row (`hooks/register.tsx`, AbovePrompt render, the `planRow` block) is one line: `▸ <step>  <6-tick bar>  n/m · ~Xm left`, shown only while a turn, a subagent or background work runs.

## Decisions taken (by K. S. Karakostas, in conversation, 2026-12-09)

1. Look: option B of the mockups. A full-width bar replaces today's plan row; one segment per step; finished steps carry a dotted fill with a light sweep; a pill on the bar at the current step reads `5/6 · <step title>` (clipped); `~4m left` at the right end; turns green when finished, pill `Done · 6 steps in 18m`.
2. Visibility: the bar shows whenever a task list is open, including between turns, plus 30 seconds after the list finishes. (Today: only while something runs.)
3. Build: a new pure module `hooks/plan-art.ts` in Emberline's own style, like `hooks/cache-art.ts`. Techniques may be borrowed from plan-progress; its code is not copied.

The approved mockup is `progress-bar-v3.html`, card B (kept in the session scratchpad; the builder does not need it, this document is the spec).

## Goals

- The bar of decision 1, drawn as one SVG on every surface that draws (`e.surface !== 'terminal'`: desktop, mobile, VS Code).
- Hover on a segment says what that step is and how long it took (finished), that it runs (current), or that it is next (pending).
- Visibility of decision 2.
- Motion that survives Emberline's redraws (every `TICK_MS` = 30 s and on every state change) without restarting or blinking.

## Non-goals

- Stages (the app's list is flat), subagent strips under the bar, sounds, a `tok/s` figure, plan restore across plugin reloads or app restarts. Each may come later as its own change.
- Any new tool, prompt text or network call.
- A change to the terminal's look beyond keeping today's text row working (the task list exists in the desktop app only, README "The task-step row reads the desktop app's task list").

## Anti-goals (a failure even if it works)

- The bar flickers, blinks or restarts its animation on the 30-second redraw.
- The bar steals room the ribbon row needs: the ribbon row below it must lay out exactly as today.
- A stale bar: a list the app no longer shows stays on screen.
- Motion while nothing runs. Between turns the bar is still.

## Constraints (verified in the code)

- Svg is available where `e.surface !== 'terminal' && 'Svg' in ui` (`register.tsx`, AbovePrompt render, first lines). An Svg cannot reach the app's fonts; drawings with text embed Outfit via `svgDoc(w, h, body, true)` (`cache-art.ts:130`).
- Colours: `TEXT #e6e6e6`, `MUTED #8f8f8f`, `EMPTY #4d4d4d`, `ACCENT #9fb3c8` (`cache-art.ts:11-16`). Green for done: `USAGE_SCALE.green #86b38a`, the green of low usage (`cache-art.ts:21`).
- Width: the band is `columns` cells (`e.props.bodyColumns`); a drawn cell is `DRAWN_PX = 7.85` CSS px and proportional text runs `DRAWN_TEXT = 0.82` cells a character (`register.tsx`, measured constants near line 280). The SVG width in px is computed from these; there is no text measurement at runtime.
- Redraws: `$.clock.every(TICK_MS)` with `TICK_MS = 30_000` invalidates the band; atom updates redraw it too.
- Plan state: `Plan = { steps, stepStartedAt, durations }` (`types/index.d.ts`); `durations` is in finishing order, not step order, and splits time evenly when several steps finish in one call (`plan.ts`, applyPlan).
- List lifetime after the fix on `fix-plan-row-wrap-up`: a new `items` replaces it, `wrap_up` ticks every step unless the current step waits on a side session, `/clear` drops it, and a prompt the person types while nothing runs ends it unless the current step waits on a side session (`endIdleList`).

## Approaches considered

1. Port plan-progress's track renderer (about 1,000 of its 3,900 lines). Proven visuals and frame workarounds; foreign style and a large block to own. Not chosen.
2. New `plan-art.ts` in Emberline's style, borrowing techniques. About 250 to 350 lines, consistent, unit-testable. **Chosen.**
3. Widen today's tick bar, pill as text, no hover or motion. Cheapest; loses the feel that motivates the work. Not chosen.

## Design

### State (`types/index.d.ts`, `hooks/plan.ts`)

- `Plan` gains `startedAt: number` (when its `items` arrived) and `finishedAt?: number` (when the last open step completed).
- `PlanStep` gains `spentMs?: number`, set when that step completes: the time since `stepStartedAt`, split evenly over the steps finishing in the same call (the same rule `durations` uses). Hover reads `spentMs`; the estimate keeps reading `durations`.
- A list whose steps are all completed is finished; `finishedAt` is set on the call that completes it (`applyPlan` or `wrapUpPlan`) and kept if later calls change nothing.

### End rules (decided by K. S. Karakostas, 2026-12-09: mirror the app)

- The list ends only as the app's does: `wrap_up` (which ticks every step unless the current step waits on a side session), a new `items` that is not a `continuation` re-send, or `/clear`.
- `endIdleList` and its call in the `prompt.submit` handler are removed: a prompt you type no longer ends the list. Its band-level tests ("a prompt the person sends ... while nothing runs ends the last list", and the side-session variants added on `fix-plan-row-wrap-up`) are rewritten to expect the list kept.
- Known effects, accepted: a list the model abandons without `wrap_up` stays until the next list or `/clear`; time the model spends waiting on you counts toward the current step, so the estimate and the `Done in` total include it (mark with a `shortcut:` comment in `plan.ts`). Unknown: whether the app drops its list on an interrupt (Esc) or a rewind; if seen, add the same rule.

### Visibility (`register.tsx`)

- The plan part shows when a plan exists and either it has an open step, or `now - finishedAt < 30 s`.
- The `isActive` gate (turn running, subagents, background work) no longer applies to the plan part; it still governs nothing else the plan row drew before.
- 30 s after `finishedAt`, the plan atom is set to null and the band redrawn: schedule one `$.clock.after` at the finish; a redraw that finds the time passed drops it too (covers a reload that lost the timer).
- Motion (sweep) runs only while a turn, a subagent or background work runs; otherwise the SVG is drawn without the animation rules.

### Layout (one row, drawn surfaces)

- Row: `[track SVG][ ~4m left][  │  busy label]`. The busy label (`runningLabel`, `running.ts`) keeps today's rule: beside the bar when it fits, else on its own row under it.
- Track width in px = the band's px less padding, a fixed slot sized for the estimate's widest form (` ~23h 59m left`, whether or not an estimate shows), and, while something runs and the bar still fits beside it, a fixed label slot (the label's cap of a third of the band in characters, plus the separator) whether or not a label shows; the label draws inside that slot. So the track width never changes on the 30 s redraw. If the track would be under 160 px, draw today's text row instead.
- Track: height 14 px; one segment per step, equal widths, 3 px gaps, radius 4.
  - Finished segment: dotted fill (1.1 px dots on a 4 px grid) in `ACCENT` over a dark tint.
  - Current segment: the same dots at reduced opacity, no fake percentage.
  - Pending segment: plain dark.
  - With more steps than fit at 6 px a segment, segments shrink to a 2 px minimum and gaps to 1 px.
- Pill: 18 px tall, dark fill, 1 px `ACCENT` border, text 11.5 px in the embedded font; centred on the current segment and clamped inside the track; text `n/m · <title>` clipped with `…` so the pill is at most 45% of the track (width estimated from a per-character constant, see "Left to the builder").
- Finished: segments and pill border in green, pill `Done · N steps in <total>` with total = `finishedAt - startedAt`, formatted by `fmtSpan` (`running.ts`).
- Sweep: a soft light band crossing the finished and current segments, period 2.2 s while running (CSS animation, no script).
- Stable source (my call, after the builder check): the band redraws on every tool call and every 30 s, and a changed `source` may reload the interactive frame. So the SVG source depends only on the list, the motion flag, the finished flag and the track width: no clock, no phase, no live times inside it. The same inputs give the same string, byte for byte. The sweep restarts only when one of those changes (a step moves, a turn starts or ends), which is rare and reads as a new beat. If the spike shows the frame flashing even on an unchanged source, drop the sweep and keep the still bar (no further question needed).
- Pill numbering (my call): `n/m` in the pill is the current step's position, matching the mockup (`5/6` while step 5 runs). Today's text row keeps its done count.

### Hover

- Desktop only: hover needs `isInteractive` on the Svg, which draws it in a sandboxed frame where `<title>` tooltips and CSS `:hover` work (`.claude-plugin/types/claude-code/index.d.ts`, Svg props, `isInteractive`). The editor always draws an image, so VS Code has no hover; the bar still draws there.
- Each segment carries its tip: finished `Title, 3m 10s`; current `Title, running`; pending `Title, next`. No live clock in a tip (see Stable source). Times: whole seconds below a minute, whole minutes above.

### Revised lists (my call, after the builder check)

- The app re-sends the whole list when the plan changes mid-task (its `update_plan` instructions: "Plan changed ... {"items": [...]} again, the new whole list"; seen in the BrandGuard session, where a re-sent list arrived with steps 1 to 4 already completed).
- When `items` arrives with `scope: "continuation"` and a list is open, keep `startedAt` and `durations`, and carry `spentMs` onto steps whose `content` matches an old step exactly. Steps arriving completed with no match have no time; their tip reads `Title, done`. Any other `items` starts a fresh list, as today.

### Terminal

- Unchanged text row (today's `▸ step ●●●○○ n/m · ~Xm left`), plus the finished state for its 30 s: `✓ All N steps done in <total>` in green.

### Tests

- `tests/plan-art.test.ts` (new): segment count and states for a list at start, mid-way, finished; pill clamped at both ends; title clipped to the 45% cap; green on finish; animation rules present only when moving; the same inputs give the same source string at two different clock times; the narrow-band fallback.
- `tests/plan.test.ts` also: a `continuation` re-send keeps `startedAt` and carries `spentMs` by exact title; any other `items` starts fresh.
- `tests/plan.test.ts`: `startedAt`, `finishedAt`, `spentMs` (including the even split), `finishedAt` set by `wrapUpPlan`.
- `tests/regressions.test.ts` (band level): the bar shows between turns while a list is open; it shows the finish, then is gone after 30 s of clock; the busy label sits beside or under it as today; the existing "the row stays hidden when no turn runs" test in `tests/plan.test.ts` is replaced by the new visibility rule.
- Run with `claude plugin test .`; validate with `claude plugin validate .`.

### Release

- Version 1.9.0 in `.claude-plugin/plugin.json`; README "The upper row" and the screenshot list updated; README Credits gains one line: the plan bar's look follows plan-progress by zycck (MIT), no code copied (PROPOSED wording).

## Left to the builder

- The per-character width constant for the pill text at 11.5 px Outfit (measure once, as `DRAWN_TEXT` was measured, and mark it with a `shortcut:` comment).
- `<title>` per segment or CSS `:hover` drawn tips: both work in the interactive frame per the type docs. Spike `<title>` first (simplest) on the desktop app, together with the flash check of "Stable source".
- Exact dark tints and the sweep's opacity, within the mockup's look.
- How the drawing is split between `plan-art.ts` and the render code, as long as `plan-art.ts` stays pure.

## Open (TO CONFIRM, K. S. Karakostas)

- Whether the app drops its list on an interrupt (Esc) or a rewind (see End rules). Not blocking.
