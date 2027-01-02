import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demo, open, startUi, unlock } from './browser.ts'

test('the timeline shows changes, key reads and releases, of everything or of one app', async () => {
  const ui = await startUi()
  try {
    const { url } = await demo(ui)
    const p = await ui.page()
    await unlock(p, url)
    await open(p, 'activity')
    const main = p.locator('main')
    await main.getByText(/^You signed in/).first().waitFor()
    await main.getByRole('link', { name: 'Show the next high tide on the map' }).first().waitFor()

    // Long lists of names fold away.
    const added = main.locator('li', { hasText: 'You added NEXT_PUBLIC_SITE_URL' }).first()
    assert.ok(!(await added.innerText()).includes('RESEND_API_KEY'))
    await added.getByRole('button', { name: /^\d+ more$/ }).click()
    await added.getByText(/RESEND_API_KEY/).waitFor()

    const pick = (group: string, name: string) => p.getByRole('group', { name: group }).getByRole('button', { name }).click()
    await pick('What', 'Releases and errors')
    await main.getByText('DivisionByZeroError: VAT rate is 0').waitFor()
    assert.equal(await main.getByText(/^You /).count(), 0)
    await p.getByLabel('App', { exact: true }).selectOption({ label: 'Tidewatch' })
    await main.getByText('DivisionByZeroError: VAT rate is 0').waitFor({ state: 'detached' })
    await main.getByText('TypeError: harbour is undefined').waitFor()
    // Releases are made by neither you nor an AI tool here.
    await pick('Who', 'AI tools')
    await main.getByText(/Nothing here/).waitFor()

    await open(p, 'apps/tidewatch/activity')
    await main.getByText('TypeError: harbour is undefined').waitFor()
    assert.equal(await main.getByText(/signed in/).count(), 0)
    await pick('What', 'Key reads')
    await main.getByText(/^(Claude Code|Cursor|You) read the value of/).first().waitFor()
    assert.equal(await main.getByText('TypeError: harbour is undefined').count(), 0)
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})
