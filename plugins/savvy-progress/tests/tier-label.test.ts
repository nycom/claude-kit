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
