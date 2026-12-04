import { expect, mock, test } from 'claude-code/testing'

// The atom contract's version, read by other plugins (clawpit) to tell builds apart.
// Store key `contract` under `savvy-progress`, a number, written once at boot. 1 is the atom shapes
// shipped up to and including 1.5.0; a reader that finds the key missing must treat it as 1.
// Pinned: changing the key, the type or the value breaks every reader. A new shape gets a new number.
test('boot writes the atom contract version 1 under savvy-progress.contract', async ($, on) => {
  mock.env(on, { HOME: '/home/k' })
  const sets: unknown[] = []
  on('state.set', (_$, e, next) => {
    const s = e as { plugin?: string; key?: string; value?: unknown }
    if (s.plugin === 'savvy-progress' && s.key === 'contract') sets.push(s.value)
    return next(e)
  })
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('tool.register', (_$, e) => ({ value: { tool: e.name } }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  expect(sets).toEqual([1])
})
