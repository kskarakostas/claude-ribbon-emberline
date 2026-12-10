# Nested sessions on the ribbon (release 1.12.0)

Approved by K. S. Karakostas in chat on 2026-12-10. Items marked PROPOSED are the author's calls.

## Why

On 2026-12-10 a nested session worked from 13:16:41 to 13:17:59 (Greece time) while its parent's ribbon read `Act 0·1` and showed no row. Nothing was broken: a nested session is a separate Claude Code process, and Emberline follows only what its own session starts. K. S. Karakostas wants to see from the parent that a nested session is working, or waits for him.

## What shows

```text
[ bar:  2/5 Panels ABC                                    ]  20%
Run panels A, B, C (first pass, then four more)
● Library: verify and fix confirmed...   Session   Working   52s
7D ...                                            Act 0·1·1
```

- **Rows.** One per nested session that is working or waits for the person, between the parent's turns too. It goes when the session finishes. It sits among the subagent rows, under the same conditions (desktop app, a band of 78 cells or more) and the same limit of three.
- **Waiting.** The row reads `Needs you`, and it and the bar turn amber. Whatever waits for the person comes first, subagents included.
- **Act button.** A third number, the nested sessions that show, only while there is one: `Act 0·1·1`, else `Act 0·1`.
- **Panel.** A section `Nested sessions` lists the same ones.
- **Time.** Counts from when Emberline first saw the session working or waiting in this spell.
- The bar's dots twinkle while a nested session shows. PROPOSED.

## Scope

- Only sessions nested directly under this one. Side chats do not count.
- Only in the desktop app. Elsewhere nothing changes.
- Not included: opening a session from its row, finished or idle sessions, what a nested session is doing, a narrow band's text line.

## Approaches

1. **Ask the app for its session list (chosen).** A mod can call the app's `list_sessions` tool with `$.mcp.call`. The app knows who nests under whom and whether each works or waits. Nothing goes to a model.
2. **Read Claude Code's local session files.** Rejected: three still say `busy` about 25 days after their last change, so dead sessions would show as rows; the parent link sits in the app's private records.
3. **Watch the parent's own `start_session` calls.** Rejected: it misses sessions started from a card, and says nothing of when one ends.

## How it works

- The app gives each session's process its own id in `CLAUDE_CODE_HOST_SESSION_ID`. Without it, Emberline never asks.
- It asks every 30 seconds, or every 10 while a nested session shows. So a row can come up to 30 seconds late.
- A failed or late answer changes nothing, and the next one is tried in its turn. After 60 seconds without a good answer the rows go. PROPOSED.
- A session counts when its `nestedUnder` is this session's id. Where the app gives neither that nor a state, its window cannot say, and `startedBy` stands in; a state with no `nestedUnder` is a session moved to the top level, which does not count.
- `needs_input` waits; `working` works; where the app gives no state, `isRunning` stands in.

## Risk

The 2.1.335 binary says a mod may call the app's own tools without a prompt, and the types say so too, but nobody has run it. It is the first step of the build. If it fails, the build stops.
