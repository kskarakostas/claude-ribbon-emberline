# Emberline

**A live ribbon for Claude Code. See what your session is doing, what it costs, and keep its context warm while you are away.**

![The Emberline ribbon above the prompt](docs/ribbon.png)

Claude's prompt cache expires an hour after the last request. Come back later and the next message rewrites the whole conversation at full price, or the app swaps your context for a summary. Emberline shows you that clock, and can hold it open for you.

## What it shows

**The ribbon**
- Each usage limit as a tick bar that fills as you use it, beside the share used, as the app counts it, and when it resets. Bar and share turn from green to yellow at 40%, orange at 70% and red at 85%. When your pace would use it up before the next reset, an amber `out ~2h 30m` says when. The pace is the faster of two: the average since the limit last reset, and the last 24 hours (the last hour for the 5-hour limit), read from usage readings every session keeps. A quiet day already behind you no longer stretches the week's forecast, and a quiet morning does not hide a busy week. It waits until a tenth of the window has passed (about 17 hours of a week), so one busy stretch does not swing it.
- Context tokens and share of the window, always shown, with a small colour bar of what fills it when the row has room.
- Cache WARM or COLD, with a countdown and the share of the last request the cache really served. While keep-warm holds, the countdown shows its time left instead, after a still flame (`ember 1h 50m` in the terminal).
- The session's running cost at list price, when the row has room.
- All of it on one row where it fits, judged in the app from widths measured on the desktop's own drawing. Short of room the row drops the cost, then the colour bar, then the hit share, then tightens: a shorter usage bar, no dot before the reset time, and `2·1` for the Act button's `Act 2·1`. Short of more, each limit and the cache stack as blocks, three lines each where the band allows.

