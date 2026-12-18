import { expect, test } from 'claude-code/testing'

import type { AgentRun } from '../types'
import { setup, spawn } from './drawing'
import type { $T, OnT } from './drawing'

// One request: 40k fresh input, 2k output, 120k read again from the cache, 8k written to it.
const USAGE = { model: 'claude-opus-5-5', input_tokens: 40_000, output_tokens: 2_000, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 8_000 }
// Opus 5.5 per million: 4 in, 20 out, 0.2 cache read, 5 for a cache write (5-minute: the usage gives no lifetime).
const COST = (40_000 * 4 + 2_000 * 20 + 120_000 * 0.2 + 8_000 * 5) / 1e6 // 0.264

const answers = (on: OnT) =>
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: USAGE } as never
  })
const work = async ($: $T, agentId: string) => {
  for await (const _ of $.turn.step({ turnId: agentId, index: 0, model: USAGE.model, messageCount: 1, agentId } as never)) void _
}
// The agents atom as last written.
const watch = (on: OnT) => {
  const seen: { list: AgentRun[] } = { list: [] }
  on('state.set', (_$, e, next) => ((e as { key?: string }).key === 'agents' && (seen.list = (e as { value?: AgentRun[] }).value ?? []), next(e)))
  return seen
}
// The compact view's drawn strings: the header drawing and its alt carry the total.
const drawCompact = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'desktop', component: 'Pane', requestId: 'savvy-agents', props: { bodyColumns: 120, hasSurvey: false, maxRows: 5 } as never })
  await ui.post({ press: true }, { in: 'compact' })
  const all = (await ui.findAll({})) as unknown as { text?: string; props?: { alt?: string; source?: string; props?: { source?: string; alt?: string } } }[]
  const out = all.map(n => `${n.text ?? ''}${n.props?.alt ?? ''}${n.props?.source ?? ''}${n.props?.props?.alt ?? ''}${n.props?.props?.source ?? ''}`).join('|')
  await ui.unmount()
  return out
}

test('token total: two requests add input, output and cache writes; cache reads stay out', async ($, on) => {
  const seen = watch(on)
  setup(on)
  answers(on)
  await spawn($, 'schema')
  await work($, 'w1')
  await work($, 'w1')
  const a = seen.list[0]!
  expect(a.tokens).toBe(100_000) // 2 × (40k + 2k + 8k); with cache reads it was 340k
  expect(a.contextTokens).toBe(170_000) // the last request's whole prompt and answer, cache reads included
  expect(Math.abs(a.costUsd - 2 * COST)).toBeLessThan(5e-7) // cache reads are still priced
  expect(a.steps).toBe(2)
  const compact = await drawCompact($)
  expect(compact).toContain('≈$0.53 · 100k · ')
  expect(compact).toContain('≈$0.53, 100k tokens, ')
})

test('token total: a turn whose steps went unseen takes the turn sum without cache reads', async ($, on) => {
  const seen = watch(on)
  setup(on)
  await spawn($, 'schema')
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 0, isAborted: false, turnId: 'w1', agentId: 'w1', usage: USAGE } as never)
  const a = seen.list[0]!
  expect(a.steps).toBe(0)
  expect(a.tokens).toBe(50_000) // 40k + 2k + 8k; with cache reads it was 170k
  expect(Math.abs(a.costUsd - COST)).toBeLessThan(5e-7)
  const compact = await drawCompact($)
  expect(compact).toContain(' · 50k · ')
  expect(compact).toContain(', 50k tokens, ')
})
