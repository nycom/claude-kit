import { expect, test } from 'claude-code/testing'

import { MAX_DEPTH, rowsOf, treeOf } from '../hooks/tree'
import type { AgentRun } from '../types'
import { end, PROPS, setup, spawn } from './drawing'
import type { $T, OnT } from './drawing'

// #26: a subagent a worker starts is drawn under that worker, not beside it.
const spawnUnder = ($: $T, description: string, parentAgentId: string) =>
  $.agent.spawn({ tool_use_id: description, prompt: '', description, subagentType: 'Explore', provider: 'claude', parentModel: 'x', background: false, fork: false, parentAgentId } as never)

const PANE = (surface: 'terminal' | 'desktop') => ({ plugin: 'savvy-progress', surface, component: 'Pane', requestId: 'savvy-agents', props: PROPS }) as const

type N = { type: string; key?: string; text?: string; props?: Record<string, unknown> & { label?: string; alt?: string; props?: { label?: string } } }
const drawn = async ($: $T, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await $.ui.mount(PANE(surface))
  const all = (await ui.findAll({})) as unknown as N[]
  await ui.unmount()
  return all
}
// A terminal Button is pressed in a mounted tree.
const press = async ($: $T, key: string) => {
  const ui = await $.ui.mount(PANE('terminal'))
  await $.ui.press({ plugin: 'savvy-progress', key })
  await ui.unmount()
}
const texts = (all: N[]) => all.map(n => n.text ?? '').join('|')
// The terminal row of a run: its Box, keyed by the run's id.
const rowOf = (all: N[], id: string) => all.find(n => n.key === id && n.type === 'Box')
const groupLabel = (all: N[], id: string) => {
  const b = all.find(n => n.key === `group-${id}`)
  return b?.text ?? b?.props?.label ?? b?.props?.props?.label
}

const USAGE = { model: 'claude-opus-5-5', input_tokens: 40_000, output_tokens: 2_000, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 8_000 }
const answers = (on: OnT) =>
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: USAGE } as never
  })
const work = async ($: $T, agentId: string) => {
  for await (const _ of $.turn.step({ turnId: agentId, index: 0, model: USAGE.model, messageCount: 1, agentId } as never)) void _
}
const watch = (on: OnT) => {
  const seen: { list: AgentRun[] } = { list: [] }
  on('state.set', (_$, e, next) => ((e as { key?: string }).key === 'agents' && (seen.list = (e as { value?: AgentRun[] }).value ?? []), next(e)))
  return seen
}

test('a helper a worker starts is drawn indented under it; one the main loop starts stays top level', async ($, on) => {
  const seen = watch(on)
  setup(on)
  await spawn($, 'lead')
  await spawnUnder($, 'helper', 'w1')
  await spawn($, 'solo')
  expect(seen.list.find(a => a.agentId === 'w2')?.parentId).toBe('w1')
  expect(seen.list.find(a => a.agentId === 'w1')?.parentId).toBeUndefined()
  expect(seen.list.find(a => a.agentId === 'w3')?.parentId).toBeUndefined()
  const all = await drawn($)
  const t = texts(all)
  // Newest root first, each root's helpers right after it.
  expect(t.indexOf('solo')).toBeLessThan(t.indexOf('lead'))
  expect(t.indexOf('lead')).toBeLessThan(t.indexOf('helper'))
  expect(rowOf(all, 'w2')?.props?.marginLeft).toBe(2)
  expect(rowOf(all, 'w1')?.props?.marginLeft ?? 0).toBe(0)
  expect(groupLabel(all, 'w1')).toBe('▾ 1')
  expect(groupLabel(all, 'w3')).toBeUndefined()
})

test('a group is open while a helper runs, closes when all end, and its parent row toggles it', async ($, on) => {
  setup(on)
  await spawn($, 'lead')
  await spawnUnder($, 'helper', 'w1')
  expect(texts(await drawn($))).toContain('helper')
  await end($, 'w2', 'answer', false)
  let all = await drawn($)
  expect(groupLabel(all, 'w1')).toBe('▸ 1')
  expect(texts(all)).not.toContain('helper')
  // Opened by hand while all have ended.
  await press($, 'group-w1')
  all = await drawn($)
  expect(groupLabel(all, 'w1')).toBe('▾ 1')
  expect(texts(all)).toContain('helper')
  await press($, 'group-w1')
  expect(texts(await drawn($))).not.toContain('helper')
  // A new helper running opens it again, whatever the hand set.
  await spawnUnder($, 'scout', 'w1')
  all = await drawn($)
  expect(texts(all)).toContain('scout')
  expect(groupLabel(all, 'w1')).toBe('▾ 2')
})

test('desktop: the toggle is a Client control pressed by key', async ($, on) => {
  setup(on)
  await spawn($, 'lead')
  await spawnUnder($, 'helper', 'w1')
  const ui = await $.ui.mount(PANE('desktop'))
  const alts = async () => ((await ui.findAll({})) as unknown as N[]).map(n => n.props?.alt ?? '').join('|')
  expect(await alts()).toContain('helper')
  await ui.post({ press: true }, { in: 'group-w1' })
  expect(await alts()).not.toContain('helper')
  await ui.unmount()
})

test('the parent row shows its subtree roll-up apart from its own; the totals count each run once', async ($, on) => {
  setup(on)
  answers(on)
  await spawn($, 'lead')
  await spawnUnder($, 'helper', 'w1')
  await work($, 'w1')
  await work($, 'w2')
  const t = texts(await drawn($))
  // Own: one request, ≈$0.29; the tree: both, ≈$0.58 and 100k tokens.
  expect(t).toContain('≈$0.29')
  expect(t).toContain('tree ≈$0.58 · 100k')
  // The header totals: 0.58, not 0.86 (the roll-up added again).
  expect(t).toMatch(/2 running · ≈\$0\.58/)
})

test('nesting is drawn to a depth cap, and a parent loop never hides a run', async () => {
  const run = (agentId: string, parentId?: string) => ({ id: agentId, agentId, parentId, status: 'running' }) as AgentRun
  const chain = [run('a'), run('b', 'a'), run('c', 'b'), run('d', 'c'), run('e', 'd')]
  const t = treeOf(chain)
  expect(t.roots.map(a => a.id)).toEqual(['a'])
  expect(rowsOf(t.roots, t).map(r => r.depth)).toEqual([0, 1, 2, MAX_DEPTH, MAX_DEPTH])
  // A parent that is not listed (trimmed off the list) leaves its child top level; a loop does too.
  const loose = treeOf([run('x', 'gone'), run('p', 'q'), run('q', 'p')])
  expect(loose.roots.map(a => a.id)).toEqual(['x', 'p', 'q'])
})
