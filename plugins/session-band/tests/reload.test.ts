import { expect, test } from 'claude-code/testing'
import { MINUTE, T0, bandText, setup, start, turnComplete, turnStart } from './host'

// A reload inside a running session fires no session.start: the next turn must start the
// countdown, the cache re-read and /session_data, once per load and session.
test('after a reload, the next turn registers /session_data and the countdown ticks', async ($, on) => {
  const { clock, host } = setup(on)
  await turnStart($)
  await turnComplete($)
  expect(host.commands).toEqual(['session_data'])
  await clock.advance(MINUTE)
  expect(await bandText($)).toContain('59:00')
})

test('after a reload, /session_data registers before it runs', async ($, on) => {
  const { host } = setup(on)
  await $.command.run({ command: 'session_data', args: '' } as never)
  expect(host.commands).toEqual(['session_data'])
})

test('later turns and a started session register once each, and the timers never double', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = { isWarm: true, expiresAt: T0 + 30 * MINUTE, ttl: '1h' }
  await turnStart($)
  await turnComplete($)
  await turnStart($)
  await turnComplete($)
  expect(host.commands).toEqual(['session_data'])
  await start($)
  await start($)
  expect(host.commands).toEqual(['session_data', 'session_data', 'session_data'])
  // One re-read timer: each idle minute reads usage once, not once per boot.
  const reads = host.usageReads
  await clock.advance(MINUTE)
  expect(host.usageReads - reads).toBe(1)
})

test('a boot that fails is logged and tried again by the next turn', async ($, on) => {
  const { host } = setup(on)
  const logs: string[] = []
  on('ui.log', (_$, e) => (logs.push(String((e as { text: string }).text)), { value: undefined }) as never)
  host.isRegistryDown = true
  await turnStart($)
  expect(logs.filter(l => l.includes('boot failed'))).toHaveLength(1)
  host.isRegistryDown = false
  await turnComplete($)
  expect(host.commands).toEqual(['session_data'])
})

test('a session that starts while a turn is still booting leaves one set of timers', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = { isWarm: true, expiresAt: T0 + 30 * MINUTE, ttl: '1h' }
  const turn = turnStart($)
  await start($)
  await turn
  await turnComplete($)
  const reads = host.usageReads
  await clock.advance(MINUTE)
  expect(host.usageReads - reads).toBe(1)
})
