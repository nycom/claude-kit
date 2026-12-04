import { expect, mock, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'

import { end, setup, spawn, T0 } from './drawing'
import type { $T, OnT } from './drawing'

// The surface other plugins and the private fanout fork build on, written down in CONTRACT.md at the
// repo root. Each test here pins one part of it. Additive only: a new name or optional field may be
// added (add it to CONTRACT.md too); renaming or removing one breaks readers and must fail here.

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

const KEYS = ['flow', 'agents', 'panel', 'now', 'theme', 'background', 'status', 'stages', 'mainTurn', 'need', 'contract']
const DEFAULT_STAGES = ['implement=delegate', 'review=review', 'fix=review', 'validate=review', 'recheck=review', 'merge=close+done', 'docs=close+finish']
const TIERS = ['fable', 'heavy', 'careful', 'medium', 'light']

// Another plugin reading every savvy atom, as clawpit does: `read atoms` toasts them as JSON.
let atoms: Record<string, unknown> = {}
const READER: Plugin = {
  name: 'reader',
  register(on) {
    on('prompt.submit', async ($, e, next) => {
      // The host wants each key spelled as a literal.
      if (e.text === 'read atoms')
        $.ui.toast(
          `atoms:${JSON.stringify({
            flow: await $.state.get({ plugin: 'savvy-progress', key: 'flow' } as never),
            agents: await $.state.get({ plugin: 'savvy-progress', key: 'agents' } as never),
            panel: await $.state.get({ plugin: 'savvy-progress', key: 'panel' } as never),
            now: await $.state.get({ plugin: 'savvy-progress', key: 'now' } as never),
            theme: await $.state.get({ plugin: 'savvy-progress', key: 'theme' } as never),
            background: await $.state.get({ plugin: 'savvy-progress', key: 'background' } as never),
            status: await $.state.get({ plugin: 'savvy-progress', key: 'status' } as never),
            stages: await $.state.get({ plugin: 'savvy-progress', key: 'stages' } as never),
            mainTurn: await $.state.get({ plugin: 'savvy-progress', key: 'mainTurn' } as never),
            need: await $.state.get({ plugin: 'savvy-progress', key: 'need' } as never),
            contract: await $.state.get({ plugin: 'savvy-progress', key: 'contract' } as never),
          })}`,
        )
      return next(e)
    })
  },
}

const host = (on: OnT) => {
  setup(on)
  mock.env(on, { HOME: '/home/k' })
  const reg: { name: string; inputSchema?: { properties: Record<string, { enum?: string[]; items?: { properties: Record<string, { enum?: string[] }>; required?: string[] } }>; required?: string[] } }[] = []
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('ui.toast', (_$, e) => (e.text.startsWith('atoms:') && (atoms = JSON.parse(e.text.slice(6)) as never), { value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('tool.register', (_$, e) => (reg.push(e as never), { value: { tool: e.name } }))
  on('command.register', (_$, e) => (reg.push(e as never), { value: { command: e.name } }))
  on('classic.Stop', () => ({}))
  on('tool.call', { tool: 'CronCreate' }, () => ({ result: { id: 'c1', humanSchedule: 'every 5 minutes', recurring: true, nextFireAt: T0 + 300_000 } }) as never)
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: { model: 'claude-opus-5-5', input_tokens: 9, output_tokens: 9 } } as never
  })
  return reg
}
const readAtoms = async ($: $T) => {
  atoms = {}
  await $.prompt.submit({ text: 'read atoms', origin: { kind: 'task-notification' }, wait: false } as never)
  // state.get answers { value, version }.
  return Object.fromEntries(Object.entries(atoms).map(([k, v]) => [k, (v as { value?: unknown } | null)?.value]))
}
const work = async ($: $T, agentId?: string, model = 'claude-opus-5-5', effort?: string) => {
  for await (const _ of $.turn.step({ turnId: agentId ?? 'main', index: 0, model, effort, messageCount: 1, agentId } as never)) void _
}
const keysOf = (v: unknown) => Object.keys(v as object).sort()

test('tools, params and the command keep their names', { options: { sessionNeed: 'tool' } }, async ($, on) => {
  const reg = host(on)
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  // New names may be added; defaults.test.ts pins the exact list.
  expect(reg.map(r => r.name)).toEqual(expect.arrayContaining(['progress', 'step', 'agents-info']))
  const [progress, step] = ['progress', 'step'].map(n => reg.find(r => r.name === n))
  expect(keysOf(progress!.inputSchema!.properties)).toEqual(expect.arrayContaining(['title', 'total', 'done', 'phase', 'finished', 'tasks', 'blocked']))
  expect(progress!.inputSchema!.properties.phase!.enum).toEqual(['plan', 'design', 'delegate', 'review', 'close'])
  const task = progress!.inputSchema!.properties.tasks!.items!
  expect(keysOf(task.properties)).toEqual(expect.arrayContaining(['title', 'tier', 'after', 'model', 'effort']))
  expect(task.required).toEqual(['title', 'tier'])
  expect(task.properties.tier!.enum).toEqual(TIERS)
  expect(keysOf(step!.inputSchema!.properties)).toEqual(expect.arrayContaining(['done', 'total', 'note', 'failed', 'reason', 'error', 'blocked']))
  expect(step!.inputSchema!.required).toEqual(['done'])
})

test('the default stage words are the seven pinned ones', { options: { stages: 'not a list' as never }, plugins: [READER] }, async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  expect((await readAtoms($)).stages).toEqual(DEFAULT_STAGES)
})

