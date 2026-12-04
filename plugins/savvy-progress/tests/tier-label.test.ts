import { expect, test } from 'claude-code/testing'

import { imgOf, PROPS, setup } from './drawing'
import type { $T, Node } from './drawing'

// A planned task names the model its tier runs on, as savvy-flow's agent for that tier does.
const planMedium = ($: $T) =>
  $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', phase: 'delegate', done: 0, total: 1, tasks: [{ title: 'checkout tests', tier: 'medium' }] } as never)

const mount = ($: $T, surface: 'terminal' | 'desktop') =>
  $.ui.mount({ plugin: 'savvy-progress', surface, component: 'Pane', requestId: 'savvy-agents', props: PROPS })

test('terminal: a planned medium task draws "medium · Opus · medium"', async ($, on) => {
  setup(on)
  await planMedium($)
  const ui = await mount($, 'terminal')
  expect(await ui.find({ type: 'Text', text: /medium · Opus · medium/ })).toBeDefined()
  await ui.unmount()
})

test('desktop: a planned medium task card names Opus · medium', async ($, on) => {
  setup(on)
  await planMedium($)
  const ui = await mount($, 'desktop')
  const nodes = (await ui.findAll({})) as unknown as Node[]
  await ui.unmount()
  const card = nodes.map(n => imgOf(n as never)?.source ?? '').find(s => s.includes('checkout tests')) ?? ''
  expect(card).toContain('Opus · medium')
})

// A task may name its own model and effort (an orchestrator's Sonnet worker on the medium tier);
// each part it names wins over its tier's, and the tier still picks the colour and costume.
const planOwn = ($: $T, task: Record<string, unknown>) =>
  $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', phase: 'delegate', done: 0, total: 1, tasks: [{ title: 'checkout tests', tier: 'medium', ...task }] } as never)

test('terminal: a planned task with its own model and effort draws them, not the tier model', async ($, on) => {
  setup(on)
  await planOwn($, { model: 'sonnet', effort: 'low' })
  const ui = await mount($, 'terminal')
  expect(await ui.find({ type: 'Text', text: /medium · Sonnet · low/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Opus/ })).toBeUndefined()
  await ui.unmount()
})

test('desktop: a planned task with only a model keeps its tier effort', async ($, on) => {
  setup(on)
  await planOwn($, { model: 'claude-sonnet-5-5' })
  const ui = await mount($, 'desktop')
  const nodes = (await ui.findAll({})) as unknown as Node[]
  await ui.unmount()
  const card = nodes.map(n => imgOf(n as never)?.source ?? '').find(s => s.includes('checkout tests')) ?? ''
  expect(card).toContain('Sonnet 5.5 · medium')
  expect(card).not.toContain('Opus')
  expect(card).toContain('tc-medium')
})

test('the flow atom keeps a task model and effort, and leaves them out when absent', async ($, on) => {
  setup(on)
  let seen: { tasks: Record<string, unknown>[] } | undefined
  on('state.set', (_$, e, next) => ((e as { key?: string }).key === 'flow' && (seen = (e as { value?: typeof seen }).value), next(e)))
  await $.tool.call({
    tool: 'mcp__savvy-progress__progress',
    title: 'Ship it',
    tasks: [
      { title: 'a', tier: 'medium', model: ' sonnet ', effort: 'high' },
      { title: 'b', tier: 'heavy' },
    ],
  } as never)
  const flow = seen ?? { tasks: [] }
  expect(flow.tasks[0]).toEqual({ title: 'a', tier: 'medium', after: [], model: 'sonnet', effort: 'high' })
  expect(flow.tasks[1]).toEqual({ title: 'b', tier: 'heavy', after: [] })
})
