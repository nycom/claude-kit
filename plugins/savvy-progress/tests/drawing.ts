import { mock } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

// The surface module a looping desktop drawing goes through, as the drawn tree names it.
export const MARK = 'hooks/mark.tsx'

// A drawing's image props: an Svg's own, or a mark Client's (mark.tsx draws its props as an Svg).
export const imgOf = <P = { source?: string; alt?: string }>(n?: { type: string; props?: P & { module?: string; props?: P } }): P | undefined =>
  n?.type === 'Svg' ? n.props : n?.props?.module === MARK ? n.props.props : undefined

// What every pane test shares: the types, the props a surface mounts with, a mocked host with a
// frozen clock, and the calls that start and end an agent or a background shell.
export type $T = Parameters<TestBody>[0]
export type OnT = Parameters<TestBody>[1]
// A mounted Pane or band on a surface that draws Clients, as a helper that reads either takes it;
// `redraw` takes each component's own props, so it is left out.
export type Drawing = Omit<Mounted<'desktop' | 'terminal'>, 'redraw'>

export const T0 = Date.UTC(2026, 9, 9, 12, 2, 0)
export const PROPS = { bodyColumns: 120, hasSurvey: false, maxRows: 5 } as never

// The calls savvy's boot makes, answered, for a host that toasts: a boot that fails toasts once.
export const answerBoot = (on: OnT) => {
  mock.env(on, { HOME: '/home/k' })
  on('tool.register', (_$, e) => ({ value: { tool: e.name } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
}

// The host answers a spawn with w1, w2, ... and a background Bash with b1, b2, ...
export const setup = (on: OnT) => {
  const clock = mock.clock(on, { now: T0 })
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  let agent = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `w${++agent}` }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  let task = 0
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: `b${++task}` } }))
  return clock
}

export const spawn = ($: $T, description: string, subagentType = 'general-purpose') =>
  $.agent.spawn({ tool_use_id: description, prompt: '', description, subagentType, provider: 'claude', parentModel: 'x', background: false, fork: false } as never)
// An agent's turn ends. By default the user then sends the next prompt, which ends the finish hold
// and moves the run to Ended; `release: false` keeps it held in Running.
export const end = async ($: $T, agentId: string, reason = 'answer', release = true) => {
  await $.turn.complete({ reason, answer: '', durationMs: 0, isAborted: false, turnId: agentId, agentId } as never)
  if (release) await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } } as never)
}
export const bash = ($: $T, command = 'npm run dev -- --port 5173') => $.tool.call({ tool: 'Bash', command, run_in_background: true } as never)
export const finish = ($: $T, id: string) =>
  $.prompt.submit({
    text: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>`,
    origin: { kind: 'task-notification' },
    wait: false,
  } as never)

// A drawn node, with every prop any test reads.
type Img = { source?: string; alt?: string; width?: number; height?: number }
export type Node = {
  type: string
  key?: string
  text?: string
  props?: Img & { key?: string; module?: string; position?: string; props?: Img & { label?: string } }
  children?: (Node | string)[]
}
