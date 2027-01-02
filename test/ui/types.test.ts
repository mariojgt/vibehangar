import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { App } from '../../shared/model.ts'
import { demo, open, startUi, unlock } from './browser.ts'

test('find apps by what they are and by your own categories, and correct them', async () => {
  const ui = await startUi()
  try {
    const { url, vault } = await demo(ui)
    const p = await ui.page()
    await unlock(p, url)
    await p.getByRole('button', { name: /^Apps.*3 Website.*1 Android.*1 iPhone and iPad.*1 Extension/ }).click()
    const cards = p.locator('main ul > li.brand')
    const names = async () => (await cards.locator('.font-display').allTextContents()).sort()
    const type = p.getByRole('group', { name: 'Type' })
    const category = p.getByRole('group', { name: 'Category' })
    await type.getByRole('button', { name: 'Android 1' }).click()
    assert.deepEqual(await names(), ['Panela'])
    await cards.getByText('iPhone and iPad').waitFor()

    // Somebody who looks at one app and comes back finds the list as it was.
    await cards.getByRole('link').click()
    await p.getByRole('heading', { name: /^Panela/, level: 1 }).waitFor()
    await p.goBack()
    await cards.first().waitFor()
    assert.deepEqual(await names(), ['Panela'])
    await category.getByRole('button', { name: 'Client work 0' }).click()
    await p.getByText('No app fits these filters').waitFor()
    await p.getByRole('button', { name: 'Show all apps' }).click()
    assert.equal((await names()).length, 5)
    await category.getByRole('button', { name: 'Side projects 2' }).click()
    assert.deepEqual(await names(), ['Margin Notes', 'Pingboard'])

    await open(p, '/apps/tidewatch')
    await p.getByRole('button', { name: 'Edit', exact: true }).first().click()
    const form = p.getByRole('dialog', { name: 'Edit app' })
    const kinds = form.getByRole('group', { name: 'What it is' })
    assert.equal(await kinds.getByRole('button', { name: 'Website' }).getAttribute('aria-pressed'), 'true')
    await kinds.getByRole('button', { name: 'Backend' }).click()
    await form.getByText('You chose this.').waitFor()
    await form.getByLabel('Categories', { exact: true }).fill('Weather')
    await form.getByRole('button', { name: 'Side projects' }).click()
    await form.getByRole('button', { name: 'Save' }).click()
    await form.waitFor({ state: 'detached' })
    await p.locator('header').getByText('Backend').waitFor()
    const tide = () => vault.sync().then(() => vault.data.apps.find((a) => a.slug === 'tidewatch')! as App)
    assert.deepEqual([(await tide()).types, (await tide()).labels], [['web', 'server'], ['Weather', 'Side projects']])

    // Back to what the code says, so nothing is saved and it follows the code again.
    await p.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await kinds.getByRole('button', { name: 'Backend' }).click()
    await form.getByText('Vibehangar takes this from the code.').waitFor()
    await form.getByRole('button', { name: 'Save' }).click()
    await form.waitFor({ state: 'detached' })
    assert.ok(!(await tide()).types?.length)
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})
