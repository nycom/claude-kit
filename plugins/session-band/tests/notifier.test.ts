import { expect, test } from 'claude-code/testing'
import { HOME, MINUTE, setup, start, turnComplete, turnStart } from './host'
import type { $T } from './host'

const APP = 'Session Band.app/Contents/MacOS/session-band-notifier'
const STABLE = `${HOME}/Library/Application Support/session-band/${APP}`
const IN_PLUGIN = `/notifier/${APP}`

const warnOnce = async ($: $T, clock: { advance(ms: number): Promise<unknown> }) => {
  await start($)
  await turnStart($)
  await turnComplete($)
  await clock.advance(50 * MINUTE)
}

test('the notifier built in Application Support posts the warning, ahead of one in the plugin folder', async ($, on) => {
  const { clock, host } = setup(on, path => path === STABLE || path.endsWith(IN_PLUGIN))
  await warnOnce($, clock)
  expect(host.ran.map(argv => argv[0])).toEqual([STABLE])
  expect(host.pushed).toEqual([])
})

test('without one in Application Support, a notifier in the plugin folder still posts it', async ($, on) => {
  const { clock, host } = setup(on, path => path !== STABLE && path.endsWith(IN_PLUGIN))
  await warnOnce($, clock)
  expect(host.ran).toHaveLength(1)
  expect(host.ran[0]?.[0]).toEndWith(IN_PLUGIN)
  expect(host.pushed).toEqual([])
})

test('with no notifier anywhere, Claude Code notifies', async ($, on) => {
  const { clock, host } = setup(on)
  await warnOnce($, clock)
  expect(host.ran).toEqual([])
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 10 min'])
})
