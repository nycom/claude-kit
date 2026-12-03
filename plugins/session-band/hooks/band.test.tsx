import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = { plugin: 'session-band', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 140 } as never } as const

async function afterOneTurn($: Engine, on: On) {
  on('session.usage', () => ({ value: { cost: { usd: 1.16 }, context: { percent: 13 } } }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  await $.turn.start({ text: 'hi', turnId: 't1' } as never)
}

for (const surface of ['terminal', 'desktop'] as const) {
  // Upstream #46: the row used to answer without next(e), so savvy-progress and other bands vanished.
  test(`${surface}: a band beneath is drawn under the session row`, async ($, on) => {
    on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>band beneath</Text>
    })
    await afterOneTurn($, on)

    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.findAll({ type: 'Text', text: /^Turn$/ })).length).toBe(1)
    expect((await ui.findAll({ type: 'Text', text: /band beneath/ })).length).toBe(1)
    await ui.unmount()
  })

  test(`${surface}: with nothing beneath, the session row still draws alone`, async ($, on) => {
    await afterOneTurn($, on)
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.findAll({ type: 'Text', text: /^Turn$/ })).length).toBe(1)
    await ui.unmount()
  })
}