**The upper row**
- On the desktop app, the task list as one dotted bar across the band, above the ribbon. Dots fill it to the share of steps done, sparse at the left and dense at the end. A solid pill rides the end of the fill and reads the current step's position and a label of at most two words, as `5/6 Failing tests`. Haiku writes the labels (see **Step labels**). Until they come, if they never do, or when a label does not fit the pill, the pill shows the number alone. At the bar's right, the share done as a percentage.
- The dots twinkle while a turn, a subagent or background work runs, or a nested session shows (below); otherwise the bar is still. When a step finishes, the fill and the pill slide to their new place, once.
- Waiting. While a list is open but neither a turn nor a subagent of the session's runs, as when its turn has ended and it waits for you, for background work or for a nested session, the bar turns grey and the pill reads `1/4 Waiting`. Amber comes first. The text row of a narrow band does not turn grey.
- Each step owns an equal share of the bar for hovering. The tip gives the step's title and its time (finished), `running` (current; `waiting` on a grey bar) or `next` (pending).
- Under the bar, one row: the current step's title, clipped; then what runs (below); at the right end, once a step has finished, a rough time left, as `~9m left`, while a turn or a subagent of the session's runs.
- It shows whenever a list is open, between turns too, and for 30 seconds after the list finishes. Then the bar is green, the pill reads `Done in 18m` and the row's title reads `All 6 steps done`. Like the app's list, it lasts until the list is wrapped up (while its current step waits on a side session, the list stays for the turn that session's report wakes), replaced or cleared with `/clear`; a prompt you type does not end it.
- Where the band is too narrow for the bar, the text row shows instead: the current step, a small bar, a step count and the time left (on the same terms), and `✓ All N steps done in <total>` in green when the list is finished.
- Running subagents as one count (`2 agents 3m`: how many, and the oldest one's age), plus connector calls and shell commands past 5 seconds. A subagent's own calls stay inside its count, or inside its row where rows show (next).
- Subagent rows. On the desktop app, on a band of 78 cells or more, while a subagent runs, each shows as a row under the task list, or above what runs when there is no list. A row holds a dot, what the subagent is for, its model (`Opus 5.5`), the tool it last started, which stays when that call has ended (`Starting` before its first), and its time. At most three show, then one line for the rest, as `2 more, 1 finished`. Order: waiting for approval, running, failed, stopped, done, the newest run first within each. Colour: blue running, amber `Needs approval`, red `Failed`, grey `Stopped`, green `Done`. A subagent that ended keeps its row, with how it ended where the tool was, only while one that began before it ended still runs. Where the rows show, the count leaves the line; elsewhere it stays.
- Approval. Once a permission prompt has gone about six seconds without an answer, the row of a subagent with a call waiting turns amber and reads `Needs approval`, and the dotted bar of an unfinished list turns amber with `?` before its number (the text row of a narrow band does not). A row goes back when its call is answered, the bar when no row waits. Claude Code does not say which subagent a prompt belongs to, so when several have a call waiting they all turn amber, and none does if the main session has a call of its own waiting when the six seconds are up.
- Nested sessions. In a session that the desktop app runs, each session nested directly under it shows while it works or waits for you: as a row among the subagents' (same band, same limit of three) with its title, `Session` and `Working`, or amber `Needs you`, which turns the dotted bar amber as an approval does. Whatever waits for you comes first, subagent or session. The row goes when the session finishes; side chats do not show. Emberline asks the app for its list every 30 seconds, every 10 while one shows, so a row can come 30 seconds late, and its time counts from when Emberline first saw it. The list goes to no model. If the app stops answering, the rows go after about a minute.
- Nested progress. While a nested session has a task list, its row fills from the left to the share of steps done and, in place of `Session` and `Working`, reads its current step, as `4/8 Evaluation`, and the last tool it started. One that needs you reads `Needs you`, then the step. With no list, the tool follows `Working`. A row can be about 20 seconds behind, and is only as current as that session keeps its list. For this each nested session saves its step count, its step's label and its last tool to Emberline's own store on your machine, when they change, at most every 10 seconds; an entry unchanged for a day goes when a session in the app next starts. To know whether it is nested, each session in the app asks the app about itself whenever it asks for the list. Both sessions need this version.
- Background work. A shell the main session sends to the background, or a monitor it starts, shows as soon as it starts, and a task it stops with `TaskStop` leaves at once. The full list, a subagent's work included, comes from the app when a turn or a subagent ends, so a task that finishes on its own mid-turn shows until then. More than two tasks show as a count with the oldest age.
- It keeps to one line: what does not fit ends as `+N more`. Beside the title under the bar it takes the room that the title and the time left leave, and at least a third of the band; it has its own row below only on a very narrow band (under 36 cells). Beside the text row's step it takes its own row under 63 cells. With no task list it is a row of its own.

**Step labels**
- Each new task list sends its step titles to Haiku, once, in one request, to write the pill's labels. When the app sends a list again as the same task, only the titles with no label yet go.
- The request runs on your session's own account, in the background, and counts in `/cost`. It carries the titles and the instructions for labelling them, and none of your conversation.
- There is no setting to turn it off. If it fails or takes over 8 seconds, the pill shows the number alone: no message, and no new try until the next list.

**Behind `ⓘ`**
- The context as one bar with its total; the `▸` beside it opens each category with its tokens and share, counted locally with no API call, and what the next message costs on each model. `▾` folds them again.
- Idle time, tokens in cache, and what your next message costs at your model's exact version. A version the price table does not list yet shows its family's current price marked `~` here, and no price on the ribbon.
- Each usage limit: its bar, coloured as on the ribbon, with a mark where an even pace through the window would be (for the 5-hour and 7-day limits), the share used, when it resets (a clock time, with the weekday past a day), and when it runs out at the current pace if that comes first.
- The cache hit of the last 20 requests as a strip of bars, a hit under 50% in amber.
- While keep-warm holds, its time left and about when the cache will go cold.
- After the first ping, this session's tally: pings, what they cost, what a re-cache would cost, and the last ping's time and tokens read.
- The version this session runs, as `v1.8.6` with the settings, read from `plugin.json` when the session starts. When the ribbon runs from a plugin folder (`CLAUDE_CODE_PLUGIN_DIRS`), this is that folder's version, not the installed one.

A Control Room group appears there only when Control Room's ledger is installed (`~/.claude/skills/cr-park/scripts/ledger.py`, a version that answers its `ribbon` command); Control Room is a separate session-inbox tool, and without it nothing is drawn and nothing is run for it. On the desktop app the group is a row of its own under the card, the settings column beside the card unchanged: on the left a `CONTROL ROOM` label and `Park` (`Unpark` while the session is parked), `Note` and `Handoff` buttons that open a form under the group, plus `Task` when Control Room's Google Tasks script is installed too (`~/.claude/skills/cr-task/scripts/gtask.py`); on the right one line of this session's open items and the count of due items as plain text (`3 due`). On a narrow band the row wraps. The mobile app shows the line and the count (`CR 3 due`), without buttons.

`Task` adds one to-do to your Google Tasks list "Inbox" through that script's `add`, with no model turn and nothing written to the ledger. Text is the title. When is an optional due day: `today`, `tomorrow`, a weekday (its next occurrence; today's weekday means next week) or `YYYY-MM-DD`, in this computer's time; a valid `HH:MM` after it is dropped, since Google keeps the day only, and empty means no due date. The script runs with the `python3` the app finds on its PATH, which needs google-auth and requests. A toast says how it went: `Task added to Inbox: ...` closes the form; `Not saved: <why>` keeps it as typed; `Unconfirmed: ...` means the task may have been added (Google did not confirm the insert, or the run ended without an answer: it failed to start, crashed, or was stopped at 90 seconds), so the form closes too and you check Inbox before adding it again. Either way the text that was sent is cleared, and anything typed while the add ran stays. Park, Note and Unpark work while a task is being added; a second Task press then says `Not saved: the last task is still being added`.

![The expanded view: what fills the context, the cache with its hit strip, the next message's price on each model, and the Warn, Auto and Agents panel controls](docs/card.png)

**On request**
- An Act button, always on the ribbon: running subagents first, background tasks second, as in `Act 1·2`, and nested sessions third while any show, as in `Act 1·2·1`. It dims at `Act 0·0` and reads as pressed while its panel is open. A subagent that has answered but waits on background work of its own still counts as running. The Running panel (the button, or `/agents-panel`) lists, under `Subagents`, each one's model, time, tokens and estimated cost, under `Nested sessions`, each one's step (`working` with no list) and last tool, or `needs you` and its step, and for how long, and under `Background tasks`, each task's kind and age. `/clear` empties the subagents.
- A notification before the cache goes cold, for sessions over 100k tokens: 10 minutes ahead by default, 5, or off (`warnMinutes`). With keep-warm off it weighs the two: what the re-cache will cost, and about what 2h of keep-warm from there would. Each notification starts with the session's folder and its opening prompt, as in `noesis · “Refactor the billing export so it strea…”: 508k tokens go cold in 10m`, so two sessions in one folder read apart.

Set options with `Warn` and `Auto` behind `ⓘ`, stacked beside the card on the desktop (in the app; the terminal has no card), with `/plugin configure emberline@claude-ribbon-emberline` at the prompt, or pipe a JSON object to `claude plugin configure emberline@claude-ribbon-emberline --values-stdin`.

## Keep-warm

<img src="docs/picker.png" alt="The Ember picker: Off, 1h to 12h, three until times, Custom…, Ping now and Status" width="198" align="right">

Pick 1h, 2h, 6h or 12h from the picker behind the flame on the ribbon (`Ember` in the terminal; the flame is dim while keep-warm is off and flickers while it is on), or run `/keep-warm 1h` to `12h`, `off` or `ping`. The picker also offers `Until` the next three full hours at least an hour away, and `Custom…`, which asks for any length or time the command takes. `/keep-warm until 18:30` takes any clock time within 12 hours: keep-warm holds to that time whatever you do in between, then switches off within the next half minute. `Ping now` in the same picker pings at once and shows what the cache served; `Status`, or `/keep-warm status`, says what keep-warm and the cache are doing. The mobile app has no picker: its row has an on and off button for 2h, and behind `ⓘ` a button steps through the lengths, beside `Ping now`, `Status` and the settings.

- 50 minutes after the last request, one small side request reads the cached conversation and resets the hour. No automatic ping runs while a turn is open, for example at a permission prompt.
- It leaves no row in your conversation.
- While it holds, it also skips the app's idle compaction, so your full context stays. Compaction at the context limit still runs.
- It is off by default, per session. With it off, a ping goes out only when you ask for one (`/keep-warm ping` or `Ping now`), and never while a turn runs. The one other model call is the step labels of a new task list (see **Step labels**).
- To have it switch on by itself, set `autoKeepWarm` to 1h, 2h, 6h or 12h. When a turn ends in a session over 100k tokens, keep-warm then switches on for that length. It stays off for the rest of a conversation once you switch it off, an until time ends, or a ping fails; `/clear` starts a new conversation. It leaves a 5-minute cache alone.
- A length you pick counts from your last prompt, and each new prompt starts it again; an until time stays fixed. The cache then stays warm up to an hour past the last ping.
- When the time runs out with the cache still warm, a notification says so and when the cache will go cold.
- If the computer sleeps through the minutes a ping was due, a notification says the ping was missed and when the cache goes cold. Both notifications follow the `warnMinutes` setting and the 100k floor.
- It stops at `/clear`, or as soon as a ping errors, misses the cache, or does not answer in 3 minutes.
- After `/model` it waits for your next message, because the new model starts its own cache. If the app reports a 5-minute cache (it says so on a model switch or a resume), the ribbon counts 5 minutes, prices the 5-minute write, and keep-warm does not ping.

**Measured on a real 413k session:** after 75 idle minutes, the first request read 412,966 tokens from cache and wrote 680. One ping cost about $0.08 at Opus 5.5 list price, against about $3.30 to rewrite the context. That is one run, and your numbers will differ.

**Know before you use it**
- Pings are real requests and count against your usage. Pings cost as much as one rewrite after roughly 33 hours on Opus 5.5 and 17 hours on most other models, so it pays for gaps of hours, not days.
- The timer lives in the running session, so the computer must stay awake and the app open.
- Where an organization manages Claude Code, a plugin you install yourself does not receive the compaction, session-start, stop and model-switch hooks. There the idle-compaction skip and the `/clear` and `/model` handling do not run, and the background list is incomplete. Under a policy that allows only managed hooks, it loads no hooks at all and the ribbon does not show.

## Install

At the prompt of a terminal session:

```
/plugin install emberline --marketplace kskarakostas/claude-ribbon-emberline
```

Answer `y` to add the marketplace, then pick a scope. In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `kskarakostas/claude-ribbon-emberline`, then Add plugin.

An installed copy is a snapshot: a new version reaches it only when the marketplace is updated. To have that happen on its own, open `/plugin`, then Marketplaces, `claude-ribbon-emberline`, and pick Enable auto-update if it shows. To update by hand:

```
/plugin marketplace update claude-ribbon-emberline
```

Then update `emberline` from `/plugin` and start a new session, or run `/reload-plugins`. `/plugin` shows the installed version; the expanded view shows the one running.

The task bar and its text row read the desktop app's task list, so they show there only. Costs are list-price estimates, not a bill.

## Develop

```
claude plugin test .
claude plugin validate .
```

## Credits

Built by K. S. Karakostas with Claude Code. The cache card, Robo and the usage bars began as [ribbon](https://github.com/robonuggets/ribbon) by RoboNuggets, and agent tracking as [savvy-progress](https://github.com/JohnnyVizz/claude-kit) by johnnyvizz. Both are MIT; see [THIRD_PARTY.md](THIRD_PARTY.md), which also covers the embedded Outfit font. The plan bar's look, its dotted fill and its sliding pill, follows plan-progress by zycck (github.com/zycck/claude-mods, MIT); no code is copied.

MIT License.
