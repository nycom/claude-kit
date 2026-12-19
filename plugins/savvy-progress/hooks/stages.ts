// The flow's vocabulary: phases, the step brief, task titles, the task limits and the stage words agent labels move the band with.
import type { AgentRun, Flow, Phase, PlannedTask } from '../types'
import { norm } from './strings'

export const STEP_TOOL = 'mcp__savvy-progress__step'
// Added to the end of each savvy worker's brief. Their system prompt words step
// reporting as a condition ("if the step tool appears among your tools") and they
// skip it even with the tool listed; the same request in the brief is followed.
const STEP_BRIEF = `

Progress reporting: before any other work, call \`${STEP_TOOL}\` with \`total\` (your plan in 3-8 steps) and \`done: 0\`; call it again with \`done\` and a few-word \`note\` as each step finishes. When the task is done, make one last call right before your final report with \`done\` equal to \`total\`; if you stop blocked or partially done, leave \`done\` where it is. It only draws a progress bar. When an attempt fails, call it with failed: true, reason (one sentence) and error (the exact error line).`
// stepBrief 'flow': the brief for any other type whose label names a planned task. Conditional, since a type
// with a `tools:` list cannot call the step tool; and a result it was asked for (findings, a red gate) is not a failure.
const STEP_BRIEF_ANY = `

Progress reporting (optional): if \`${STEP_TOOL}\` is in your tool list, call it before other work with \`total\` (your plan in 3-8 steps) and \`done: 0\`, then again with \`done\` and a few-word \`note\` as each step finishes; it only draws a progress bar. If it is not in your tool list, ignore this paragraph and do not mention it. Use \`failed: true\` (with \`reason\` and \`error\`) only when your own attempt at the task failed and you could not complete it. A result you were asked to produce (review findings, a gate you were told to run that came back red, a failing test you were told to report) is not a failure: put it in your answer.`

export const PHASES: readonly Phase[] = ['plan', 'design', 'delegate', 'review', 'close']

export const blank = (): Flow => ({
  title: 'savvy-flow',
  total: 0,
  done: 0,
  running: 0,
  phase: 'plan',
  isFinished: false,
  tasks: [],
})

// A savvy worker, by its name past one optional `<plugin>:` prefix: the plugin is named
// `savvy-flow` itself, so `savvy-flow:general-purpose` is not one and `x:savvy-medium` is.
export const isSavvy = (type: string): boolean => type.replace(/^[^:]*:/, '').startsWith('savvy-')

export type Planned = PlannedTask & { n: number }

// The task an agent description belongs to: it equals the title or starts with it as a whole word.
// Of several titles that fit, the longest wins, so "kit-pr2 review" is kit-pr2's and not kit's.
const titleOf = (titles: string[], description: string): string | undefined => {
  const d = norm(description)
  return titles.map(norm).filter(t => d === t || d.startsWith(`${t} `)).sort((a, b) => b.length - a.length)[0]
}

// What a spawn's prompt gets appended: savvy-* workers keep today's rule in every mode; under stepBrief
// 'flow', a fresh agent whose label names a task of the unfinished flow gets the conditional brief.
type SpawnLike = { subagentType: string; prompt: string; description: string; resume?: unknown; fork?: boolean; isTeammate?: boolean }
export const briefFor = (e: SpawnLike, f: Flow | null, mode: unknown): string => {
  if (e.prompt.includes(STEP_TOOL)) return ''
  if (isSavvy(e.subagentType)) return STEP_BRIEF
  if (mode !== 'flow' || e.resume || e.fork || e.isTeammate || !f || f.isFinished || !f.tasks?.length) return ''
  return titleOf(f.tasks.map(t => t.title), e.description) ? STEP_BRIEF_ANY : ''
}

// Labels move the bar on their own: "<task> <word> ...". The words come from the `stages` option, entries
// "word=phase[+done][+finish]": `+done` counts the task done when such an agent answers, unless its structured
// answer said ok: false; `+finish` finishes the flow when an agent whose last word it is answers after every
// task is done. Only labels that name a planned task move it; a coordinator call still overwrites.
type Stage = { phase: Phase; isDone: boolean; isFinish: boolean }
let stages: Record<string, Stage> = {}
export let stageEntries: string[] = []
export let stageIgnored: string[] = []

