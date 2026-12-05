import { expect, test } from 'claude-code/testing'
import { bandText, setup, start, turnComplete, turnStart } from './host'

// The session cost comes from the host and keeps a resumed session's history: the turn number keeps it too.
test('a resumed session numbers its turns after the resumed ones, as its cost counts them', async ($, on) => {
  const { host } = setup(on)
  await start($)

  // One resumed turn cost $0.41; the host counts it and the prompt now starting.
  host.usd = 0.41
  host.turns = 2
  await turnStart($)
  host.usd = 0.51
  await turnComplete($)

  let drawn = await bandText($)
  expect(drawn).toContain('"2"')
  expect(drawn).toContain('$0.10')
  expect(drawn).toContain('$0.51')

  host.turns = 3
  await turnStart($)
  await turnComplete($)
  drawn = await bandText($)
  expect(drawn).toContain('"3"')
})

// The host's count can run ahead of the turns (an interrupted prompt, a local slash command):
// it seeds the first turn of a resumed session only, and later turns count here.
test('a resumed session takes its first number from the host and counts on from there', async ($, on) => {
  const { host } = setup(on)
  await start($)

  host.usd = 0.3
  host.turns = 4
  await turnStart($)
  await turnComplete($)
  expect(await bandText($)).toContain('"4"')

  host.turns = 7
  await turnStart($)
  await turnComplete($)
  const drawn = await bandText($)
  expect(drawn).toContain('"5"')
  expect(drawn).not.toContain('"7"')
})

test('a fresh session starts at turn 1 with the cost from zero', async ($, on) => {
  const { host } = setup(on)
  await start($)

  host.turns = 1
  await turnStart($)
  host.usd = 0.2
  await turnComplete($)

  const drawn = await bandText($)
  expect(drawn).toContain('"1"')
  expect(drawn).not.toContain('"2"')
  expect(drawn).toContain('$0.20')
})

test('a fresh session counts its own turns when the host count runs ahead', async ($, on) => {
  const { host } = setup(on)
  await start($)

  host.turns = 1
  await turnStart($)
  await turnComplete($)
  // An interrupted prompt and a local slash command add to the host's count, not to the turns.
  host.turns = 3
  await turnStart($)
  await turnComplete($)

  const drawn = await bandText($)
  expect(drawn).toContain('"2"')
  expect(drawn).not.toContain('"3"')
})

test('a host that cannot count the prompts leaves the turn count local', async ($, on) => {
  const { host } = setup(on)
  host.isTurnsDown = true
  host.usd = 0.3
  await start($)

  await turnStart($)
  await turnComplete($)
  expect(await bandText($)).toContain('"1"')
  await turnStart($)
  await turnComplete($)

  expect(await bandText($)).toContain('"2"')
})

// /clear zeroes the host cost but its own command row can stay in the host's prompt count.
test('a cleared session starts at turn 1 even when the host counts the /clear command', async ($, on) => {
  const { host } = setup(on)
  await start($)

  host.usd = 0
  host.turns = 2
  await turnStart($)
  host.usd = 0.41
  await turnComplete($)

  const drawn = await bandText($)
  expect(drawn).toContain('"1"')
  expect(drawn).not.toContain('"2"')
})
