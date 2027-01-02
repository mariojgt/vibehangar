import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { demo, open, startUi, unlock } from './browser.ts'

/** Chrome's stand-in for the fingerprint reader of a laptop. */
async function reader(p: Page, hasPrf = true) {
  const c = await p.context().newCDPSession(p)
  await c.send('WebAuthn.enable')
  const { authenticatorId } = await c.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, hasPrf, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return { count: async () => (await c.send('WebAuthn.getCredentials', { authenticatorId })).credentials.length, finger: (ok: boolean) => c.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: ok }) }
}

test('unlock with a passkey instead of the password', async () => {
  const ui = await startUi()
  try {
    const url = (await demo(ui)).url.replace('127.0.0.1', 'localhost')
    const p = await ui.page()
    const device = await reader(p)
    await p.goto(url)
    await p.getByLabel('Master password').waitFor()
    assert.equal(await p.getByRole('button', { name: /passkey/ }).count(), 0, 'nothing to offer yet')
    await unlock(p, url)

    await open(p, '/settings')
    await p.getByRole('button', { name: 'Add a passkey' }).click()
    const form = p.getByRole('dialog', { name: 'Add a passkey' })
    assert.match(await form.getByLabel('Name').inputValue(), /^Chrome on /)
    await form.getByLabel('Name').fill('My laptop')
    await form.getByLabel('Master password').fill('not this one')
    await form.getByRole('button', { name: 'Add passkey' }).click()
    await form.getByText('The password is not right').waitFor()
    assert.equal(await device.count(), 0, 'a wrong password leaves nothing on the device')
    await form.getByLabel('Master password').fill(PASSWORD)
    await form.getByRole('button', { name: 'Add passkey' }).click()
    await form.waitFor({ state: 'detached' })
    await p.getByText('My laptop', { exact: true }).waitFor()
    assert.equal(await device.count(), 1)

    await p.reload()
    await p.getByRole('button', { name: 'Unlock with your passkey' }).click()
    await p.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    await p.getByText(/Last used/).first().waitFor()

    // On a browser that has not used it here yet, it is offered below the password.
    await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('passkey')).forEach((k) => localStorage.removeItem(k)))
    await p.reload()
    await p.getByRole('button', { name: 'Use a passkey' }).click()
    await p.getByRole('heading', { name: 'Settings', exact: true }).waitFor()

    // Not your finger.
    await p.reload()
    await device.finger(false)
    await p.getByRole('button', { name: 'Unlock with your passkey' }).click()
    await p.getByText('The passkey was not used').waitFor()
    await device.finger(true)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')

    await p.getByRole('button', { name: 'Remove', exact: true }).click()
    await p.getByRole('dialog', { name: 'Remove?' }).getByRole('button', { name: 'Remove' }).click()
    await p.getByText('My laptop can no longer open the vault').waitFor()
    await p.reload()
    await p.getByLabel('Master password').waitFor()
    assert.equal(await p.getByRole('button', { name: /passkey/ }).count(), 0)

    // A device that has passkeys but cannot make the secret.
    const q = await ui.page()
    await reader(q, false)
    await unlock(q, url)
    await open(q, '/settings')
    await q.getByRole('button', { name: 'Add a passkey' }).click()
    const again = q.getByRole('dialog', { name: 'Add a passkey' })
    await again.getByLabel('Master password').fill(PASSWORD)
    await again.getByRole('button', { name: 'Add passkey' }).click()
    await again.getByText('This device or browser cannot open an encrypted vault with a passkey').waitFor()
    assert.deepEqual(ui.problems.filter((x) => !/403/.test(x)), [])
  } finally {
    await ui.stop()
  }
})
