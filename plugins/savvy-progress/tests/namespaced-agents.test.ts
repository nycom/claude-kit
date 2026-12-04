import { expect, mock, test } from 'claude-code/testing'

import { briefFor, isSavvy } from '../hooks/register'
import type { $T, OnT } from './drawing'
import { T0 } from './drawing'

const spawnOf = (o: Record<string, unknown> = {}) =>
  ({ subagentType: 'general-purpose', prompt: 'P', description: 'schema implement', fork: false, ...o }) as never
const flow = (titles: string[]) =>
  ({ title: 'Ship it', total: titles.length, done: 0, phase: 'delegate', isFinished: false, tasks: titles.map(title => ({ title, tier: 'medium' })) }) as never
// The savvy brief, whose bytes step-brief.test.ts and defaults.test.ts pin.
const SAVVY = briefFor(spawnOf({ subagentType: 'savvy-worker' }), null, 'savvy')

const SAVVY_TYPES = ['savvy-medium', 'savvy-worker', 'savvy-flow:savvy-medium', 'savvy-flow:savvy-careful', 'x:savvy-medium', 'other-plugin:savvy-x']
const OTHER_TYPES = ['general-purpose', 'Explore', 'implementer', 'x:implementer', 'savvy-flow:general-purpose', 'a:b:savvy-x', 'Savvy-medium', '']

test('isSavvy: the bare name past one plugin prefix decides', () => {
  for (const t of SAVVY_TYPES) expect(isSavvy(t)).toBe(true)
  for (const t of OTHER_TYPES) expect(isSavvy(t)).toBe(false)
})

test('briefFor: the savvy brief follows the bare name, not the plugin name', () => {
  expect(SAVVY).toContain('Progress reporting: before any other work')
  for (const mode of ['savvy', 'flow', undefined]) {
    for (const t of SAVVY_TYPES) expect(briefFor(spawnOf({ subagentType: t }), null, mode)).toBe(SAVVY)
    for (const t of OTHER_TYPES) expect(briefFor(spawnOf({ subagentType: t }), null, mode)).toBe('')
  }
  // Under stepBrief flow a plugin-mate is any other agent: the conditional brief, and only when its label names a task.
  expect(briefFor(spawnOf({ subagentType: 'savvy-flow:general-purpose' }), flow(['schema']), 'flow')).toContain('Progress reporting (optional)')
  expect(briefFor(spawnOf({ subagentType: 'savvy-flow:general-purpose', description: 'other work' }), flow(['schema']), 'flow')).toBe('')
})

const host = (on: OnT) => {
  mock.clock(on, { now: T0 })
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  const opens: string[] = []
  on('ui.open', (_$, e) => (opens.push(e.id), { value: { isPlaced: true } }))
  const prompts: string[] = []
  on('agent.spawn', (_$, e) => (prompts.push(e.prompt), { model: 'claude-opus-5-5', agentId: `w${prompts.length}` }))
  return { opens, prompts }
}
const go = ($: $T, subagentType: string) =>
  $.agent.spawn({ tool_use_id: `t-${subagentType}`, prompt: 'P', description: 'fix tests', subagentType, provider: 'claude', parentModel: 'x', background: false, fork: false } as never)

test('autoOpen savvy: a plugin-mate keeps its prompt and opens nothing; a prefixed savvy worker gets both', { options: { autoOpen: 'savvy' } }, async ($, on) => {
  const { opens, prompts } = host(on)
  await go($, 'savvy-flow:general-purpose')
  expect(prompts).toEqual(['P'])
  expect(opens).toEqual([])
  await go($, 'x:savvy-medium')
  expect(prompts[1]).toBe(`P${SAVVY}`)
  expect(opens).toEqual(['savvy-agents'])
})

