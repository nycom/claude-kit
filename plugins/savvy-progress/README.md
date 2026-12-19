# savvy-progress

A Claude Code mod: a progress bar above the prompt and a live panel of subagents. Made for the [savvy-flow](../savvy-flow) skill, and useful with any subagents.

- **Progress bar**: the flow's title, phase, accepted tasks out of planned, and, at the row's right edge, the crab, a button with the crew size that opens the panel, and ✕. The glow at the fill's head stops once the bar is full. It appears once something reports progress (savvy-flow does) or any subagent starts. With no flow it reads "Claude · 2 agents" (no Tasks pill), then "Claude · 2 done · 1:05" once they end, until your next prompt.
- **Auto-progress**: during a workflow run, agents whose label starts with a planned task's title (the longest matching title wins) move the bar on their own, by the label's next word, as set by the `stages` option: a list of `word=phase[+done][+finish]` entries, where phase is plan, design, delegate, review or close. Default: `implement=delegate`, `review=review`, `fix=review`, `validate=review`, `recheck=review`, `merge=close+done`, `docs=close+finish`. `+done` counts a task done when an agent labelled "<task> <word>" ends with an answer, unless its last structured answer (the `StructuredOutput` call a workflow agent answers with) says `ok: false`, as a merge agent's does when it rejects the merge: that agent ticks nothing. Any other answer counts, so a rejection given only in prose counts too; the tick is taken back when an agent of the same task whose word is a configured stage without `+done` or `+finish` starts (a `fix`, say), and a `+done` agent that ends after it ticks the task again. A task that stops at a merge rejected only in prose stays ticked. `+finish` finishes the flow when an agent whose last label word it is ends with an answer, every task is done and no task or `+finish` agent still runs; a failed agent does not. Entries are lower-cased. A bad entry (not `word=phase`, a multi-word word, an unknown phase or marker) is skipped and named once in a load toast, "savvy-progress: ignored stage entry ...". A repeated word: the last wins and the earlier is named in the toast. An empty list means labels move nothing and only `progress` calls move the bar. The validated entries are published as the `stages` state value. Changing the words starts clawpit's per-stage ETA history afresh for new words and leaves orphaned eta keys for removed ones. The delegate skill's labels fit: "<task> implement", "<task> review c1", "<task> merge", "<repo> docs". A ticked task stays ticked after its agent leaves the list; the flow state value carries those titles as `doneTitles`, normalised rather than as written: lower-cased, with each run of punctuation or spaces turned into one space (so "Docs page." is kept as `docs page`). For a file flow it also carries `source`, the watched file. Phase never goes back, and labels lower `done` only when they take a tick back as above; a file flow keeps its ticks. A `progress` call still overwrites, and one without a title carries on the current flow even after the labels finished it, so the skill's closing `done` and `finished` calls land on it; a new title starts a new flow.
- **Agents panel** (`/agents-info` toggles it; `/agents-info open` opens it or brings it forward without toggling): running, ended and planned subagents with model, effort, task progress, context, estimated cost and time. Working crabs walk, and each savvy tier animates its prop: the astronaut floats, the detective sweeps the magnifier, the engineer turns the wrench, the chef tosses the omelette, the racer runs with a fluttering flag. A worker with a role wears it instead, read from its type's name, then its task: the reviewer ticks a clipboard behind round glasses, the tester's test tube bubbles, the designer paints in a beret, the implementer types at a laptop in a beanie; the card keeps its tier's colour. Explore is always the pirate. `prefers-reduced-motion` stops them. A running agent or background task also carries a status mark that turns like a 33⅓ platter, each out of step with the others. On the desktop only the three most recent running agents animate (then background tasks, if fewer than three agents run); the rest hold their first frame until one of those ends.

## Demo

`/agents-info demo` plays a scripted run of about two and a half minutes, paced so each card can be read, through the band and the panel, no model calls: the phases from plan to close, every savvy tier, Explore and a plain agent in their costumes, step bars, a planned task that starts, a worker flagged **Failed ×3** that recovers, a worker's question, the session's own **Needs input**, held and ended cards, a failed run and its round 2, and a shell, a monitor, a cron and a wakeup under Background, with their toasts. `/agents-info demo fun` plays the same run with sillier labels ("Build the crab-powered hero", "Tests that only pass on Fridays", "Deploy on a Friday at 4:59 pm?"); every costume stays, since each label keeps its role word.

