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

test('Agent tool call: only a savvy worker moves the running count', async ($, on) => {
  const running: number[] = []
  on('state.set', (_$, e, next) => {
    const s = e as { key?: string; value?: { running?: number } | null }
    if (s.key === 'flow' && s.value) running.push(s.value.running ?? 0)
    return next(e)
  })
  host(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: {} }) as never)
  const call = (subagent_type: string) => $.tool.call({ tool: 'Agent', subagent_type, description: 'fix tests', prompt: 'P' } as never)
  for (const t of ['savvy-flow:general-purpose', 'x:implementer', 'general-purpose']) await call(t)
  expect(running).not.toContain(1)
  for (const t of ['x:savvy-medium', 'savvy-flow:savvy-medium', 'savvy-medium']) {
    await call(t)
    expect(running.slice(-2)).toEqual([1, 0])
  }
})

// Passes before and after: the shipped namespaced form and a plugin-prefixed non-savvy agent do not move.
test('default options: savvy-flow:savvy-careful is briefed and opens the panel; x:implementer is not briefed', async ($, on) => {
  const { opens, prompts } = host(on)
  await go($, 'savvy-flow:savvy-careful')
  await go($, 'x:implementer')
  expect(prompts).toEqual([`P${SAVVY}`, 'P'])
  expect(opens).toEqual(['savvy-agents'])
})
