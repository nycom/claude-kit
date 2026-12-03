import { expect, test } from 'claude-code/testing'
import { MINUTE, bandText, setup, start, turnComplete, turnStart } from './host'

test('a subagent turn inside the main turn bumps neither the turn count nor the turn cost baseline', async ($, on) => {
  const { host } = setup(on)
  await start($)

  host.usd = 1
  await turnStart($)
  host.usd = 1.5
  await turnStart($, 'w1')
  await turnComplete($, 'w1')
  host.usd = 2
  await turnComplete($)

  const drawn = await bandText($)
  expect(drawn).toContain('"Turn"')
  expect(drawn).toContain('"1"')
  expect(drawn).not.toContain('"2"')
  // The turn cost runs from the main turn's start: 2.00 - 1.00.
  expect(drawn).toContain('$1.00')
  expect(drawn).toContain('$2.00')
})

test('a subagent turn starting after the main turn ended does not silence the cache warnings', async ($, on) => {
  const { clock, host } = setup(on)
  await start($)

  await turnStart($)
  await turnComplete($)
  await turnStart($, 'w1')

  await clock.advance(50 * MINUTE)
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 10 min'])
  await clock.advance(5 * MINUTE)
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 10 min', 'demo: Prompt cache expires in 5 min'])
})
