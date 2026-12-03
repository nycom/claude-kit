import { expect, test } from 'claude-code/testing'
import { bandText, setup, start, turnComplete, turnStart } from './host'

test('the terminal band draws its text glyphs, not the Svg icons', async ($, on) => {
  setup(on)
  await start($)
  await turnStart($)
  await turnComplete($)

  const drawn = await bandText($, 'terminal')
  expect(drawn).not.toContain('"Svg"')
  for (const glyph of ['⚡', '"$"', '⧗']) expect(drawn).toContain(glyph)
})

test('the desktop band draws the Svg icons', async ($, on) => {
  setup(on)
  await start($)
  await turnStart($)
  await turnComplete($)

  const drawn = await bandText($, 'desktop')
  expect(drawn).toContain('"Svg"')
  expect(drawn).not.toContain('⚡')
})