// Workers run in the background by default: the Agent call returns as one starts, so the count is read
// from the agent list, and only a savvy worker, past one plugin prefix, counts.
test('the running count follows savvy workers in the agent list, not the Agent call', async ($, on) => {
  const running: number[] = []
  on('state.set', (_$, e, next) => {
    const s = e as { key?: string; value?: { running?: number } | null }
    if (s.key === 'flow' && s.value) running.push(s.value.running ?? 0)
    return next(e)
  })
  host(on)
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', { tool: 'Agent' }, () => ({ result: {} }) as never)
  for (const t of ['savvy-flow:general-purpose', 'x:implementer', 'general-purpose']) await go($, t)
  expect(running).not.toContain(1)
  for (const [i, t] of ['x:savvy-medium', 'savvy-flow:savvy-medium', 'savvy-medium'].entries()) {
    await go($, t)
    expect(running.at(-1)).toBe(i + 1)
  }
  // The call returning (a background worker) leaves the count alone.
  await $.tool.call({ tool: 'Agent', subagent_type: 'savvy-medium', description: 'fix tests', prompt: 'P' } as never)
  expect(running.at(-1)).toBe(3)
  // A worker's turn ending lowers it; a plain agent ending does not.
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 0, isAborted: false, turnId: 'w1', agentId: 'w1' } as never)
  expect(running.at(-1)).toBe(3)
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 0, isAborted: false, turnId: 'w4', agentId: 'w4' } as never)
  expect(running.at(-1)).toBe(2)
})

// Passes before and after: the shipped namespaced form and a plugin-prefixed non-savvy agent do not move.
test('default options: savvy-flow:savvy-careful is briefed and opens the panel; x:implementer is not briefed', async ($, on) => {
  const { opens, prompts } = host(on)
  await go($, 'savvy-flow:savvy-careful')
  await go($, 'x:implementer')
  expect(prompts).toEqual([`P${SAVVY}`, 'P'])
  expect(opens).toEqual(['savvy-agents'])
})

const flowSpy = (on: OnT) => {
  const seen: { value: Record<string, unknown> | null } = { value: null }
  on('state.set', (_$, e, next) => ((e as { key?: string }).key === 'flow' && (seen.value = (e as { value?: Record<string, unknown> | null }).value ?? null), next(e)))
  return seen
}
const answer = ($: $T, agentId: string) => $.turn.complete({ reason: 'answer', answer: '', durationMs: 0, isAborted: false, turnId: agentId, agentId } as never)
const spawnAs = ($: $T, description: string, subagentType = 'savvy-medium', extra: Record<string, unknown> = {}) =>
  $.agent.spawn({ tool_use_id: description, prompt: 'P', description, subagentType, provider: 'claude', parentModel: 'x', background: true, fork: false, ...extra } as never)

test('a resumed savvy worker leaves a finished flow finished', async ($, on) => {
  host(on)
  on('turn.complete', () => ({ text: '' }))
  const seen = flowSpy(on)
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'T', total: 1, tasks: [{ title: 'x', tier: 'medium' }] } as never)
  await spawnAs($, 'x implement')
  await answer($, 'w1')
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', done: 1, finished: true } as never)
  await spawnAs($, 'x implement', 'savvy-medium', { resume: { agentId: 'w1' } })
  expect(seen.value).toMatchObject({ title: 'T', isFinished: true })
})

test('a flow the labels finish counts no running worker', async ($, on) => {
  host(on)
  on('turn.complete', () => ({ text: '' }))
  const seen = flowSpy(on)
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'T', total: 1, tasks: [{ title: 'x', tier: 'medium' }] } as never)
  await spawnAs($, 'x merge')
  await answer($, 'w1')
  await spawnAs($, 'x docs')
  await answer($, 'w2')
  expect(seen.value).toMatchObject({ isFinished: true, running: 0 })
})

test('a new flow keeps counting the savvy workers still running', async ($, on) => {
  host(on)
  const seen = flowSpy(on)
  await spawnAs($, 'old task')
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'New', total: 1, tasks: [{ title: 'y', tier: 'medium' }] } as never)
  expect(seen.value).toMatchObject({ title: 'New', running: 1 })
})
