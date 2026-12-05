import { expect, test } from 'claude-code/testing'
import { MINUTE, T0, bandText, setup, start, turnComplete, turnStart } from './host'
import type { $T } from './host'

const cached = (expiresAt: number, ttl = '1h') => ({ isWarm: true, expiresAt, ttl })
const answer = async ($: $T) => {
  await turnStart($)
  await turnComplete($)
}
const demo = ($: $T, args: string) => $.command.run({ command: 'session_data', args } as never)

// Tests that run the clock for many minutes tick once a second: more than the default 5 s on a busy machine.
const LONG = { timeoutMs: 20000 } as never

const TEN = 'demo: Prompt cache expires in 10 min'
const FIVE = 'demo: Prompt cache expires in 5 min'

test('a host expiry 5 minutes out counts down from 05:00 and sends no warning', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 5 * MINUTE, '5m')
  await start($)
  await answer($)

  expect(await bandText($)).toContain('05:00')
  expect(await bandText($, 'desktop')).toContain('05:00')

  await clock.advance(MINUTE)
  expect(await bandText($)).toContain('04:00')
  await clock.advance(5 * MINUTE)
  expect(await bandText($)).toContain('expired')

  expect(host.pushed).toEqual([])
  expect(host.ran).toEqual([])
})

test('a host expiry 30 minutes out warns at 10 and 5 minutes left', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 30 * MINUTE)
  await start($)
  await answer($)

  await clock.advance(20 * MINUTE)
  expect(host.pushed).toEqual([TEN])
  await clock.advance(5 * MINUTE)
  expect(host.pushed).toEqual([TEN, FIVE])
})

test('a host expiry exactly 10 minutes out skips the 10-minute warning and sends the 5-minute one', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 10 * MINUTE)
  await start($)
  await answer($)

  await clock.advance(5 * MINUTE)
  expect(host.pushed).toEqual([FIVE])
})

test('an expiry the host moves later while idle is followed and sends no warning', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 30 * MINUTE)
  await start($)
  await answer($)

  await clock.advance(15 * MINUTE)
  expect(await bandText($)).toContain('15:00')

  host.promptCache = cached(T0 + 75 * MINUTE)
  await clock.advance(10 * MINUTE)
  expect(host.pushed).toEqual([])
  expect(await bandText($)).toContain('50:00')
})

test('a host expiry is re-read before a warning is sent', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 30 * MINUTE + 30_000)
  await start($)
  await answer($)

  await clock.advance(20 * MINUTE + 15_000)
  host.promptCache = cached(T0 + 90 * MINUTE)
  await clock.advance(15_000)
  expect(host.pushed).toEqual([])
  expect(await bandText($)).toContain('69:30')
})

test('promptCache without expiresAt counts its ttl from the answer', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  await start($)
  await clock.advance(3 * MINUTE)
  host.promptCache = { isWarm: false, ttl: '5m' }
  await answer($)

  expect(await bandText($)).toContain('05:00')
  await clock.advance(6 * MINUTE)
  expect(await bandText($)).toContain('expired')
  expect(host.pushed).toEqual([])
})

test('a demo deadline is not overwritten by the host re-read, and the next answer returns to the host expiry', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 60 * MINUTE)
  await start($)
  await answer($)

  expect(await demo($, 'demo 7')).toEqual({ text: 'Cache demo: 7 min left until the next answer resets it.' })
  await clock.advance(1_000)
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 7 min'])

  await clock.advance(2 * MINUTE - 1_000)
  expect(await bandText($)).toContain('05:00')
  expect(host.pushed).toHaveLength(2)
  expect(host.pushed.at(-1)).toBe(FIVE)

  await answer($)
  expect(await bandText($)).toContain('58:00')
})

test('without promptCache: 60:00, warnings at 50 and 55 minutes, and idle time never reads usage', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  await start($)
  await answer($)
  expect(await bandText($)).toContain('60:00')

  const reads = host.usageReads
  await clock.advance(50 * MINUTE)
  expect(host.pushed).toEqual([TEN])
  await clock.advance(5 * MINUTE)
  expect(host.pushed).toEqual([TEN, FIVE])
  expect(host.usageReads).toBe(reads)
})

