import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { open, startUi } from './browser.ts'

const PASSWORD = 'a long password for the browsers'

test('the password only works in browsers that were used before', async () => {
  const ui = await startUi()
  const s = await ui.server()
  try {
    const { recoveryKey } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
    const p = await ui.page()
    const fill = async (at: typeof p, password: string, key?: string) => {
      await at.getByLabel('Master password').fill(password)
      if (key) await at.getByLabel('Recovery key', { exact: true }).fill(key)
      await at.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
    }
    const inside = (at: typeof p) => at.getByRole('heading', { name: 'Welcome' }).waitFor().catch(async () => Promise.reject(new Error(`not inside: ${(await at.locator('main').innerText()).slice(0, 400)}`)))
    const visit = async (at: typeof p) => {
      // Going to the same address with another # would not load the page again.
      await at.goto('about:blank')
      await at.goto(s.url)
      await at.getByLabel('Master password').waitFor()
    }
    await visit(p)
    await fill(p, PASSWORD)
    await inside(p)
    await open(p, '/settings')
    await p.getByRole('button', { name: 'Only in browsers I used' }).click()
    const dialog = p.getByRole('dialog', { name: 'Only in browsers I used' })
    await dialog.getByLabel('Master password').fill(PASSWORD)
    await dialog.getByLabel('Recovery key').fill('AAAA-BBBB')
    await dialog.getByRole('button', { name: 'Turn on' }).click()
    await dialog.getByText('That is not a valid recovery key.').waitFor()
    await dialog.getByLabel('Recovery key').fill(recoveryKey)
    await dialog.getByRole('button', { name: 'Turn on' }).click()
    await p.getByText('Only in browsers that you used before.').waitFor()

    // This one is known, also after it was closed.
    await visit(p)
    await fill(p, PASSWORD)
    await inside(p)

    // Another one needs the recovery key as well, once.
    const other = await ui.page()
    await visit(other)
    await other.getByRole('heading', { name: 'This browser is new here' }).waitFor()
    await fill(other, 'not the password', recoveryKey)
    await other.getByText('Wrong password.').waitFor()
    await fill(other, PASSWORD, recoveryKey)
    await inside(other)
    await visit(other)
    assert.equal(await other.getByLabel('Recovery key', { exact: true }).count(), 0)
    await fill(other, PASSWORD)
    await inside(other)
    await open(other, '/security')
    await other.getByText('Nobody can try passwords on it.').waitFor()

    // A lost computer: the first browser makes a new key.
    await open(p, '/settings')
    await p.getByRole('button', { name: 'Forget all other browsers' }).click()
    await p.getByRole('dialog').getByLabel('Master password').fill(PASSWORD)
    await p.getByRole('dialog').getByRole('button', { name: 'Forget them' }).click()
    await p.getByText('All other browsers are new again').waitFor()
    await visit(other)
    await fill(other, PASSWORD)
    await other.getByText('Wrong password.').waitFor()
    await other.getByRole('button', { name: 'My password is right, but this browser is not known any more' }).click()
    await fill(other, PASSWORD, recoveryKey)
    await inside(other)

    // Turned off in one browser, the other one that still has a key needs nothing but the password.
    await open(other, '/settings')
    await other.getByRole('button', { name: 'Turn off', exact: true }).click()
    await other.getByRole('dialog').getByLabel('Master password').fill(PASSWORD)
    await other.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click()
    await other.getByText('Your password works in every browser again').waitFor()
    await visit(p)
    await fill(p, PASSWORD)
    await inside(p)
    await open(p, '/activity')
    for (const text of ['let the password work only in known browsers', 'made all other browsers new again', 'let the password work in every browser']) await p.getByText(text).waitFor()
    assert.deepEqual(ui.problems.filter((x) => !/40[13]/.test(x)), [])
  } finally {
    await ui.stop()
  }
})
