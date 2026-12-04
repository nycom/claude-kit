import { expect, test } from 'claude-code/testing'
import { MINUTE, bandText, setup, start, turnComplete, turnStart } from './host'

// Since Claude Code 2.1.334 most 1M models compact at about 367k of a 400k window, so the fill is
// read from the /context summary (percentage of the auto-compact window), not the model's full window.
const BREAKDOWN = { percentage: 92, totalTokens: 368_000, rawMaxTokens: 400_000, autoCompactThreshold: 367_000, isAutoCompactEnabled: true, categories: [] }

test('the context fill follows the auto-compact window when the host gives a breakdown', async ($, on) => {
  const { host } = setup(on)
  host.breakdown = BREAKDOWN
  await start($)
  await turnStart($)
  await turnComplete($)
  expect(await bandText($)).toContain('"92%"')
})

test('without a breakdown the fill is the host percent, as before', async ($, on) => {
  setup(on)
  await start($)
  await turnStart($)
  await turnComplete($)
  expect(await bandText($)).toContain('"10%"')
})

test('only the main turn end asks for a breakdown: not a model step, not a subagent turn', async ($, on) => {
  const { host } = setup(on)
  host.breakdown = BREAKDOWN
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: null } as never
  })
  await start($)
  await turnStart($)
  for await (const _ of $.turn.step({ turnId: 'main', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as never)) void _
  await turnStart($, 'w1')
  await turnComplete($, 'w1')
  expect(host.breakdownReads).toBe(0)
  await turnComplete($)
  expect(host.breakdownReads).toBe(1)
})

test('model steps and subagent turns keep filling against the auto-compact window', async ($, on) => {
  const { host } = setup(on)
  host.breakdown = BREAKDOWN
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: null } as never
  })
  await start($)
  await turnStart($)
  await turnComplete($)
  host.tokens = 380_000
  await turnStart($)
  for await (const _ of $.turn.step({ turnId: 'main', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as never)) void _
  expect(await bandText($)).toContain('"95%"')
  await turnStart($, 'w1')
  await turnComplete($, 'w1')
  expect(await bandText($)).toContain('"95%"')
})

test('a breakdown the host cannot give leaves the countdown and the plain fill working', async ($, on) => {
  const { clock, host } = setup(on)
  host.isBreakdownDown = true
  await start($)
  await turnStart($)
  await turnComplete($)
  await clock.advance(MINUTE)
  const band = await bandText($)
  expect(band).toContain('59:00')
  expect(band).toContain('"10%"')
})

test('a context past the auto-compact window shows 100%, not more', async ($, on) => {
  const { host } = setup(on)
  host.breakdown = { ...BREAKDOWN, percentage: 150, totalTokens: 600_000 }
  await start($)
  await turnStart($)
  await turnComplete($)
  expect(await bandText($)).toContain('"100%"')
})