export const parseStages = (list: readonly string[]): void => {
  const table = new Map<string, Stage & { entry: string }>()
  const ignored: string[] = []
  for (const raw of list) {
    const [head = '', ...marks] = String(raw).toLowerCase().split('+').map(m => m.trim())
    const [w = '', phase = ''] = head.split('=')
    const word = norm(w)
    const stage = { phase: phase.trim() as Phase, isDone: marks.includes('done'), isFinish: marks.includes('finish') }
    if (!word || word.includes(' ') || head.split('=').length !== 2 || !PHASES.includes(stage.phase) || marks.some(m => m !== 'done' && m !== 'finish')) {
      ignored.push(String(raw))
      continue
    }
    if (table.has(word)) ignored.push(`${table.get(word)?.entry} (replaced by a later "${word}")`)
    table.set(word, { ...stage, entry: `${word}=${stage.phase}${stage.isDone ? '+done' : ''}${stage.isFinish ? '+finish' : ''}` })
  }
  stages = Object.fromEntries([...table].map(([k, { entry: _, ...v }]) => [k, v]))
  stageEntries = [...table.values()].map(v => v.entry)
  stageIgnored = ignored
}
const stageOf = (titles: string[], description: string): { task: string; word: string } | undefined => {
  const task = titleOf(titles, description)
  return task === undefined ? undefined : { task, word: norm(description).slice(task.length).trim().split(' ')[0] ?? '' }
}
const isFinishing = (a: AgentRun): boolean => stages[norm(a.description).split(' ').pop() ?? '']?.isFinish === true
// A configured word that neither ticks nor finishes: such an agent works on its task.
const isWorkStage = (word: string): boolean => {
  const stage = stages[word]
  return !!stage?.phase && !stage.isDone && !stage.isFinish
}

// `run` is the agent that just spawned or ended. Phase only moves forward; done drops only when work
// starts again on a ticked task (a merge that was sent back).
export const autoFlow = (f: Flow | null, list: AgentRun[], run: AgentRun | undefined): Flow | null => {
  if (!f || f.isFinished || !f.tasks?.length || !run) return f
  const titles = f.tasks.map(t => t.title)
  if (run.status === 'running') {
    const at = stageOf(titles, run.description)
    const phase = stages[at?.word ?? '']?.phase
    const moved = phase && PHASES.indexOf(phase) > PHASES.indexOf(f.phase) ? { ...f, phase } : f
    // A file's checked boxes stand.
    if (f.source || !at || !isWorkStage(at.word) || !f.doneTitles?.includes(at.task)) return moved
    return { ...moved, done: Math.max(0, f.done - 1), doneTitles: f.doneTitles.filter(t => t !== at.task) }
  }
  // A file flow counts its checked boxes only: an agent that ends can neither lift nor finish it.
  if (f.source) return f
  // A ticked title stays ticked after its agent leaves the list. A +done agent still listed ticks only
  // if no work on its task started after it ended and its structured answer did not say ok: false.
  const isRedone = (task: string, since: number) =>
    list.some(a => {
      const at = stageOf(titles, a.description)
      return at?.task === task && isWorkStage(at.word) && a.startedAt > since
    })
  const ticked = list.filter(a => {
    const at = a.status === 'done' && !a.notOk ? stageOf(titles, a.description) : undefined
    return at && stages[at.word]?.isDone && !isRedone(at.task, a.endedAt ?? Infinity)
  })
  const merged = new Set([...(f.doneTitles ?? []), ...ticked.map(a => stageOf(titles, a.description)?.task)])
  const doneTitles = [...merged] as string[]
  const done = Math.max(f.done, Math.min(f.total, merged.size))
  const isFinished =
    done > 0 && done === f.total && isFinishing(run) && run.status === 'done' && !list.some(a => a.status === 'running' && (isFinishing(a) || titleOf(titles, a.description) !== undefined))
  return done === f.done && doneTitles.length === (f.doneTitles?.length ?? 0) && !isFinished ? f : { ...f, done, ...(doneTitles.length ? { doneTitles } : {}), ...(isFinished ? { isFinished, phase: 'close' as const } : {}) }
}

// Running savvy workers, read from the agent list. A worker runs in the background by default, so the
// Agent call returns as it starts: a count kept around that call never saw one running.
export const withRunning = (f: Flow | null, list: AgentRun[]): Flow | null => {
  if (!f) return f
  const running = list.filter(a => a.status === 'running' && isSavvy(a.type)).length
  return running === f.running ? f : { ...f, running }
}

// A savvy worker raises the band even before a plan is reported, and moves a planning flow on.
export const raised = (f: Flow | null, type: string): Flow | null => {
  if (!isSavvy(type)) return f
  const base = f && !f.isFinished ? { ...blank(), ...f } : blank()
  return base.phase === 'plan' ? { ...base, phase: 'delegate' } : base
}

export const plannedOf = (f: Flow | null, list: AgentRun[]): Planned[] => {
  if (!f || f.isFinished) return []
  const tasks = f.tasks ?? []
  const started = new Set([...(f.doneTitles ?? []), ...list.map(a => titleOf(tasks.map(t => t.title), a.description))])
  return tasks.map((t, i) => ({ ...t, n: i + 1 })).filter(t => !started.has(norm(t.title)))
}

// The tools' schemas are advice to the model, not a check: what a call may ask
// the band and the panel to draw is bounded by these limits.
export const MAX_TASKS = 200
export const MAX_AFTER = 20
export const MAX_TITLE = 120
