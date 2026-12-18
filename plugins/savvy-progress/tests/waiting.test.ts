import { expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import { end, setup, spawn } from './drawing'
import type { $T, OnT } from './drawing'

// A background subagent that ends its turn while its own background work (a shell, a monitor) still
// runs has not handed back. Claude Code 2.1.337 still lists it running at that turn.complete, waiting
// just after, and completed at the turn.complete of its real end; a foreground run is never listed.
// It resumes under the same id: its next request is a turn.step.

let roster: { id: string; teammateId?: string; status: string; description: string; type: string }[] = []
const listed = (status: string) => (roster = [{ id: 'w1', status, description: 'fix tests', type: 'general-purpose' }])

// The agents atom as a reader sees it (stopped.test.ts does the same).
let runs: { status: string; waiting?: true; endReason?: string }[] = []
const READER: Plugin = {
  name: 'reader',
  register(on) {
    on('prompt.submit', async ($, e, next) => {
      if (e.text === 'read agents') $.ui.toast(`agents:${JSON.stringify(await $.state.get({ plugin: 'savvy-progress', key: 'agents' } as never))}`)
      return next(e)
    })
  },
}
const R = { plugins: [READER] }
const row = async ($: $T) => {
  await $.prompt.submit({ text: 'read agents', origin: { kind: 'task-notification' }, wait: false } as never)
  const [r] = runs
  return { status: r?.status, waiting: r?.waiting, endReason: r?.endReason }
}

const host = (on: OnT) => {
  const clock = setup(on)
  roster = []
  runs = []
  on('ui.toast', (_$, e) => (e.text.startsWith('agents:') && (runs = (JSON.parse(e.text.slice(7)) as { value: typeof runs }).value), { value: undefined }))
  on('agent.list', () => ({ value: roster }) as never)
  on('classic.Stop', () => ({}))
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], usage: { model: 'claude-opus-5-5', input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as never
  })
  return clock
}
const work = async ($: $T) => {
  for await (const _ of $.turn.step({ turnId: 'w1', index: 0, model: 'claude-opus-5-5', messageCount: 1, agentId: 'w1' } as never)) void _
}
const stop = ($: $T) => $.classic.Stop({ stop_hook_active: false, background_tasks: [], session_crons: [] } as never)
const pane = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'terminal', component: 'Pane', requestId: 'savvy-agents', props: { bodyColumns: 120, hasSurvey: false, maxRows: 40 } as never })
  const text = (await ui.findAll({})).map(n => n.text ?? '').join('|')
  await ui.unmount()
  return text
}

test('a run whose turn ends while the roster still lists it stays running past the next prompt', async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  listed('running')
  await end($, 'w1') // the answer, then the user's next prompt
  const text = await pane($)
  expect(text).toContain('1 running')
  expect(text).not.toContain('fix tests✓')
  expect(text).not.toContain('1 done')

  // The roster says waiting at the main session's stop: still running.
  listed('waiting')
  await stop($)
  expect(await pane($)).toContain('1 running')
})

test('a waiting run resumes, then ends done when the roster says it completed', async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  listed('running')
  await end($, 'w1')
  await work($)
  expect(await pane($)).toContain('1 running')
  listed('completed')
  await end($, 'w1', 'answer', false)
  const text = await pane($)
  expect(text).toContain('fix tests✓')
  expect(text).toContain('1 done')
  expect(text).not.toContain('1 running')
})

test('a run already moved to Ended goes back to Running when it works again', async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  await end($, 'w1') // not listed: ended done, then moved to Ended by the next prompt
  expect(await pane($)).not.toContain('1 running')
  await work($)
  const text = await pane($)
  expect(text).toContain('1 running')
  expect(text).not.toContain('fix tests✓')
})

test('a waiting run whose last turn end was missed ends at the stop once the roster drops it', async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  listed('running')
  await end($, 'w1', 'answer', false)
  roster = []
  await stop($)
  const text = await pane($)
  expect(text).toContain('fix tests✓')
  expect(text).not.toContain('1 running')
})

test('a foreground run (never listed) still ends done at its answer', async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  await end($, 'w1', 'answer', false)
  const text = await pane($)
  expect(text).toContain('fix tests✓')
  expect(text).not.toContain('1 running')
})

test("a savvy worker's running count holds while it waits, and comes back when an ended one works again", async ($, on) => {
  const running: number[] = []
  on('state.set', (_$, e, next) => {
    const s = e as { key?: string; value?: { running?: number } | null }
    if (s.key === 'flow' && s.value) running.push(s.value.running ?? 0)
    return next(e)
  })
  host(on)
  await spawn($, 'fix tests', 'savvy-medium')
  expect(running.at(-1)).toBe(1)
  listed('running')
  await end($, 'w1', 'answer', false)
  expect(running.at(-1)).toBe(1)
  listed('completed')
  await end($, 'w1', 'answer', false)
  expect(running.at(-1)).toBe(0)
  await work($)
  expect(running.at(-1)).toBe(1)
})

