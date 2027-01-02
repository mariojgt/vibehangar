import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { codeAt } from '../../server/second.ts'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { createVault, unlock as sameAs } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { open, startUi, type Ui } from './browser.ts'

let ui: Ui
before(async () => void (ui = await startUi()))
after(() => ui.stop())

const now = (secret: string) => codeAt(secret, Math.floor(Date.now() / 30000))
const signIn = async (p: Page, url: string, code?: string) => {
  await p.goto(url)
  await p.getByLabel('Master password').fill(PASSWORD)
  if (code) await p.getByLabel('Code from your authenticator app').fill(code)
  await p.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
}

test('a code from the phone: turned on in the settings, asked for in a new browser only, and turned off again', async () => {
  const s = await ui.server()
  const { recoveryKey } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  const p = await ui.page()
  await signIn(p, s.url)
  await p.getByRole('heading', { name: 'Welcome' }).waitFor()
  await open(p, '/security')
  await p.getByText('Would open this vault. Ask for a code from your phone too.').click()
  await p.getByRole('button', { name: 'Turn on', exact: true }).click()
  const dialog = p.getByRole('dialog', { name: 'Code from your phone' })
  const secret = (await dialog.locator('p.font-mono').textContent())!.replace(/ /g, '')
  // The app on the phone shows the name of the vault, or the address when there is only one vault.
  const name = new URL(s.url).pathname.split('/').pop() || '127.0.0.1'
  assert.equal(await dialog.getByRole('link', { name: 'Open it on this device' }).getAttribute('href'), `otpauth://totp/Vibehangar%3A${name}?secret=${secret}&issuer=Vibehangar`)
  await dialog.getByRole('img', { name: 'QR code for your authenticator app' }).waitFor()
  await dialog.getByLabel('The code it shows now').fill('000000')
  await dialog.getByLabel('Master password').fill(PASSWORD)
  await dialog.getByRole('button', { name: 'Turn on' }).click()
  await dialog.getByText('That code is not right.').waitFor()
  await dialog.getByLabel('The code it shows now').fill(now(secret))
  await dialog.getByRole('button', { name: 'Turn on' }).click()
  await p.getByText('1 browser has given one in the last 30 days.').waitFor()
  // This browser is known now.
  await p.reload()
  await p.getByLabel('Master password').waitFor()
  assert.equal(await p.getByLabel('Code from your authenticator app').count(), 0)
  await signIn(p, s.url)
  await p.getByRole('heading', { name: 'Welcome' }).waitFor()

  // A code works once. This test does not wait half a minute for the next one.
  const again = () => s.db.run('UPDATE second SET last = 0')
  await again()
  const other = await ui.page()
  await signIn(other, s.url, '123 456')
  await other.getByText('The password or the code is not right.').waitFor()
  await other.getByLabel('Code from your authenticator app').fill(now(secret))
  await other.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
  await other.getByRole('heading', { name: 'Welcome' }).waitFor()
  await open(other, '/security')
  await other.getByText('Not enough to get in.').waitFor()
  await open(other, '/activity')
  await other.getByText('had the right password, but not the code').waitFor()

  // Taken back from every other browser, which then asks for it.
  await open(p, '/settings')
  await p.getByRole('button', { name: 'Lock all other devices' }).click()
  await p.getByText('Locked everywhere else').waitFor()
  await signIn(other, s.url)
  await other.getByText('Enter the code from your authenticator app too.').waitFor()
  await again()
  await other.getByLabel('Code from your authenticator app').fill(now(secret))
  await other.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
  await other.getByRole('heading', { name: 'Welcome' }).waitFor()

  // The phone is gone.
  const third = await ui.page()
  await third.goto(s.url)
  await third.getByRole('button', { name: 'I lost my phone, or forgot my password' }).click()
  await third.getByLabel('Recovery key').fill(recoveryKey)
  await third.getByRole('button', { name: 'Continue' }).click()
  await third.getByLabel('New master password').fill('another long password here')
  await third.getByRole('button', { name: 'Save and open' }).click()
  await third.getByRole('heading', { name: 'Welcome' }).waitFor()
  assert.ok(await sameAs(s.url, 'another long password here'))
  assert.deepEqual(ui.problems.filter((x) => !x.includes('428') && !x.includes('400')), [])
})

test('the code is turned off with the password', async () => {
  const s = await ui.server()
  await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  const p = await ui.page({ viewport: { width: 390, height: 800 } })
  await signIn(p, s.url)
  await p.getByRole('heading', { name: 'Welcome' }).waitFor()
  await open(p, '/settings')
  await p.getByRole('button', { name: 'Turn on', exact: true }).click()
  const on = p.getByRole('dialog')
  const secret = (await on.locator('p.font-mono').textContent())!.replace(/ /g, '')
  await on.getByLabel('The code it shows now').fill(now(secret))
  await on.getByLabel('Master password').fill(PASSWORD)
  await on.getByRole('button', { name: 'Turn on' }).click()
  await p.getByRole('button', { name: 'Turn off', exact: true }).click()
  await p.getByRole('dialog').getByLabel('Master password').fill(PASSWORD)
  await p.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click()
  await p.getByText('Asks for a code from an authenticator app').waitFor()
  assert.ok(await sameAs(s.url, PASSWORD))
})
