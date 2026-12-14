import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { windowFor } from '../hooks/register'

// As the 2.1.330 host shapes it: `rawMaxTokens` is the compaction window, the threshold a buffer below.
const b = (rawMaxTokens: number, autoCompactThreshold: number | undefined, autocompactSource: string, isAutoCompactEnabled = true) =>
  ({ rawMaxTokens, autoCompactThreshold, autocompactSource, isAutoCompactEnabled })
const OPUS = 'claude-opus-5-5'
const SONNET = 'claude-sonnet-5-5'
const HAIKU = 'claude-haiku-4-5'

test('windowFor: an agent on the main model reads against the compaction window, whatever set it', () => {
  for (const source of ['model-default', 'settings', 'clientdata', 'experiment', 'env', 'auto']) {
    expect(windowFor(OPUS, b(400_000, 367_000, source), OPUS)).toBe(400_000)
  }
  // The long-window suffix names the same model.
  expect(windowFor(OPUS, b(400_000, 367_000, 'model-default'), `${OPUS}[1m]`)).toBe(400_000)
  // With no main model known, the breakdown's own model stands in.
  expect(windowFor(OPUS, { ...b(400_000, 367_000, 'model-default'), model: OPUS })).toBe(400_000)
  // Auto-compact off or no threshold: the window is still the one that runs out.
  expect(windowFor(OPUS, b(400_000, 367_000, 'model-default', false), OPUS)).toBe(400_000)
  expect(windowFor(OPUS, b(400_000, undefined, 'model-default'), OPUS)).toBe(400_000)
})

test('windowFor: another model takes only an env window, never above its own', () => {
  expect(windowFor(SONNET, b(400_000, 367_000, 'env'), OPUS)).toBe(400_000)
  expect(windowFor(HAIKU, b(400_000, 367_000, 'env'), OPUS)).toBe(200_000)
  // Per-model windows (catalog default, settings, client data, experiment, auto) are the main model's alone.
  for (const source of ['model-default', 'settings', 'clientdata', 'experiment', 'unknown-model', 'auto']) {
    expect(windowFor(SONNET, b(400_000, 367_000, source), OPUS)).toBe(1_000_000)
  }
  // A 200k main session does not cap a 1M agent.
  expect(windowFor(OPUS, b(200_000, 167_000, 'auto'), HAIKU)).toBe(1_000_000)
})

test('windowFor: no breakdown keeps the model window', () => {
  expect(windowFor(OPUS)).toBe(1_000_000)
  expect(windowFor(HAIKU, null, HAIKU)).toBe(200_000)
})

// The whole path: a spawn reads the host's breakdown, a request's tokens fill the bar against it.
const pane = { title: '', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as const
const run = async ($: Engine, on: On, model: string, parentModel: string, tokens: number) => {
  mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000, breakdown: b(400_000, 367_000, 'model-default') } } }) as never)
  on('agent.spawn', () => ({ model, agentId: 'a1' }))
  on('turn.complete', () => ({ text: '' }) as never)
  on('turn.step', async function* () {
    return { turnId: 'turn', index: 0, answer: '', toolUses: [], stopReason: 'end_turn', usage: { model, input_tokens: tokens, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as never
  })
  await $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'work', subagentType: 'general-purpose', provider: 'engine', parentModel, background: false, fork: false } as never)
  for await (const _ of ($.turn.step as (e: unknown) => AsyncIterable<unknown>)({ turnId: 'turn', index: 0, model, messageCount: 1, agentId: 'a1' })) void _
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'terminal', component: 'Pane', requestId: 'savvy-agents', props: pane })
  return ui
}

// As clawpit's context dial reads it: the same tokens over the same window, so both show one number.
test('a same-model agent at the 400k default compaction threshold draws ctx 92%, as clawpit does', async ($, on) => {
  const ui = await run($, on, OPUS, OPUS, 367_000)
  expect(await ui.find({ type: 'Text', text: /ctx 92%/ })).toBeDefined()
})

test('an agent that compacts reads its size after at once, not its size before', async ($, on) => {
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }], tokensAfter: 40_000 }) as never)
  const ui = await run($, on, OPUS, OPUS, 367_000)
  await $.session.compact({ trigger: 'auto', agentId: 'a1', messages: [{ role: 'user', text: 'all of it', toolUses: [] }] } as never)
  expect(await ui.find({ type: 'Text', text: /ctx 10%/ })).toBeDefined()
})

test('a compaction that reports no size, or the main session\'s own, leaves the agent as it was', async ($, on) => {
  let after: number | undefined
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }], ...(after === undefined ? {} : { tokensAfter: after }) }) as never)
  const ui = await run($, on, OPUS, OPUS, 367_000)
  await $.session.compact({ trigger: 'auto', agentId: 'a1', messages: [{ role: 'user', text: 'all of it', toolUses: [] }] } as never)
  after = 40_000
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'all of it', toolUses: [] }] } as never)
  expect(await ui.find({ type: 'Text', text: /ctx 92%/ })).toBeDefined()
})

test('an agent on another model keeps its own window under a per-model compaction window', async ($, on) => {
  const ui = await run($, on, SONNET, OPUS, 367_000)
  expect(await ui.find({ type: 'Text', text: /ctx 37%/ })).toBeDefined()
})
