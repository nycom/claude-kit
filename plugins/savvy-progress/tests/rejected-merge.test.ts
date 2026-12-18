import { expect, test } from 'claude-code/testing'

import type { AgentRun } from '../types'
import { end, setup, spawn } from './drawing'
import type { $T, OnT } from './drawing'

// A workflow agent answers with a StructuredOutput call: a merge agent that rejects the merge answers
// `ok: false`. Its `+done` stage (`merge` by default) must then tick nothing.

type Seen = { flow?: { done?: number; doneTitles?: string[] }; agents: AgentRun[]; calls: Record<string, unknown>[] }

// drawing.ts's host, keeping the flow and agents as last written, and answering StructuredOutput the way
// the engine would; `during` runs inside that answer.
const host = (on: OnT, during?: (e: Record<string, unknown>) => unknown) => {
  const seen: Seen = { agents: [], calls: [] }
  const clock = setup(on)
  on('state.set', (_$, e, next) => {
    const { key, value } = e as { key?: string; value?: unknown }
    if (key === 'flow') seen.flow = value as Seen['flow']
    if (key === 'agents') seen.agents = (value as AgentRun[] | undefined) ?? []
    return next(e)
  })
  on('tool.call', { tool: 'StructuredOutput' as never }, async (_$, e) => {
    const call = e as unknown as Record<string, unknown>
    seen.calls.push(call)
    await during?.(call)
    return { result: 'accepted' } as never
  })
  return { clock, seen }
}
const plan = ($: $T, titles = ['a', 'b']) =>
  $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', total: titles.length, tasks: titles.map(title => ({ title })) } as never)
const answer = ($: $T, agentId: string | undefined, fields: Record<string, unknown>) =>
  $.tool.call({ tool: 'StructuredOutput', ...(agentId ? { agentId } : {}), ...fields } as never)
const rowOf = (seen: Seen, agentId: string) => seen.agents.find(a => a.agentId === agentId)

test('a merge that answers ok: false ticks nothing, and its answer passes through untouched', async ($, on) => {
  const { seen } = host(on)
  await plan($)
  await spawn($, 'a merge') // w1
  expect(await answer($, 'w1', { ok: false, status: 'failed', notes: ['conflict'] })).toEqual({ result: 'accepted' })
  expect(seen.calls).toMatchObject([{ ok: false, status: 'failed', notes: ['conflict'] }])
  expect(rowOf(seen, 'w1')?.notOk).toBe(true)
  await end($, 'w1')
  expect(seen.flow).toMatchObject({ done: 0 })
  expect(seen.flow?.doneTitles).toBeUndefined()
})

test('the rejected task stays unticked as other agents end, and a later merge that lands ticks it', async ($, on) => {
  const { clock, seen } = host(on)
  await plan($)
  await spawn($, 'a merge') // w1
  await answer($, 'w1', { ok: false })
  await end($, 'w1')
  await spawn($, 'b merge') // w2, with no structured answer
  await end($, 'w2')
  expect(seen.flow).toMatchObject({ done: 1, doneTitles: ['b'] })
  await clock.advance(1_000)
  await spawn($, 'a fix c2') // w3
  expect(seen.flow).toMatchObject({ done: 1, doneTitles: ['b'] })
  await end($, 'w3')
  await clock.advance(1_000)
  await spawn($, 'a merge') // w4
  await answer($, 'w4', { ok: true })
  await end($, 'w4')
  expect(seen.flow).toMatchObject({ done: 2, doneTitles: ['b', 'a'] })
})

test("the agent's last structured answer decides", async ($, on) => {
  const { seen } = host(on)
  await plan($)
  await spawn($, 'a merge') // w1
  await answer($, 'w1', { ok: false })
  await answer($, 'w1', { ok: true })
  expect(rowOf(seen, 'w1')?.notOk).toBeUndefined()
  await end($, 'w1')
  await spawn($, 'b merge') // w2
  await answer($, 'w2', { ok: true })
  await answer($, 'w2', { ok: false })
  await end($, 'w2')
  expect(seen.flow).toMatchObject({ done: 1, doneTitles: ['a'] })
})

test('only a boolean ok: false holds the tick', async ($, on) => {
  const { seen } = host(on)
  await plan($, ['a', 'b', 'c'])
  await spawn($, 'a merge') // w1
  await spawn($, 'b merge') // w2
  await spawn($, 'c merge') // w3
  await answer($, 'w1', { status: 'done' })
  await answer($, 'w2', { ok: 'false' })
  await answer($, 'w3', { ok: false })
  await end($, 'w1')
  await end($, 'w2')
  await end($, 'w3')
  expect(seen.flow).toMatchObject({ done: 2, doneTitles: ['a', 'b'] })
})

test("the mark is the answering agent's own, and the main session's answer marks nothing", async ($, on) => {
  const { seen } = host(on)
  await plan($)
  await spawn($, 'a merge') // w1
  await spawn($, 'b merge') // w2
  await answer($, 'w2', { ok: false })
  await answer($, undefined, { ok: false })
  expect(seen.agents.filter(a => a.notOk).map(a => a.agentId)).toEqual(['w2'])
  await end($, 'w1')
  await end($, 'w2')
  expect(seen.flow).toMatchObject({ done: 1, doneTitles: ['a'] })
})

test('the mark is set when the host ends the agent inside its answer', async ($, on) => {
  const { seen } = host(on, e => $.turn.complete({ reason: 'answer', answer: '', durationMs: 0, isAborted: false, turnId: e.agentId, agentId: e.agentId } as never))
  await plan($)
  await spawn($, 'a merge') // w1
  await answer($, 'w1', { ok: false })
  expect(rowOf(seen, 'w1')?.status).toBe('done')
  expect(seen.flow).toMatchObject({ done: 0 })
})

test('a rejected merge that is resumed keeps the mark until it answers again', async ($, on) => {
  const { seen } = host(on)
  await plan($)
  await spawn($, 'a merge') // w1
  await answer($, 'w1', { ok: false })
  await end($, 'w1')
  await $.agent.spawn({ tool_use_id: 'again', prompt: '', description: 'a merge', subagentType: 'general-purpose', provider: 'claude', parentModel: 'x', background: false, fork: false, resume: { agentId: 'w1' } } as never) // w2
  expect(rowOf(seen, 'w2')?.notOk).toBe(true)
  await end($, 'w2')
  expect(seen.flow).toMatchObject({ done: 0 })
})
