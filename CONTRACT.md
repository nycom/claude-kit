# claude-kit contract

The names and shapes other plugins, skills and forks build on. Contract version **1**.

**Additive only.** A new name, option or optional field may be added: add it here in the same PR. Renaming or removing anything below, changing a default, or changing a field's type or unit is a break. Try, in order: add a new name beside the old one; an opt-in setting that keeps today's default; write both shapes gated on the contract version; ask the owner.

What guards it:

- `plugins/savvy-progress/tests/contract.test.ts`: tools, params, tiers, default stage words, the label rule, the contract version, and every atom key with the fields a scripted run fills. Nine optional fields need a run of their own and are pinned by the types and their own tests: `AgentRun.teammateId` (`teammates.test.ts`), `AgentRun.endReason` (`stopped.test.ts`), `AgentRun.waiting` (`waiting.test.ts`), `AgentRun.notOk` (`rejected-merge.test.ts`), `AgentRun.parentId` and `Panel.groups` (`nesting.test.ts`), `Flow.source` (`watch.test.ts`), `BackgroundTask.endedAt` and `lastAt` (`background.test.ts`). `theme` is pinned by `theme.test.ts`.
- `plugins/savvy-progress/tests/defaults.test.ts`: the exact registration text at default options.
- `.github/scripts/contract.sh`: the settings below against `plugin.json`, and the default stage words in code against `plugin.json`.
- `.github/scripts/registered.sh`: the tools and commands each mod registers, on the newest pinned Claude Code.
- `.github/scripts/tiers.sh`: each `savvy-<tier>` agent's model and effort against the panel's tier table.

## Contract version

- **Where:** plugin state, plugin `savvy-progress`, key `contract`: `read($, { plugin: 'savvy-progress', key: 'contract' })`. A key of its own: no atom changes shape.
- **Type and value:** a number, `1`, written at boot (again after a reload, always the same value).
- **Missing:** treat it as `1`. Builds up to savvy-progress 1.5.0 write no key and ship the same shapes.
- **Changes:** the number goes up only when an atom changes shape. A new optional field keeps it. `2` is held for the headless savvy, whose UI moves to clawpit.

## Marketplace and tags

- The marketplace is named `claude-kit`. Settings are keyed `<plugin>@claude-kit`, so the name never changes.
- Each release is tagged `<name>-v<version>` and, since savvy-progress 1.6.0, also `<name>--v<version>` on the same commit. Tags are never moved.

## savvy-progress

### Tools

`mcp__savvy-progress__progress`, for the main session (a call carrying an `agentId` is ignored):

- `title` string, `total` integer >= 0, `done` integer >= 0, `finished` boolean
- `phase`: `plan`, `design`, `delegate`, `review`, `close`
- `tasks[]`: `{ title, tier, after[], model?, effort? }`; `title` and `tier` are required
- `blocked` string, registered only when `sessionNeed` is `tool` or `both`
- Limits: 200 tasks, 20 `after` entries, 120-character titles. An unknown tier is stored as `''`.

`mcp__savvy-progress__step`, for subagents: `done` (required, >= 0), `total` (>= 1), `note`, `failed`, `reason`, `error`, `blocked`.

The text of the step brief appended to spawn prompts is not contract; the tool names and params are.

### Commands

- `/agents-info`: no argument toggles the pane; `open`, `demo`, `demo fun`, `demo stop` (or `stop`).

### Settings

`plugin.json` `userConfig`, each key with its default and its options. `contract.sh` compares this block with `plugin.json`:

<!-- settings:savvy-progress -->
```json
{
  "language": { "default": "auto", "options": ["auto", "en", "ru"] },
  "autoOpen": { "default": "any", "options": ["savvy", "any"] },
  "showCost": { "default": true },
  "sessionNeed": { "default": "unasked", "options": ["unasked", "off", "both", "ask", "tool"] },
  "stages": { "default": ["implement=delegate", "review=review", "fix=review", "validate=review", "recheck=review", "merge=close+done", "docs=close+finish"] },
  "watch": { "default": [] },
  "statusWords": { "default": [] },
  "stepBrief": { "default": "savvy", "options": ["savvy", "flow"] }
}
```
<!-- /settings:savvy-progress -->

### Stage words and the label rule

