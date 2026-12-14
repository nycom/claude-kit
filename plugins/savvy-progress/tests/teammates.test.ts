import { expect, mock, test } from 'claude-code/testing'
import type { $T, OnT as On } from './drawing'

// Upstream #57: a teammate in a terminal pane of its own runs no loop here. Its spawn answers its
// address as both agentId and teammateId (as Claude Code 2.1.330 does in tmux), and no turn.step or
// turn.complete ever reaches its row. Once its task is done the roster lists it as idle.

let roster: { id: string; teammateId?: string; status: string; description: string; type: string }[] = []
let listCalls = 0

const setup = (on: On) => {
  mock.clock(on)
  roster = []
  listCalls = 0
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.spawn', (_$, e) =>
    e.name ? { model: 'claude-opus-5-5', agentId: `${e.name}@crew`, teammateId: `${e.name}@crew` } : { model: 'claude-opus-5-5', agentId: 'w1' },
  )
  on('agent.list', () => (listCalls++, { value: roster }) as never)
  on('classic.Stop', () => ({}))
  on('turn.complete', () => ({ text: '' }))
}

const spawn = ($: $T, name?: string) =>
  $.agent.spawn({ tool_use_id: name ? 'tu-scout' : 'tu-w1', prompt: '', description: name ? 'scout the repo' : 'pick db', subagentType: 'general-purpose', provider: 'claude', parentModel: 'x', background: true, fork: false, ...(name && { name, isTeammate: true }) } as never)

const stop = ($: $T) => $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [] } as never)

const pane = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'terminal', component: 'Pane', requestId: 'savvy-agents', props: { bodyColumns: 120, hasSurvey: false, maxRows: 40 } as never })
  const text = (await ui.findAll({})).map(n => n.text ?? '').join('|')
  await ui.unmount()
  return text
}

test('a teammate the roster no longer lists ends at the next stop', async ($, on) => {
  setup(on)
  await spawn($, 'scout')
  roster = [{ id: 'scout@crew', teammateId: 'scout@crew', status: 'running', description: 'scout the repo', type: 'teammate' }]
  await stop($)
  expect(await pane($)).toContain('1 running')

  roster = []
  await stop($)
  // Held in Running with its done pose until the next prompt, as a finished subagent is.
  const text = await pane($)
  expect(text).toContain('scout the repo✓')
  expect(text).toContain('1 done')
  expect(text).not.toContain('1 running')
})

test('a teammate the roster lists as idle (its task done) ends at the next stop', async ($, on) => {
  setup(on)
  await spawn($, 'scout')
  roster = [{ id: 'scout@crew', teammateId: 'scout@crew', status: 'idle', description: 'scout the repo', type: 'teammate' }]
  await stop($)
  const text = await pane($)
  expect(text).toContain('scout the repo✓')
  expect(text).not.toContain('1 running')
})

test('a teammate the roster lists as failed ends failed', async ($, on) => {
  setup(on)
  await spawn($, 'scout')
  roster = [{ id: 'scout@crew', teammateId: 'scout@crew', status: 'failed', description: 'scout the repo', type: 'teammate' }]
  await stop($)
  expect(await pane($)).toContain('failed')
})

test('a stop with no teammate rows never asks for the roster', async ($, on) => {
  setup(on)
  await spawn($)
  await stop($)
  expect(listCalls).toBe(0)
})

test('a savvy teammate ended by the roster leaves the running count', async ($, on) => {
  setup(on)
  let running = -1
  on('state.set', (_$, e, next) => {
    const s = e as { key?: string; value?: { running?: number } | null }
    if (s.key === 'flow' && s.value) running = s.value.running ?? 0
    return next(e)
  })
  await $.agent.spawn({ tool_use_id: 'tu-s', prompt: '', description: 'scout the repo', subagentType: 'savvy-medium', provider: 'claude', parentModel: 'x', background: true, fork: false, name: 'scout', isTeammate: true } as never)
  expect(running).toBe(1)
  roster = []
  await stop($)
  expect(running).toBe(0)
})

test('a teammate with a +done label ended by the stop reconcile ticks no task', async ($, on) => {
  setup(on)
  let done = -1
  on('state.set', (_$, e, next) => {
    const s = e as { key?: string; value?: { done?: number } | null }
    if (s.key === 'flow' && s.value) done = s.value.done ?? 0
    return next(e)
  })
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', total: 2, tasks: [{ title: 'a' }, { title: 'b' }] } as never)
  await $.agent.spawn({ tool_use_id: 'tu-merger', prompt: '', description: 'a merge', subagentType: 'general-purpose', provider: 'claude', parentModel: 'x', background: true, fork: false, name: 'merger', isTeammate: true } as never)
  roster = [{ id: 'merger@crew', teammateId: 'merger@crew', status: 'idle', description: 'a merge', type: 'teammate' }]
  await stop($)
  expect(await pane($)).not.toContain('1 running')
  expect(done).toBe(0)
})