test('the waiting field is set while it waits and cleared when it works again or ends', R, async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  listed('waiting') // the roster may already say waiting at the turn end
  await end($, 'w1', 'answer', false)
  expect(await row($)).toEqual({ status: 'running', waiting: true, endReason: undefined })
  await work($)
  expect(await row($)).toEqual({ status: 'running', waiting: undefined, endReason: undefined })
  listed('running')
  await end($, 'w1', 'answer', false)
  expect((await row($)).waiting).toBe(true)
  listed('completed') // its real end, no step between
  await end($, 'w1', 'answer', false)
  expect(await row($)).toEqual({ status: 'done', waiting: undefined, endReason: undefined })
})

test('a waiting run that is aborted ends failed with the field cleared, roster or not', R, async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  listed('running')
  await end($, 'w1', 'answer', false)
  await $.turn.complete({ reason: 'aborted', answer: '', durationMs: 0, isAborted: true, turnId: 'w1', agentId: 'w1' } as never)
  expect(await row($)).toEqual({ status: 'failed', waiting: undefined, endReason: 'aborted' })
})

test('the stop reconcile clears the field when it ends a waiting run', R, async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  listed('running')
  await end($, 'w1', 'answer', false)
  listed('killed')
  await stop($)
  expect(await row($)).toEqual({ status: 'failed', waiting: undefined, endReason: 'killed' })
})

test('a run marked ended that the roster still lists at its turn end is running and waiting again', R, async ($, on) => {
  const running: number[] = []
  on('state.set', (_$, e, next) => {
    const s = e as { key?: string; value?: { running?: number } | null }
    if (s.key === 'flow' && s.value) running.push(s.value.running ?? 0)
    return next(e)
  })
  host(on)
  await spawn($, 'fix tests', 'savvy-medium')
  await end($, 'w1', 'answer', false) // not listed: ended done
  expect(running.at(-1)).toBe(0)
  listed('running') // alive after all, its steps unseen
  await end($, 'w1', 'answer', false)
  expect(await row($)).toEqual({ status: 'running', waiting: true, endReason: undefined })
  expect(running.at(-1)).toBe(1)
})

test('an in-process teammate listed running at its turn end still ends done', R, async ($, on) => {
  host(on)
  await spawn($, 'fix tests')
  roster = [{ id: 'w1', teammateId: 'w1@crew', status: 'running', description: 'fix tests', type: 'teammate' }]
  await end($, 'w1', 'answer', false)
  expect(await row($)).toEqual({ status: 'done', waiting: undefined, endReason: undefined })
})

const plan = ($: $T) =>
  $.tool.call({ tool: 'mcp__savvy-progress__progress', title: 'Ship it', total: 2, tasks: [{ title: 'a' }, { title: 'b' }] } as never)
const band = async ($: $T) => {
  const ui = await $.ui.mount({ plugin: 'savvy-progress', surface: 'desktop', component: 'AbovePrompt', props: { bodyColumns: 120, hasSurvey: false, maxRows: 5 } as never })
  const alt = (await ui.findAll({ type: 'Svg' })).map(n => (n as unknown as { props?: { alt?: string } }).props?.alt)[0]
  await ui.unmount()
  return alt
}

test('a waiting +done worker ended by the stop reconcile ticks its task', async ($, on) => {
  host(on)
  await plan($)
  await spawn($, 'a merge') // w1: merge=close+done
  listed('running')
  await end($, 'w1', 'answer', false)
  expect(await band($)).toContain('0/2')
  roster = []
  await stop($)
  expect(await band($)).toContain('1/2')
})

test('a waiting merge that answered ok: false ticks nothing when the stop reconcile ends it', async ($, on) => {
  host(on)
  on('tool.call', { tool: 'StructuredOutput' as never }, () => ({ result: 'accepted' }) as never)
  await plan($)
  await spawn($, 'a merge') // w1
  await $.tool.call({ tool: 'StructuredOutput', agentId: 'w1', ok: false } as never)
  listed('running')
  await end($, 'w1', 'answer', false)
  roster = []
  await stop($)
  expect(await band($)).toContain('0/2')
})

test('a resumed worker on a ticked task takes the tick back, as a resumed spawn does', async ($, on) => {
  const clock = host(on)
  await plan($)
  await spawn($, 'a fix') // w1, a working stage
  await spawn($, 'a merge') // w2
  await end($, 'w2', 'answer', false)
  await end($, 'w1', 'answer', false)
  expect(await band($)).toContain('1/2')
  await clock.advance(1_000)
  await work($) // w1 works again
  expect(await band($)).toContain('0/2')
  await end($, 'w1', 'answer', false) // and ends with no new merge: the old one's tick stays off
  expect(await band($)).toContain('0/2')
})