An agent's label is its Agent tool `description`, written `<task> <verb>`:

- A label belongs to a task when it equals the task title or starts with `title + ' '`. The longest title wins.
- The stage word is the word right after the title. It moves the phase forward, never back.
- `+done`: when an agent whose stage word has `+done` ends `done`, its task ticks done, unless a work-stage agent on the same task started after it ended, or (since savvy-progress 1.8.5) its last structured answer carried `ok: false` (`AgentRun.notOk`).
- `+finish` reads the label's last word. The flow finishes when such an agent ends `done`, every task is done, and no finishing or task-matching agent is still running. So `<n> docs` finishes the flow; `<n> docs validate` does not.

The default words are the `stages` default above: `implement`, `review`, `fix`, `validate`, `recheck`, `merge`, `docs`.

### Tiers

`fable`, `heavy`, `careful`, `medium`, `light`. A savvy worker is an agent whose type, after one optional `<plugin>:` prefix, starts with `savvy-`. The agents live in savvy-flow:

| agent | model | effort |
| --- | --- | --- |
| `savvy-fable` | fable | high |
| `savvy-heavy` | opus | xhigh |
| `savvy-careful` | opus | high |
| `savvy-medium` | opus | medium |
| `savvy-light` | opus | low |

### Atoms

Plugin state under `savvy-progress` (types in `plugins/savvy-progress/types/index.d.ts`):

- `flow`: `Flow | null`: `title, total, done, running, phase, isFinished, tasks[{title, tier, after[], model?, effort?}], doneTitles?, source?`
- `agents`: `AgentRun[]`, the last 200: `id, agentId?, teammateId?, type, description, model, modelFamily?, modelVersion?, modelLong?, effort?, status (running, done, failed), startedAt, endedAt?, contextTokens, contextMax, tokens, costUsd, steps, round, stepDone?, stepTotal?, stepNote?, failedAttempts?, failNote?, failLine?, blocked?, heldDone?, endReason?, parentId?, waiting?, notOk?`
  - `costUsd` is US dollars, an estimate from token counts. `tokens` leaves out cache reads.
  - `parentId` (since savvy-progress 1.8.0) is the `agentId` of the agent whose loop spawned this run, from the spawn's `parentAgentId`. Absent when the main loop spawned it, and on runs from older builds.
  - `waiting` (since savvy-progress 1.8.3) is `true` on a `running` run whose turn ended while the host still lists it (its own background work, a shell or a monitor, runs on): it has not handed back. It clears when the run works again or ends. Absent on every other run and on runs from older builds.
  - `notOk` (since savvy-progress 1.8.5) is `true` on a run whose last structured answer, the `StructuredOutput` call a workflow agent answers with, carried `ok: false`, as a merge agent's does when it rejects the merge. Such a run's `+done` stage ticks nothing. A later structured answer without `ok: false` clears it; it stays through a resume until then. Absent on every other run and on runs from older builds.
  - `endReason` (since savvy-progress 1.7.0) says why a `failed` run ended: `aborted` whenever the host marks the turn aborted, else its `turn.complete` reason (`error` or `refusal`), or `killed` for a teammate the roster reports killed. Absent on other runs, on a teammate the roster reports failed, on a run that works again, and on runs from older builds. The status stays `failed`; savvy draws `aborted` and `killed` as stopped.
- `background`: `BackgroundTask[]`: `id, kind (shell, monitor, cron, wakeup), text, status (running, scheduled, done, failed), startedAt, endedAt?, schedule?, nextAt?, lastAt?`
- `need`: `{ text, since, source: ask | tool } | null`
- `stages`: the validated stage entries, `word=phase[+done][+finish]`, lower-case
- `status`: `{ header, gate } | null`
- `mainTurn`: boolean
- `now`: number (ms)
- `panel`: `{ isCompact, isDoneCollapsed, autoOpenedFor, groups? }` (`groups`, since savvy-progress 1.8.0: the nested-agent groups toggled by hand, by parent run id, each the helper state its press was made in)
- `theme`: a partial palette or `null`
- `contract`: number, see above

savvy also reads `skins.theme` and `clawpit.takeover`.

## session-band

