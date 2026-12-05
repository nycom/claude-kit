import { expect, mock, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import { imgOf, PROPS, setup, spawn } from './drawing'
import type { $T } from './drawing'

// A run that ends without an answer keeps status 'failed' (readers rely on it) and records why in
// endReason: the host's turn.complete reason (answer, refusal, aborted or error in Claude Code
// 2.1.330 and 2.1.336), or 'killed' for a teammate the roster reports killed. An interrupted run
// (aborted, killed) is drawn as stopped, in grey; an error or a refusal stays a red failure.

let runs: { endReason?: string; status: string }[] = []
const READER: Plugin = {
  name: 'reader',
  register(on) {
    on('prompt.submit', async ($, e, next) => {
      if (e.text === 'read agents') $.ui.toast(`agents:${JSON.stringify(await $.state.get({ plugin: 'savvy-progress', key: 'agents' } as never))}`)
      return next(e)
    })
  },
}
const agentsOf = async ($: $T) => {
  await $.prompt.submit({ text: 'read agents', origin: { kind: 'task-notification' }, wait: false } as never)
  return runs
}
const host = (on: Parameters<typeof setup>[0]) => {
  const clock = setup(on)
  on('ui.toast', (_$, e) => (e.text.startsWith('agents:') && (runs = (JSON.parse(e.text.slice(7)) as { value: typeof runs }).value), { value: undefined }))
  return clock
}
const finish = ($: $T, reason: string, agentId = 'w1', isAborted = reason === 'aborted') =>
  $.turn.complete({ reason, answer: '', durationMs: 0, isAborted, turnId: agentId, agentId } as never)

type Node = { type: string; text?: string; props?: { alt?: string; source?: string; color?: string; props?: { source?: string } } }
const desktop = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'desktop', component: 'Pane', requestId: 'savvy-agents', props: PROPS })
  const nodes = (await ui.findAll({})) as unknown as Node[]
  await ui.unmount()
  return nodes.map(n => `${imgOf(n as never)?.alt ?? ''}\n${imgOf(n as never)?.source ?? ''}`).join('\n')
}
const terminal = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'terminal', component: 'Pane', requestId: 'savvy-agents', props: { bodyColumns: 120, hasSurvey: false, maxRows: 40 } as never })
  const nodes = (await ui.findAll({})) as unknown as Node[]
  await ui.unmount()
  return nodes
}
const compactIcons = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'desktop', component: 'Pane', requestId: 'savvy-agents', props: PROPS })
  await ui.post({ press: true }, { in: 'compact' })
  const nodes = (await ui.findAll({})) as unknown as Node[]
  await ui.unmount()
  return nodes.map(n => n.props?.props?.source ?? n.props?.source ?? '').join('\n')
}
const RED_CROSS = 'stroke="#D0453F"'
const GREY_SQUARE = 'rx="1.5" fill="#9a9a96"'

for (const reason of ['answer', 'aborted', 'error', 'refusal']) {
  test(`a run that ends with ${reason} keeps its status and records ${reason === 'answer' ? 'no' : 'its'} endReason`, { plugins: [READER] }, async ($, on) => {
    host(on)
    await spawn($, 'fix tests')
    await finish($, reason)
    const [run] = await agentsOf($)
    expect(run!.status).toBe(reason === 'answer' ? 'done' : 'failed')
    expect(run!.endReason).toBe(reason === 'answer' ? undefined : reason)
  })
}

test('an interrupted run is drawn as stopped, not as a red failure', async ($, on) => {
  const clock = host(on)
  await spawn($, 'fix tests')
  await clock.advance(42_000)
  await finish($, 'aborted')
  const drawn = await desktop($)
  expect(drawn).toContain('stopped after 0:42')
  expect(drawn).toContain('fix tests: Opus 5.5, stopped')
  expect(drawn).toContain(GREY_SQUARE)
  expect(drawn).not.toContain(RED_CROSS)
  expect(drawn).not.toContain('failed')
  expect(drawn).not.toContain('error')
})

test('the compact view draws a stopped run grey and a failed one red', async ($, on) => {
  host(on)
  await spawn($, 'a')
  await finish($, 'aborted')
  expect(await compactIcons($)).toContain(GREY_SQUARE)
  await spawn($, 'b')
  await finish($, 'error', 'w2')
  const icons = await compactIcons($)
  expect(icons).toContain(GREY_SQUARE)
  expect(icons).toContain(RED_CROSS)
})

