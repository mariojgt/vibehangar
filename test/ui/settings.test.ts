import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { createVault, unlock as signIn, unlockWithRecovery } from '../../shared/auth.ts'
import { open, startUi } from './browser.ts'

test('settings: a new recovery key needs the password, other devices can be locked, and wrong passwords are reported', async () => {
  const ui = await startUi()
  try {
    const { url } = await ui.server()
    await createVault(url, 'test-code', PASSWORD)
    const elsewhere = await signIn(url, PASSWORD)
    for (let i = 0; i < 3; i++) await assert.rejects(signIn(url, `wrong ${i}`))
    const p = await ui.page()
    await p.goto(url)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')
    await p.getByText('3 wrong passwords were tried').waitFor()

    await open(p, '/settings')
    const make = p.getByRole('button', { name: 'Create new recovery key' })
    await p.getByLabel('Your password').fill('not the password')
    await make.click()
    await p.getByText('The password is not right.').waitFor()
    await p.getByLabel('Your password').fill(PASSWORD)
    await make.click()
    await unlockWithRecovery(url, (await p.locator('code').innerText()).replace(/\s/g, ''))

    await elsewhere.sync()
    await p.getByRole('button', { name: 'Lock all other devices' }).click()
    await p.getByText('Locked everywhere else').waitFor()
    await assert.rejects(elsewhere.sync(), /Locked/)
    assert.deepEqual(ui.problems.filter((x) => !x.includes('403')), [])
  } finally {
    await ui.stop()
  }
})