test('a scripted run fills every atom key with its pinned fields', { options: { sessionNeed: 'tool' }, plugins: [READER] }, async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  const progress = (input: object) => $.tool.call({ tool: 'mcp__savvy-progress__progress', ...input } as never)
  await progress({ title: 'Ship it', total: 2, phase: 'delegate', tasks: [{ title: 'a', tier: 'medium' }, { title: 'b', tier: 'light', after: [1], model: 'sonnet', effort: 'low' }] })
  await work($)
  await spawn($, 'a implement', 'savvy-flow:savvy-medium')
  await work($, 'w1', 'claude-opus-5-5[1m]', 'medium')
  await $.tool.call({ tool: 'mcp__savvy-progress__step', agentId: 'w1', done: 1, total: 3, note: 'tests', failed: true, reason: 'red', error: 'E1', blocked: 'which db?' } as never)
  await spawn($, 'a merge')
  await end($, 'w2', 'answer', false)
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true } as never)
  await $.tool.call({ tool: 'CronCreate', cron: '*/5 * * * *', prompt: 'check the deploy' } as never)
  await progress({ blocked: 'go on?' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [], last_assistant_message: 'STATUS  kit  2026-12-05\n\nLEFT\n  1. merge' } as never)
  const a = await readAtoms($)

  expect(keysOf(a)).toEqual([...KEYS].sort())
  expect(keysOf(a.flow)).toEqual(expect.arrayContaining(['title', 'total', 'done', 'running', 'phase', 'isFinished', 'tasks', 'doneTitles']))
  expect(keysOf((a.flow as { tasks: unknown[] }).tasks[1])).toEqual(expect.arrayContaining(['title', 'tier', 'after', 'model', 'effort']))
  const runs = a.agents as Record<string, unknown>[]
  expect(runs).toHaveLength(2)
  expect(keysOf(runs[0])).toEqual(
    expect.arrayContaining([
      'id', 'agentId', 'type', 'description', 'model', 'modelFamily', 'modelVersion', 'status', 'startedAt', 'contextTokens', 'contextMax',
      'tokens', 'costUsd', 'steps', 'round', 'stepDone', 'stepTotal', 'stepNote', 'failedAttempts', 'failNote', 'failLine', 'blocked',
      'effort', 'modelLong',
    ]),
  )
  expect(runs[0]).toMatchObject({ status: 'running', costUsd: expect.any(Number), failNote: 'red', failLine: 'E1', blocked: 'which db?' })
  expect(keysOf(runs[1])).toEqual(expect.arrayContaining(['endedAt', 'heldDone']))
  expect(runs[1]!.status).toBe('done')
  const bg = a.background as Record<string, unknown>[]
  expect(keysOf(bg[0])).toEqual(expect.arrayContaining(['id', 'kind', 'text', 'status', 'startedAt']))
  expect(keysOf(bg.find(x => x.kind === 'cron'))).toEqual(expect.arrayContaining(['schedule', 'nextAt']))
  expect(a.need).toMatchObject({ text: 'go on?', since: expect.any(Number), source: 'tool' })
  expect(keysOf(a.status)).toEqual(['gate', 'header'])
  expect(keysOf(a.panel)).toEqual(expect.arrayContaining(['isCompact', 'isDoneCollapsed', 'autoOpenedFor']))
  expect(typeof a.now).toBe('number')
  expect(a.mainTurn).toBe(true)
  // Written only from Omarchy's colors.toml (a Palette); theme.test.ts pins that path.
  expect(a.theme ?? null).toBeNull()
  expect(a.stages).toEqual(DEFAULT_STAGES)
  expect(a.contract).toBe(1)
})

// A label belongs to a task when it equals the title or starts with `title + ' '`; the word after the
// title is the stage word; `+done` ticks the task when that agent ends done; `+finish` reads the last word.
test('the "<task> <verb>" label rule moves the flow', { plugins: [READER] }, async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', total: 2, tasks: [{ title: 'a', tier: 'medium' }, { title: 'a b', tier: 'medium' }] } as never)
  // A title is a whole word: `areview` is not task `a` at stage review.
  await spawn($, 'areview')
  expect(((await readAtoms($)).flow as { phase: string }).phase).toBe('plan')
  await spawn($, 'a b review')
  expect(((await readAtoms($)).flow as { phase: string }).phase).toBe('review')
  await spawn($, 'a b merge')
  await end($, 'w3')
  expect((await readAtoms($)).flow).toMatchObject({ done: 1, doneTitles: ['a b'] })
  await spawn($, 'a merge')
  await end($, 'w4')
  await spawn($, 'a docs validate')
  await end($, 'w5')
  await end($, 'w1')
  await end($, 'w2')
  expect((await readAtoms($)).flow).toMatchObject({ done: 2, phase: 'close', isFinished: false })
  await spawn($, 'a docs')
  await end($, 'w6')
  expect((await readAtoms($)).flow).toMatchObject({ isFinished: true })
})
