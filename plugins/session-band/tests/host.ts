import { mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

export type $T = Parameters<TestBody>[0]
export type OnT = Parameters<TestBody>[1]

export const T0 = Date.UTC(2026, 11, 4, 12, 0, 0)
export const MINUTE = 60_000
export const HOME = '/Users/k'
const PROPS = { bodyColumns: 120, hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, scroll: { offset: 0, bodyRows: 5 }, view: {} } as never

// A host with a frozen clock and a session cost the test sets. Of the files asked
// about, only those in `files` exist; the notifier app runs and exits 0,
// PushNotification records what it was asked to send, and the usage reports the
// prompt cache in `promptCache`, none unless the test sets it. A usage read that asks for a
// breakdown gets `breakdown` (none unless set), or throws while `isBreakdownDown`, and is counted in `breakdownReads`.
// The context holds `tokens` of a 1M window (10%). Registered commands are kept in
// `commands`; `isRegistryDown` makes registering throw. The session's prompt count is `turns`, 0 unless set;
// `isTurnsDown` makes reading it throw.
export const setup = (on: OnT, files: (path: string) => boolean = () => false) => {
  const clock = mock.clock(on, { now: T0 })
  mock.env(on, { HOME })
  // `gate`, when set, holds the next usage read (with the promptCache of its start): `taken` runs as it is held, until `wait` settles.
  const host = { breakdown: undefined as unknown, breakdownReads: 0, isBreakdownDown: false, tokens: 100_000, commands: [] as string[], isRegistryDown: false, usd: 0, pushed: [] as string[], ran: [] as string[][], promptCache: undefined as unknown, usageReads: 0, turns: 0, isTurnsDown: false, gate: undefined as { wait: Promise<void>; taken: () => void } | undefined }
  on('session.usage', async (_$, e) => {
    host.usageReads += 1
    const isBreakdown = (e as { breakdown?: string }).breakdown !== undefined
    if (isBreakdown) host.breakdownReads += 1
    if (isBreakdown && host.isBreakdownDown) throw new Error("the context breakdown isn't available over this remote connection")
    const promptCache = host.promptCache
    const gate = host.gate
    host.gate = undefined
    if (gate) {
      gate.taken()
      await gate.wait
    }
    return { value: { cost: { usd: host.usd }, context: { percent: Math.round(host.tokens / 10_000), tokens: host.tokens, window: 1_000_000, ...(isBreakdown && host.breakdown !== undefined ? { breakdown: host.breakdown } : {}) }, ...(promptCache === undefined ? {} : { promptCache }) } } as never
  })
  on('session.turns', () => {
    if (host.isTurnsDown) throw new Error('no session bound')
    return { value: host.turns } as never
  })
  on('session.cwd', () => ({ value: '/work/demo' }) as never)
  on('session.id', () => ({ value: 'session-1' }) as never)
  on('fs.exists', (_$, e) => ({ value: files((e as { path: string }).path) }) as never)
  on('process.run', (_$, e) => {
    host.ran.push((e as { argv: string[] }).argv)
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  on('tool.call', { tool: 'PushNotification' }, (_$, e) => {
    host.pushed.push((e as { message: string }).message)
    return { result: { pushSent: true, localSent: false } } as never
  })
  on('command.register', (_$, e) => {
    if (host.isRegistryDown) throw new Error('registry down')
    host.commands.push((e as { name: string }).name)
    return { value: undefined } as never
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('turn.start', (_$, e) => ({ turnId: (e as { turnId: string }).turnId }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  return { clock, host }
}

export const start = ($: $T) => $.session.start({ cwd: '/work/demo', source: 'startup' } as never)
export const turnStart = ($: $T, agentId?: string) => $.turn.start({ turnId: agentId ?? 'main', ...(agentId ? { agentId } : {}) } as never)
export const turnComplete = ($: $T, agentId?: string) =>
  $.turn.complete({ reason: 'answer', answer: '', durationMs: 0, isAborted: false, turnId: agentId ?? 'main', ...(agentId ? { agentId } : {}) } as never)

export const bandText = async ($: $T, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await $.ui.mount({ plugin: 'session-band', surface, component: 'AbovePrompt', props: PROPS } as never)
  return JSON.stringify(await ui.drawn())
}