test('an aborted turn is recorded as aborted whatever reason the host gives', { plugins: [READER] }, async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  await finish($, 'error', 'w1', true)
  const [run] = await agentsOf($)
  expect(run!.endReason).toBe('aborted')
})

test('a stopped run that works again loses its endReason', { plugins: [READER] }, async ($, on) => {
  host(on)
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: { model: 'claude-opus-5-5', input_tokens: 1_000, output_tokens: 100 } } as never
  })
  await spawn($, 'fix tests')
  await finish($, 'aborted')
  for await (const _ of $.turn.step({ turnId: 'w1', index: 0, model: 'claude-opus-5-5', messageCount: 1, agentId: 'w1' } as never)) void _
  const [run] = await agentsOf($)
  expect(run!.status).toBe('running')
  expect(run!.endReason).toBeUndefined()
})

test('a run that errors is still drawn as a red failure', async ($, on) => {
  const clock = host(on)
  await spawn($, 'fix tests')
  await clock.advance(42_000)
  await finish($, 'error')
  const drawn = await desktop($)
  expect(drawn).toContain('failed after 0:42')
  expect(drawn).toContain('fix tests: Opus 5.5, failed')
  expect(drawn).toContain(RED_CROSS)
  expect(drawn).not.toContain(GREY_SQUARE)
})

test('terminal: a stopped run shows a grey ■, a failed one a red ✗', async ($, on) => {
  host(on)
  await spawn($, 'a')
  await spawn($, 'b')
  await finish($, 'aborted', 'w1')
  await finish($, 'error', 'w2')
  const nodes = await terminal($)
  expect(nodes.find(n => n.text === '■')?.props?.color).toBe('gray')
  expect(nodes.find(n => n.text === '✗')?.props?.color).toBe('red')
})

test('a teammate the roster reports killed is stopped; one it reports failed is not', { plugins: [READER] }, async ($, on) => {
  mock.clock(on)
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_$, e) => (e.text.startsWith('agents:') && (runs = (JSON.parse(e.text.slice(7)) as { value: typeof runs }).value), { value: undefined }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  let roster: { id: string; teammateId: string; status: string; description: string; type: string }[] = []
  on('agent.spawn', (_$, e) => ({ model: 'claude-opus-5-5', agentId: `${e.name}@crew`, teammateId: `${e.name}@crew` }))
  on('agent.list', () => ({ value: roster }) as never)
  on('classic.Stop', () => ({}))
  for (const name of ['scout', 'tester'])
    await $.agent.spawn({ tool_use_id: name, prompt: '', description: name, subagentType: 'general-purpose', provider: 'claude', parentModel: 'x', background: true, fork: false, name, isTeammate: true } as never)
  roster = [
    { id: 'scout@crew', teammateId: 'scout@crew', status: 'killed', description: 'scout', type: 'teammate' },
    { id: 'tester@crew', teammateId: 'tester@crew', status: 'failed', description: 'tester', type: 'teammate' },
  ]
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [] } as never)
  const list = await agentsOf($)
  expect(list.map(a => [a.status, a.endReason])).toEqual([
    ['failed', 'killed'],
    ['failed', undefined],
  ])
  const drawn = await desktop($)
  expect(drawn).toContain('scout: Opus 5.5, stopped')
  expect(drawn).toContain('tester: Opus 5.5, failed')
  expect(drawn).toContain('stopped after')
  expect(drawn).toContain('failed after')
  expect(drawn).toContain(GREY_SQUARE)
  expect(drawn).toContain(RED_CROSS)
})

test('terminal compact: a stopped run is a grey ■, with no ✗', async ($, on) => {
  host(on)
  await spawn($, 'a')
  await finish($, 'aborted')
  await compactIcons($) // flips the shared compact view on, from the desktop pane
  const glyphs = (await terminal($)).filter(n => n.props?.color !== undefined && (n.text?.trim() === '■' || n.text?.trim() === '✗'))
  expect(glyphs.map(n => [n.text?.trim(), n.props?.color])).toEqual([['■', 'gray']])
})