It ends by itself and puts back the flow and agents that were showing before. Stop it sooner with `/agents-info demo stop` or the band's ✕. It does not start while a real agent runs, and a real `progress` call or subagent spawn stops it first (a refused spawn does not), so a show never mixes with a real run. Real background tasks stay listed through it, and a real question from the session stays up over the show's. A ■ on a demo row stops that row only, with no tool call. Toasts use the `language` setting; the cards' labels are English.

## Tools it adds

- `mcp__savvy-progress__progress`: the orchestrator reports the plan, phase and accepted tasks. Only the main session can: a call from a subagent is ignored, so a worker cannot rename, finish or reset the flow. Each task may also name its own `model` and `effort` (optional, up to 40 characters each), for workers that do not run on their tier's model. The flow's `running` count is the number of savvy workers running in the agent list, so a worker in the background counts until it ends.
- `mcp__savvy-progress__step`: a worker reports its own steps (`done`, `total`, `note`), and, with `failed`, why (`reason`, one sentence, clipped to 200 characters) and the exact error line (`error`, clipped to 300). The card's bar shows those steps, in the tier's colour (a plain agent's in its role's colour: implement cyan, review magenta, test lime, design rose, Explore slate); a worker that does not report has no bar, only its time. Each card also shows steps and time ("3/5 · 2:10") and one dim line with context and cost ("ctx 38% · ≈$0.31", or "ctx — · —" before the first request). The tool is listed up front rather than behind ToolSearch, and each `savvy-*` worker gets one line at the end of its brief asking for these reports, and for one last call with `done` equal to `total` before its final report; the `stepBrief` option extends that to other flow workers. A worker that answers without that last call is filled in to its total, unless its last step was failed or blocked or it never gave a total.

If savvy does not finish starting (registering a tool or the command fails), its tools or `/agents-info` may be missing. The error goes to the debug log on every attempt and to a toast once until a start works, and savvy tries again with the next prompt, spawn or `/agents-info`.

Cost is a rough estimate from token counts and a built-in per-model price table (`PRICES` in `hooks/pricing.ts`, list prices as of 2026-10-10), not a bill. Subagents normally write 5-minute cache entries, so cache writes are priced at the 5-minute rate (1.25x input); the part Claude Code reports as written for an hour is priced at the 1-hour rate (2x input). Where Claude Code does not report it, an agent on a 1-hour cache is underestimated there.

## Attention flags

A worker can ask for help through `step`:

- `failed: true` counts one failed attempt (test gate red, fix rejected, build broken); each such call adds one. At three the card is flagged **Failed ×N**, and N keeps counting. The streak resets when a `step` call without `failed` moves `done` on, or newly reaches `done >= total` (including by lowering `total` or setting it for the first time). A plain call that leaves `done` where it was does not reset it.
- `reason` and `error` go with `failed: true`: why this attempt failed, in one sentence (clipped to 200 characters), and the exact error line (clipped to 300). They are one pair: a failed call that gives either replaces both, and one that gives neither keeps the last pair. A `step` call that resets the streak clears them.
- `blocked: "<question>"` flags the card **Needs input** and shows the question under it. The worker's next `step` call without `blocked` clears it.

Only a running worker is flagged. When a run ends the flag goes; a failed streak of three or more stays in the card's meta as **failed ×N**.

