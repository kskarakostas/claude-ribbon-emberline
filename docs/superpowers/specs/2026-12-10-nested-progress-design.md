# Progress on the rows of nested sessions (release 1.13.0)

K. S. Karakostas picked look A, "the row fills up", on 2026-12-10. Items marked PROPOSED are the author's calls, for his approval.

## Why

From the main session he wants to see how far each nested session has got, not only that it works.

## What shows

```text
●▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░
● Logo reference image upload (R2-3)   4/8 Evaluation   Bash   9m
```

- **The fill.** The row's background fills from the left to the share of that session's steps done: 3 of 8 done, 37%. At 0 it shows no fill.
- **The step.** The current step's number and its short label, the one that session's own bar shows: `4/8 Evaluation`. With no label yet, the number alone.
- **The tool.** The last tool that session started, in grey, as a sign of life: sub-sessions tick their steps rarely (one ran 27 minutes on a 10-step list with no tick).
- **Waiting.** Amber `Needs you` first, then the step in grey.
- **No list, or a session still on an older Emberline.** The row as today: `Session` and `Working`, then the tool where it is known. PROPOSED.
- **Panel.** The same words in its `Nested sessions` section.
- Up to 20 seconds late.

## Also in this release

The Act button overlaps the bottom of the last row by about 4 px (seen in his screenshots). The rows get 8 px of room under them.

## Not included

A combined bar for the main session (look C): it would jump back whenever a sub-session starts. The progress of sessions nested deeper, or of subagents, which keep no list.

## Approaches

1. **Each nested session saves its progress to Emberline's shared store, and the parent reads it (chosen).** The store is one local file that all sessions of this machine share, and Emberline already keeps its usage readings there. No model and no extra tokens.
2. **The parent reads the nested sessions' transcripts.** Rejected: heavy, and it ties Emberline to how the app writes them.
3. **Ask each session how far it is.** Rejected: it costs tokens and interrupts the work.

## How it works

- **The nested session** asks the app whether it is nested (`get_session` on itself, when it polls). If so, every 10 seconds it saves, only when something changed: steps done, steps in all, the current step's number and label, and the last tool. With no list it saves the tool alone. A session that is not nested saves nothing.
- **The parent** reads the saved entry of each nested session it shows, when it polls.
- One key per session, so two sessions never overwrite each other. A session that starts removes entries older than a day. PROPOSED.
- A save or a read that fails changes nothing, and the next one tries again.

## Risk

- Several sessions write one small file (7 KB today), each at most every 10 seconds. The build measures it before relying on it.
- The bar is only as good as that session's list. A session that ticks late looks late; the tool is there for that.