- Command `/session_data`: no argument toggles the band; `demo <minutes>`, `width`.
- Atoms under `session-band`: `stats { turn, speed, turnCost, total, context, costAtStart }` (`context` is a percent from 0 to 100, of the auto-compact window when the host reports one, since 0.2.4), `cache { expiresAt, secondsLeft, source?, armedSeconds? }`, `isHidden`, `isBusy`, `warned`.

## Surface list

One name per line, `<owner>.<kind>:<name>`, append-only. It is documentation, kept by review: no check reads it yet. The kinds are `tool`, `param`, `command`, `setting`, `atom`, `field`, `stage`, `tier`, `behaviour`, `agent` and `marketplace`. Extract it with
`sed -n '/^contract 1$/,/^```$/p' CONTRACT.md | sed '$d'`.

```text
contract 1
claude-kit.marketplace:claude-kit
savvy-progress.tool:progress
savvy-progress.param:progress.title
savvy-progress.param:progress.total
savvy-progress.param:progress.done
savvy-progress.param:progress.phase
savvy-progress.param:progress.finished
savvy-progress.param:progress.tasks
savvy-progress.param:progress.tasks.title
savvy-progress.param:progress.tasks.tier
savvy-progress.param:progress.tasks.after
savvy-progress.param:progress.tasks.model
savvy-progress.param:progress.tasks.effort
savvy-progress.param:progress.blocked
savvy-progress.tool:step
savvy-progress.param:step.done
savvy-progress.param:step.total
savvy-progress.param:step.note
savvy-progress.param:step.failed
savvy-progress.param:step.reason
savvy-progress.param:step.error
savvy-progress.param:step.blocked
savvy-progress.command:agents-info
savvy-progress.setting:language
savvy-progress.setting:autoOpen
savvy-progress.setting:showCost
savvy-progress.setting:sessionNeed
savvy-progress.setting:stages
savvy-progress.setting:watch
savvy-progress.setting:statusWords
savvy-progress.setting:stepBrief
savvy-progress.stage:implement
savvy-progress.stage:review
savvy-progress.stage:fix
savvy-progress.stage:validate
savvy-progress.stage:recheck
savvy-progress.stage:merge
savvy-progress.stage:docs
savvy-progress.tier:fable
savvy-progress.tier:heavy
savvy-progress.tier:careful
savvy-progress.tier:medium
savvy-progress.tier:light
savvy-progress.atom:flow
savvy-progress.atom:agents
savvy-progress.atom:background
savvy-progress.atom:need
savvy-progress.atom:stages
savvy-progress.atom:status
savvy-progress.atom:mainTurn
savvy-progress.atom:now
savvy-progress.atom:panel
savvy-progress.atom:theme
savvy-progress.atom:contract
savvy-progress.field:Flow.title
savvy-progress.field:Flow.total
savvy-progress.field:Flow.done
savvy-progress.field:Flow.running
savvy-progress.field:Flow.phase
savvy-progress.field:Flow.isFinished
savvy-progress.field:Flow.tasks
savvy-progress.field:Flow.doneTitles
savvy-progress.field:Flow.source
savvy-progress.field:PlannedTask.title
savvy-progress.field:PlannedTask.tier
savvy-progress.field:PlannedTask.after
savvy-progress.field:PlannedTask.model
savvy-progress.field:PlannedTask.effort
savvy-progress.field:AgentRun.id
savvy-progress.field:AgentRun.agentId
savvy-progress.field:AgentRun.teammateId
savvy-progress.field:AgentRun.type
savvy-progress.field:AgentRun.description
savvy-progress.field:AgentRun.model
savvy-progress.field:AgentRun.modelFamily
savvy-progress.field:AgentRun.modelVersion
savvy-progress.field:AgentRun.modelLong
savvy-progress.field:AgentRun.effort
savvy-progress.field:AgentRun.status
savvy-progress.field:AgentRun.startedAt
savvy-progress.field:AgentRun.endedAt
savvy-progress.field:AgentRun.contextTokens
savvy-progress.field:AgentRun.contextMax
savvy-progress.field:AgentRun.tokens
savvy-progress.field:AgentRun.costUsd
savvy-progress.field:AgentRun.steps
savvy-progress.field:AgentRun.round
savvy-progress.field:AgentRun.stepDone
savvy-progress.field:AgentRun.stepTotal
savvy-progress.field:AgentRun.stepNote
savvy-progress.field:AgentRun.failedAttempts
savvy-progress.field:AgentRun.failNote
savvy-progress.field:AgentRun.failLine
savvy-progress.field:AgentRun.blocked
savvy-progress.field:AgentRun.heldDone
savvy-progress.field:AgentRun.endReason
savvy-progress.field:AgentRun.parentId
savvy-progress.field:AgentRun.waiting
savvy-progress.field:AgentRun.notOk
savvy-progress.field:BackgroundTask.id
savvy-progress.field:BackgroundTask.kind
savvy-progress.field:BackgroundTask.text
savvy-progress.field:BackgroundTask.status
savvy-progress.field:BackgroundTask.startedAt
savvy-progress.field:BackgroundTask.endedAt
savvy-progress.field:BackgroundTask.schedule
savvy-progress.field:BackgroundTask.nextAt
savvy-progress.field:BackgroundTask.lastAt
savvy-progress.field:SessionNeed.text
savvy-progress.field:SessionNeed.since
savvy-progress.field:SessionNeed.source
savvy-progress.field:Panel.isCompact
savvy-progress.field:Panel.isDoneCollapsed
savvy-progress.field:Panel.autoOpenedFor
savvy-progress.field:Panel.groups
savvy-progress.field:status.header
savvy-progress.field:status.gate
savvy-progress.behaviour:a label belongs to a task when it equals the title or starts with title plus a space
savvy-progress.behaviour:+finish reads the label's last word
savvy-flow.agent:savvy-fable
savvy-flow.agent:savvy-heavy
savvy-flow.agent:savvy-careful
savvy-flow.agent:savvy-medium
savvy-flow.agent:savvy-light
session-band.command:session_data
session-band.atom:stats
session-band.atom:cache
session-band.atom:isHidden
session-band.atom:isBusy
session-band.atom:warned
session-band.field:Stats.turn
session-band.field:Stats.speed
session-band.field:Stats.turnCost
session-band.field:Stats.total
session-band.field:Stats.context
session-band.field:Stats.costAtStart
session-band.field:Cache.expiresAt
session-band.field:Cache.secondsLeft
session-band.field:Cache.source
session-band.field:Cache.armedSeconds
```