A flagged card gets a static red label in the full panel, the compact panel (one extra line per flagged agent) and the terminal rows. The band above the prompt shows a red **⚠ N need(s) attention** chip next to the crew button, even with no flow running. The band draws above the bands of other mods (skins' rings, cache-tax), never in their place.

A toast fires on a crossing only: the failed count reaching three, or a new question (a different one from the question already showing). A single `step` call that does both toasts twice. A fourth failure or the same question again stays quiet; a question asked again after it cleared toasts. The question is cut to 120 characters in the toast.

The main session can need you too. The `sessionNeed` option (string, default `unasked`; options `unasked`, `off`, `both`, `ask`, `tool`) controls this. `unasked` and `off` both mean savvy watches nothing. With `ask` or `both`, while the main session's AskUserQuestion dialog is open, its first question (on one line, cut to 300 characters) becomes the session's need. savvy publishes it in the `need` atom (`{ text, since, source: 'ask' }`, or null when there is none). The panel then starts with one **Needs input** line, "Claude — <question>" (the same line on the terminal), and the band's **⚠ N need(s) attention** chip counts it, even with no flow and no agents. A new question toasts "needs input — <question>", cut to 120 characters. The need clears when the dialog's call returns, at your next prompt (typed, or from the phone), and when a new, resumed or cleared session starts. A compaction keeps it. Questions from a subagent are ignored, and so are dialogs another plugin opens with `$.ui.ask`. Watching the dialog adds no model tokens. With `tool` or `both`, the `progress` tool gains one property, `blocked` (string, the question the main session is waiting on you for; an empty string clears it). A call carrying only `blocked` sets the need atom with source `tool` (text on one line, cut to 300 characters, toast "needs input — <question>" on a new question) and does not start a flow or draw a band title. A subagent's call is ignored. Under `both`, the ask and tool paths both set the need. When the dialog's call returns it clears the need only if that is still the dialog's own question: a need set while the dialog was open stays, and an earlier tool question the dialog replaced does not come back. A `progress` call that repeats the current question keeps its original `since`; a different question starts a new one. This adds about 40 schema tokens to the model's context; under `unasked`, `off` and `ask` the schema is byte-identical to before.

## With clawpit

While the clawpit mod is loaded and has taken over (its `takeover` flag is on), savvy-progress stands down in two places: the band above the prompt draws nothing on the desktop, where clawpit draws its own, and the panel no longer opens by itself. The terminal, VS Code and mobile keep the band; any other surface is treated as the desktop. A panel that opened by itself before the takeover is closed once it sits as a tab behind another pane; one opened with `/agents-info` stays. The auto-open stand-down is session-wide, not per surface (known limit): a terminal attached to the same session gets no auto-open either. The tools, the atoms, the toasts and `/agents-info` keep working.

### Atom contract version

Other plugins read savvy's atoms (`flow`, `agents`, `background`, `need`, `stages`, `status`). Since 1.6.0 savvy also writes the version of that contract, plugin state `savvy-progress` / key `contract`, the number `1`; a missing key means `1`. The full contract (tools, settings, stage words, tiers, every atom and field, and how this version changes) is written down in [CONTRACT.md](../../CONTRACT.md).

## Panel behaviour

- The panel opens by itself when any subagent starts, once per flow (not while clawpit has taken over, see above); closing it is not undone until the next flow. The `autoOpen` option set to `savvy` limits that to savvy workers and plans.
- The panel lists Running, then Planned, then Background, and the Ended group last.
- A subagent that another subagent started (its spawn's `parentAgentId`) is drawn indented under that agent, recursively, indented at most 3 levels (deeper helpers share the third); agents the main session started stay top level. Running · N counts every running agent, helpers included; Ended · N counts every run in the ended groups. A helper that ended while its parent is still in Running counts only in the parent's toggle. A parent's row has a **▾ N** / **▸ N** toggle for its helpers: the group is open while any of them runs and closes once they all end, and a press holds until a helper starts or ends. The parent's own figures stay as they were; beside them (on a narrow desktop pane, beside the time, or left out when it does not fit), **tree ≈$X · Nk** is the cost and tokens of it and every helper below it. The totals count each run once. A group whose helper still runs keeps its parent in Running.
- If drawing the panel or the band fails, a dim line says `savvy-progress could not draw this pane: <kind>: <message>` instead of leaving it blank; the band keeps the bands of other mods under it.
- The group of runs that are no longer working is **Ended · N** (done and failed runs alike). Its header collapses it. A run that ends first stays in Running for a moment, with a still done or failed pose and "took m:ss" / "failed after m:ss", until your next prompt (typed, or from the phone over Remote Control; notifications and schedules don't count). Running agents come first, then the 6 that ended last; older finished runs go straight to Ended, so a long unattended run never pushes live work out of view. Then it moves to Ended, which collapses on its own once nothing runs; an expand you make stays until the next run ends. Background shells and monitors don't count as running agents here.
- A background subagent that ends its turn while its own background work (a shell, a monitor) still runs has not handed back: it stays in Running until it does, and its row in the `agents` state carries `waiting: true` meanwhile. A run that works again after it ended (resumed by a message) comes back to Running.
- A run stopped before it answered (interrupted, or a teammate killed) is drawn as **stopped**: a grey square and "stopped after m:ss", not the red cross of a failure. Its status is still `failed`; the agents state value says why in `endReason` (`aborted`, `killed`, or for a real failure `error` or `refusal`; none for a teammate the roster reports failed). A run that hits a turn limit cannot be told apart yet: Claude Code (2.1.330, 2.1.336) ends it with one of those same reasons.
- On the desktop the Ended group shows the 20 that ended last, agents and background rows alike, and a **+K more ended** line for the rest. The desktop drops a whole panel that grows too large, so when the cards would not fit, the panel draws as many as fit and one **+N more running**, **+N more planned** or **+K more ended** line; the terminal lists everything.
- Text colours meet 4.5:1 on the light and dark host backgrounds: per-theme tier colours, darker meta text, dark labels on the coloured pills, white on the red flag.
- A planned task of the `medium` tier is labelled `Opus · medium`, as the other tiers name their model and effort. A task given its own `model` or `effort` in `progress` shows those instead, each in place of its tier's part (`model: "sonnet"` on the medium tier reads `Sonnet · medium`); the tier keeps the colour and costume.
- After a turn that ends with a `/status` block, the header shows its `STATUS` line and `next gate: <first LEFT item>` (no gate line when nothing is left); a later turn without a block keeps it.

## Background

The panel also lists background work that is not a subagent, under **Background · N**:

- **Shells**: a Bash command run in the background (`run_in_background`, or sent there with Ctrl+B), with its command and running time in whole minutes, "<1m" in the first, then "1m", "2m".
- **Monitors**: the Monitor tool, with its description and running time, in the same minutes.
- **Scheduled**: CronCreate jobs (a `/loop` on an interval included), with the prompt and a countdown to the next run, "next in 4m", from the time CronCreate reports; and ScheduleWakeup (a dynamic `/loop`), with the reason and a countdown, "next in 12m". Either reads "due" once its time has passed. When Claude stops after a recurring job's run has passed, the panel asks CronList for its next run (one read-only call, which other mods' tool hooks also see; never while a run is still ahead) and keeps the run that passed as `lastAt`, so another mod can draw the countdown between them. A job still waiting for a busy session stays "due". A job with no reported time shows its schedule; if CronList is refused, the row keeps its last time and reads "due".

While no agent runs, running times and countdowns refresh once a minute, so a reading can be a minute behind; a cron that shows only its schedule refreshes nothing.

Workflows and subagents are not listed here; their agents are already crabs. A background task never opens the panel by itself, and the compact panel leaves background rows out.

Each running or scheduled row has a **Stop** button, a dim **■** that turns red on hover (ended rows don't); one press stops it, with no confirmation: TaskStop for a shell or a monitor, CronDelete for a cron job, ScheduleWakeup's `stop` for a dynamic `/loop`. If the call fails, the error is toasted and the row stays. Stop goes through Claude Code's normal permission check, so in some permission modes it may ask first or be refused.

A task's completion notification moves it to **Ended** with its duration, and the **Ended · N** count includes it; a failed one gets a red **failed** label there (history only: no attention chip). When Claude stops, the panel matches its rows against the session's in-flight tasks and crons: it adds what it missed and ends what is gone. A row it adds counts its time from that stop, crons show the raw cron expression (a recurring one also the next run CronList reports), and a monitor takes the type the engine lists it under, currently shell. A new, resumed or cleared session starts with an empty list, refilled at the next stop; a compaction keeps the list.

## Crab costumes

The savvy tiers (`fable`, `heavy`, `careful`, `medium`, `light`) each have a costume and a colour; any other subagent is a plain crab, and `Explore` is always the pirate.

A role costume replaces the tier's, and the card keeps the tier's colour. The role is read from the type's name (without a `plugin:` prefix), and only if that finds none, from the task description. The first role that matches wins, in this order:

| Role | Words |
| --- | --- |
| reviewer | review, audit, grill, verify, verification, critique, inspect |
| tester | test, qa, e2e, repro, reproduce |
| designer | design, ui, ux, mockup, impeccable, visual, style |
| implementer | implement, build, fix, add, refactor, code, develop, migrate, wire |

Words match whole, with a common ending (`-s`, `-es`, `-ed`, `-ing`, `-er`, `-ers`); a hyphen ends a match as well, so `claude-code-guide` is no implementer and "fix tests" is a tester.

## Omarchy theme

If `~/.local/state/omarchy/current/theme/colors.toml` exists, the panel and the band take its colours:

| Key | Used for |
| --- | --- |
| `foreground` | text |
| `accent` | the bar and the flow's dot |
| `dark_foreground` (else `muted`) | dim text |
| `red` | the attention flag |
| `selection` | tracks and dividers |
| `dark_background` (else `background`) | flag text |

A missing key keeps its default colour. A file with `mode = "light"` is ignored. On the desktop the text and track colours apply only while the host is in dark mode; `accent` and the terminal colours apply whenever a theme is loaded. The file is checked every 2 seconds while it exists (read again only when it changes) and every 60 seconds while it is missing, so a theme installed later is picked up.

While the skins mod has a dark skin on, its theme wins over the file, and a `/skin` switch redraws the panel and the band at once: its `dim` is the dim text. A light skin behaves like a light host: the file's accent and terminal colours still apply (they are your own pick and are not tied to the mode, with no contrast check against the skin) and none of the dark-mode panel colours are drawn. With the skin off the file applies again. Without skins installed, the file alone applies.

## Settings

`language`: `auto` (default), `en` or `ru`. `auto` follows Claude Code's `language` setting, then the system locale, and falls back to English. Set it in `/config`, or in `~/.claude/settings.json`, keyed `<name>@<marketplace>` as shown (the bare `savvy-progress` key is for a plugin loaded with `--plugin-dir`):

```json
{ "pluginConfigs": { "savvy-progress@claude-kit": { "options": { "language": "ru" } } } }
```

`autoOpen`: `any` (default) or `savvy`. With `any` the panel opens by itself, once per flow, when any subagent starts or a plan is reported. With `savvy` only a `savvy-*` worker or a plan opens it. While clawpit has taken over, neither opens it. `/agents-info` toggles it either way.

`showCost`: boolean, default `true`. When `false`, savvy leaves the approximate cost (the ≈$ figure) out of its own drawing: the compact header, the card dim line (which then reads "ctx 38%" alone), the panel totals line and the summary alt text. The cost is still computed and written to the agents atom.

`sessionNeed`: string, default `unasked`. Whether savvy watches the main session's AskUserQuestion dialog (`ask`), or takes a `blocked` question from the `progress` tool (`tool`), or both; see "Attention flags".

`stepBrief`: `savvy` (default) or `flow`. With `savvy`, only `savvy-*` workers get the step-reporting line at the end of their brief. With `flow`, any other agent also gets a conditional version of it when its description names a task of the unfinished flow (the same title match that moves the bar), unless it is a resume, a fork or a teammate, or its prompt already names the step tool. That version asks for `step` calls only if the tool is in the agent's tool list, and says that findings or a red gate the agent was asked to report are not a failure. A custom agent type with a `tools:` list reports steps only if you add `mcp__savvy-progress__step` to that list. Token cost: none at `savvy`; at `flow`, about 160 tokens per matched spawn, plus about 50 per `step` call the agent makes. `savvy-*` briefs are the same in both modes.

`watch`: string list, default `[]`. It lists globs (`*`, `**`, `?`) of plan files, and a relative glob is resolved against the session's directory. Paths and globs are matched with `\` read as `/`, and a glob that starts with `/`, `\` or a drive letter (`C:\`, `C:/`) is absolute, so Windows paths match too; a file flow's `source` is the path with `/` separators. After the main session Edits or Writes a matching file, its markdown checkboxes become the flow (LF or CRLF line endings): only the shallowest indent counts, the title is the first `# ` heading or else the file name, and the flow finishes when every box is checked. `done` never drops when a box is unchecked, and a new unchecked box reopens a finished flow. A wildcard-free entry is also read at session start if the file exists. A non-finished flow reported through `progress` wins over a file, and an earlier entry outranks a later one, so list a summary file before its detail files. A file flow does not open the agents panel. Edits from subagents, Bash or an outside editor are not seen. Empty: nothing is watched and no hook is registered. Example: `watch: ["docs/plan.md"]`.

`statusWords`: string list, default `[]`, of `word=done`, `word=skip` or `word=<phase>` entries. When a watched file has no checkboxes, a block of `key: word` lines in which one word is configured becomes the tasks: each key is a task, `done` ticks it, `skip` leaves it out, and the furthest phase mapped by a task that is not done sets the phase (forward only). Empty: that shape is never read. Both options add no model tokens.

On Claude Code 2.1.314 the list settings (`stages`, `watch`, `statusWords`) may not show as rows in `/config` (2.1.314 does not draw list settings). Set them in `settings.json` under `pluginConfigs`. An installed plugin's key is `<name>@<marketplace>`; the bare name `savvy-progress` (or `savvy-progress@inline`) applies only to a plugin loaded from a folder with `--plugin-dir`:

```json
{ "pluginConfigs": { "savvy-progress@claude-kit": { "options": { "watch": ["docs/plan.md"], "statusWords": ["finished=done"] } } } }
```

Install instructions are in the [repository README](../../README.md).
