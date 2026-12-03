import { expect, test } from 'claude-code/testing'
import { windowFor } from '../hooks/register'

const b = (rawMaxTokens: number, autoCompactThreshold: number | undefined, autocompactSource: string, isAutoCompactEnabled = true) =>
  ({ rawMaxTokens, autoCompactThreshold, autocompactSource, isAutoCompactEnabled })

test('windowFor: the bar reads 100% where auto-compact fires', () => {
  // No breakdown, or auto-compact off: the model's window, as before.
  expect(windowFor('claude-opus-5-5')).toBe(1_000_000)
  expect(windowFor('claude-haiku-4-5', null)).toBe(200_000)
  expect(windowFor('claude-opus-5-5', b(400_000, 380_000, 'settings', false))).toBe(1_000_000)
  // A 400k compaction window set by the host caps a 1M agent at the threshold, never lifts a 200k one.
  expect(windowFor('claude-opus-5-5', b(400_000, 380_000, 'settings'))).toBe(380_000)
  expect(windowFor('claude-haiku-4-5', b(400_000, 380_000, 'env'))).toBe(200_000)
  // The model's own default compaction: the same share of this agent's window.
  expect(windowFor('claude-haiku-4-5', b(1_000_000, 900_000, 'model-default'))).toBe(180_000)
  expect(windowFor('claude-opus-5-5', b(1_000_000, 900_000, 'model-default'))).toBe(900_000)
})
