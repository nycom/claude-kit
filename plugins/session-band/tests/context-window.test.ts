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

test('only the main turn end asks for a breakdown, and the first main turn start: not a model step, not a subagent turn', async ($, on) => {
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
  // One read at the first main turn start, for the window the first steps fill against.
  expect(host.breakdownReads).toBe(1)
  await turnComplete($)
  expect(host.breakdownReads).toBe(2)
  await turnStart($)
  expect(host.breakdownReads).toBe(2)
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

const LONG = { timeoutMs: 20000 } as never
const answers = (on: Parameters<typeof setup>[0]) =>
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: null } as never
  })
const step = async ($: Parameters<typeof bandText>[0]) => {
  for await (const _ of $.turn.step({ turnId: 'main', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as never)) void _
}

test('a new session fills its first steps against its own window, not the last session\'s', async ($, on) => {
  const { host } = setup(on)
  answers(on)
  host.breakdown = BREAKDOWN
  await start($)
  await turnStart($)
  await turnComplete($)
  // /clear, then /model to a 200k window.
  host.breakdown = { ...BREAKDOWN, rawMaxTokens: 200_000, percentage: 0, totalTokens: 0 }
  await start($)
  host.tokens = 100_000
  await turnStart($)
  await step($)
  expect(await bandText($)).toContain('"50%"')
})

test('a resumed session fills its first steps against the auto-compact window', async ($, on) => {
  const { host } = setup(on)
  answers(on)
  host.breakdown = BREAKDOWN
  host.tokens = 300_000
  await start($)
  await turnStart($)
  await step($)
  expect(await bandText($)).toContain('"75%"')
})

test('a step past the auto-compact window shows 100%', async ($, on) => {
  const { host } = setup(on)
  answers(on)
  host.breakdown = BREAKDOWN
  await start($)
  await turnStart($)
  await turnComplete($)
  host.tokens = 500_000
  await turnStart($)
  await step($)
  expect(await bandText($)).toContain('"100%"')
})

test('without a breakdown the cache warnings still fire', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.isBreakdownDown = true
  await start($)
  await turnStart($)
  await turnComplete($)
  await clock.advance(50 * MINUTE)
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 10 min'])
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