test('ttl 1h without expiresAt keeps the 60-minute countdown and both warnings', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = { isWarm: false, ttl: '1h' }
  await start($)
  await answer($)
  expect(await bandText($)).toContain('60:00')

  await clock.advance(50 * MINUTE)
  expect(host.pushed).toEqual([TEN])
  await clock.advance(5 * MINUTE)
  expect(host.pushed).toEqual([TEN, FIVE])
})

test('a promptCache with neither expiresAt nor ttl falls back to the 60-minute timer', LONG, async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = {}
  await start($)
  await answer($)
  expect(await bandText($)).toContain('60:00')

  const reads = host.usageReads
  await clock.advance(50 * MINUTE)
  expect(host.pushed).toEqual([TEN])
  expect(host.usageReads).toBe(reads)
})

test('demo on a host without promptCache still previews both warnings', async ($, on) => {
  const { clock, host } = setup(on)
  await start($)
  await answer($)

  await demo($, 'demo 7')
  await clock.advance(1_000)
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 7 min'])
  await clock.advance(2 * MINUTE - 1_000)
  expect(host.pushed).toEqual(['demo: Prompt cache expires in 7 min', FIVE])
  expect(await bandText($)).toContain('05:00')
})

// The unit of expiresAt is unconfirmed on newer hosts: only a ms epoch within two hours of now is
// taken, anything else counts as absent (then the ttl, then the 60-minute timer).
test('an expiresAt in seconds falls back to the 60-minute timer', async ($, on) => {
  const { host } = setup(on)
  host.promptCache = { isWarm: true, expiresAt: Math.floor((T0 + 30 * MINUTE) / 1000) }
  await start($)
  await answer($)
  expect(await bandText($)).toContain('60:00')
})

test('an expiresAt more than two hours out falls back to the ttl', async ($, on) => {
  const { host } = setup(on)
  host.promptCache = cached(T0 + 3 * 60 * MINUTE, '5m')
  await start($)
  await answer($)
  expect(await bandText($)).toContain('05:00')
})

test('an expiresAt exactly two hours out is taken', async ($, on) => {
  const { host } = setup(on)
  host.promptCache = cached(T0 + 120 * MINUTE)
  await start($)
  await answer($)
  expect(await bandText($)).toContain('120:00')
})

test('an implausible expiresAt on the idle re-read keeps the deadline it had', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 30 * MINUTE)
  await start($)
  await answer($)
  host.promptCache = cached(Math.floor((T0 + 90 * MINUTE) / 1000))
  await clock.advance(2 * MINUTE)
  expect(await bandText($)).toContain('28:00')
})

// An idle session re-reads a host deadline once a minute, and never while a turn runs.
test('an idle host deadline is re-read once a minute, and not while busy', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 50 * MINUTE)
  await start($)
  await answer($)
  const reads = host.usageReads
  await clock.advance(3 * MINUTE)
  expect(host.usageReads - reads).toBe(3)

  await turnStart($)
  const busy = host.usageReads
  await clock.advance(3 * MINUTE)
  expect(host.usageReads).toBe(busy)
})

// A re-read that an answer overtakes must not put back the older expiry it read.
test('an answer landing during the idle re-read keeps its own deadline', async ($, on) => {
  const { clock, host } = setup(on)
  host.promptCache = cached(T0 + 30 * MINUTE)
  await start($)
  await answer($)

  host.promptCache = cached(T0 + 45 * MINUTE)
  let release!: () => void
  let taken!: () => void
  const held = new Promise<void>(r => (taken = r))
  host.gate = { wait: new Promise<void>(r => (release = r)), taken }
  const idle = clock.advance(MINUTE)
  await held
  host.promptCache = cached(T0 + 80 * MINUTE)
  await answer($)
  release()
  await idle
  expect(await bandText($)).toContain('79:00')
})