## Changes

- 2026-12-05: this file. Contract 1 written down as shipped in savvy-progress 1.6.0, session-band 0.2.3 and savvy-flow 1.2.2. Nothing changed. session-band 0.2.4 ships beside it with no new or renamed name: a reload fix, and `stats.context` counts against the auto-compact window when the host reports one (still a percent, 0 to 100).
- 2026-12-05: savvy-progress 1.7.0 adds the optional `AgentRun.endReason`. No other change; the contract version stays 1.
- 2026-12-05: session-band 0.2.6: on a resumed session `stats.turn` counts on from the resumed turns, as `stats.total` already counts their cost. No name, field or type changes; the contract version stays 1.
- 2026-12-06: savvy-progress 1.8.0 adds the optional `AgentRun.parentId` and `Panel.groups`. No other change; the contract version stays 1.
- 2026-12-14: savvy-progress 1.8.2: `AgentRun.contextMax` is the compaction window (the host's `rawMaxTokens`), no longer the auto-compact threshold below it, so an agent's context reads as clawpit's dial does; after an agent compacts, `contextTokens` is its size after until its next request. No name, field or type changes; the contract version stays 1.
- 2026-12-14: savvy-progress 1.8.3 adds the optional `AgentRun.waiting`: a subagent that ends its turn while waiting on its own background work stays `running` instead of turning `done`. No other change; the contract version stays 1.
- 2026-12-19: savvy-progress 1.8.4: `AgentRun.costUsd` prices an agent's cache writes at the 5-minute rate (1.25x input) instead of the 1-hour rate (2x); the part the host reports as written for an hour keeps the 1-hour rate. Values only: no name, field, type or unit changes; the contract version stays 1.
- 2026-12-19: savvy-progress 1.8.5 adds the optional `AgentRun.notOk`, and the `+done` rule gains one exception: an agent whose last structured answer carried `ok: false`, as a rejected merge's does, no longer ticks its task. Stage words, labels and every other name are unchanged; the contract version stays 1.
