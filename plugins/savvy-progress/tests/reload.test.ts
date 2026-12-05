import { expect, mock, test } from 'claude-code/testing'
import type { OnT } from './drawing'

// A reload inside a running session fires no session.start, so savvy's tools, command and language
// must come back with the first hook that runs after it, with the options of the new load.
const host = (on: OnT) => {
  mock.clock(on)
  mock.env(on, { HOME: '/home/k' })
  const reg: { name: string; inputSchema?: { properties: Record<string, unknown> } }[] = []
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.register', (_$, e) => (reg.push(e as never), { value: { tool: e.name } }))
  on('command.register', (_$, e) => (reg.push(e as never), { value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  return reg
}
const names = (reg: { name: string }[]) => reg.map(r => r.name)
const submit = ($: { prompt: { submit(e: never): Promise<unknown> } }) =>
  $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } } as never)

test('after a reload, the next prompt registers the tools and command with the new options', { options: { sessionNeed: 'tool' } }, async ($, on) => {
  const reg = host(on)
  await submit($)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
  expect(Object.keys(reg[0]!.inputSchema!.properties)).toContain('blocked')
})

test('after a reload, a progress call registers before it runs, and only once', async ($, on) => {
  const reg = host(on)
  expect(await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', total: 1 } as never)).toEqual({ result: 'ok: Plan' } as never)
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', done: 1 } as never)
  await submit($)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
})

test('after a reload, a worker step call registers the tools', async ($, on) => {
  const reg = host(on)
  await $.tool.call({ tool: 'mcp__savvy-progress__step', agentId: 'w1', done: 0, total: 3 } as never)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
})

test('a started session registers once; later prompts and calls add nothing', async ($, on) => {
  const reg = host(on)
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  await submit($)
  await $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it' } as never)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
})

test('each new session registers again', async ($, on) => {
  const reg = host(on)
  await $.session.start({ cwd: '/w', source: 'startup' } as never)
  await $.session.start({ cwd: '/w', source: 'clear' } as never)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info', 'progress', 'step', 'agents-info'])
})

test('after a reload, a boot that fails once is tried again by the next prompt', async ($, on) => {
  mock.clock(on)
  mock.env(on, { HOME: '/home/k' })
  const reg: string[] = []
  let fail = true
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.register', (_$, e) => {
    if (fail) {
      fail = false
      throw new Error('busy')
    }
    reg.push(e.name)
    return { value: { tool: e.name } }
  })
  on('command.register', (_$, e) => (reg.push(e.name), { value: { command: e.name } }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  expect(await submit($)).toMatchObject({ text: 'go' })
  expect(reg).toEqual([])
  await submit($)
  expect(reg).toEqual(['progress', 'step', 'agents-info'])
})

test('after a reload, a spawn registers the tools', async ($, on) => {
  const reg = host(on)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'w1' }))
  await $.agent.spawn({ tool_use_id: 't', prompt: 'P', description: 'fix tests', subagentType: 'general-purpose', provider: 'claude', parentModel: 'x', background: false, fork: false } as never)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
})

test('after a reload, /agents-info answers in the language of the new load', { options: { language: 'ru' } }, async ($, on) => {
  host(on)
  on('ui.panes', () => ({ value: [] }))
  expect(await $.command.run({ command: 'agents-info', args: 'open' } as never)).toEqual({ text: 'Панель агентов открыта.' } as never)
})

test('a failed boot is logged to the debug log, and the next hook tries again', async ($, on) => {
  mock.clock(on)
  mock.env(on, { HOME: '/home/k' })
  const reg: { name: string }[] = []
  const logs: { text: string; to?: string }[] = []
  let isDown = true
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.log', (_$, e) => (logs.push(e as never), { value: undefined }))
  on('tool.register', (_$, e) => {
    if (isDown) throw new Error('registry down')
    return reg.push(e as never), { value: { tool: e.name } }
  })
  on('command.register', (_$, e) => (reg.push(e as never), { value: { command: e.name } }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await submit($)
  const failed = logs.filter(l => String(l.text).includes('boot failed'))
  expect(failed).toHaveLength(1)
  expect(failed[0]).toMatchObject({ to: 'debug' })
  isDown = false
  await submit($)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
  expect(logs.filter(l => String(l.text).includes('boot failed'))).toHaveLength(1)
})

test('a failed boot is toasted once, however many hooks retry it, and again after a boot that worked', async ($, on) => {
  mock.clock(on)
  mock.env(on, { HOME: '/home/k' })
  const toasts: string[] = []
  let isDown = true
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.toast', (_$, e) => (toasts.push(String((e as { text?: unknown }).text ?? e)), { value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.log', () => ({ value: undefined }))
  on('tool.register', (_$, e) => {
    if (isDown) throw new Error('registry down')
    return { value: { tool: e.name } }
  })
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await submit($)
  await submit($)
  await $.command.run({ command: 'agents-info', args: 'open' } as never)
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toContain('savvy-progress')
  expect(toasts[0]).toContain('tool.register')
  isDown = false
  await submit($)
  expect(toasts).toHaveLength(1)
  // A cleared session boots afresh: a new failure after a boot that worked is news.
  isDown = true
  await $.session.start({ cwd: '/w', source: 'clear' } as never).catch(() => undefined)
  await submit($)
  expect(toasts).toHaveLength(2)
})

test('a boot that works logs and toasts nothing', async ($, on) => {
  mock.clock(on)
  mock.env(on, { HOME: '/home/k' })
  const said: unknown[] = []
  const reg: { name: string }[] = []
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('ui.render', (h, e) => h.ui.resolve(e).Text({ children: [''] }))
  on('ui.toast', (_$, e) => (said.push(e), { value: undefined }))
  on('ui.log', (_$, e) => (said.push(e), { value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.register', (_$, e) => (reg.push(e as never), { value: { tool: e.name } }))
  on('command.register', (_$, e) => (reg.push(e as never), { value: { command: e.name } }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await submit($)
  await submit($)
  expect(names(reg)).toEqual(['progress', 'step', 'agents-info'])
  expect(said).toEqual([])
})
