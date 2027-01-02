import assert from 'node:assert/strict'
import { test } from 'node:test'
import { relatedTo } from '../../shared/related.ts'
import { demo, open, startUi, unlock } from './browser.ts'

test('link apps that belong together, and say that two do not', async () => {
  const ui = await startUi()
  try {
    const { url, vault } = await demo(ui)
    const p = await ui.page()
    await unlock(p, url)
    const linked = async (slug: string) => (await vault.sync(), relatedTo(vault.data, vault.data.apps.find((a) => a.slug === slug)!).map((a) => a.name))

    await open(p, 'apps')
    const asks = p.getByRole('list', { name: 'Apps that may belong together' })
    await asks.getByText('README.md of Invoice Fox mentions Pingboard.').waitFor()
    await asks.getByRole('button', { name: 'Yes, link them' }).click()
    await asks.waitFor({ state: 'detached' })
    await p.getByText('Works with Invoice Fox, Tidewatch').waitFor()
    assert.deepEqual(await linked('invoice-fox'), ['Pingboard'])

    // From the other side, by hand: one goes, one comes.
    await open(p, 'apps/pingboard')
    await p.getByRole('button', { name: 'Change', exact: true }).click()
    const dialog = p.getByRole('dialog', { name: 'What works with Pingboard?' })
    await dialog.getByRole('button', { name: 'Invoice Fox', pressed: true }).click()
    await dialog.getByRole('button', { name: 'Panela', pressed: false }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual([await linked('pingboard'), await linked('invoice-fox')], [['Panela', 'Tidewatch'], []])

    // The box on the map leads to the other app.
    await p.locator('[data-node^="app:"]', { hasText: 'Panela' }).click()
    await p.getByRole('heading', { name: /^Panela/, level: 1 }).waitFor()

    // A no stays a no.
    const [fox, notes] = ['invoice-fox', 'margin-notes'].map((x) => vault.data.apps.find((a) => a.slug === x)!)
    await vault.patch(fox!.id, { hints: [{ appId: notes!.id, how: 'name', from: 'x' }] })
    await open(p, 'apps/margin-notes')
    await p.getByText('Do Invoice Fox and Margin Notes belong together?').waitFor()
    await p.getByRole('button', { name: 'No', exact: true }).click()
    await p.getByText('Do Invoice Fox and Margin Notes').waitFor({ state: 'detached' })
    await vault.sync()
    assert.deepEqual(vault.data.apps.find((a) => a.id === fox!.id)!.notNeeded?.filter((x) => x.startsWith('related:')), [`related:${notes!.id}`])
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})
