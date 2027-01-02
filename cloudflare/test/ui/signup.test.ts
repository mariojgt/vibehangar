import assert from 'node:assert/strict'
import { test } from 'node:test'
import { open, startUi } from '../../../test/ui/browser.ts'
import { fakeResend } from '../resend.ts'
import { startShared } from '../server.ts'

test('someone signs up with an email, comes back, and signs in on a second device', async () => {
  const [ui, mail] = await Promise.all([startUi(), fakeResend()])
  const s = await startShared({ signups: 'open', mail: mail.url })
  try {
    const p = await ui.page()
    await p.goto(`${s.url}/login#/new`)
    await p.getByRole('heading', { name: 'Create your account' }).waitFor()
    await p.getByLabel('Email').fill('ana@example.com')
    await p.getByRole('button', { name: 'Email me a code' }).click()
    await p.getByText('We sent a 6-digit code to ana@example.com').waitFor()
    await p.getByLabel('Code').fill(await mail.code('ana@example.com'))
    await p.getByRole('button', { name: 'Continue' }).click()

    await p.getByRole('heading', { name: 'Choose your master password' }).waitFor()
    await p.getByText('not even us').waitFor()
    await p.getByLabel('Master password').fill('ana has a long password')
    await p.getByLabel('Repeat password').fill('ana has a long password')
    // What happens to the address can be read before anything is made.
    const [privacy] = await Promise.all([p.context().waitForEvent('page'), p.getByRole('link', { name: 'privacy policy' }).click()])
    await privacy.getByRole('heading', { name: 'Privacy policy' }).waitFor()
    await privacy.getByText('There are no cookies, no analytics, no ads and no trackers').waitFor()
    await privacy.close()
    await p.getByLabel('I accept the terms').check()
    await p.getByRole('button', { name: 'Create account' }).click()
    await p.getByLabel('I saved it somewhere safe').check()
    await p.getByRole('button', { name: 'Open Vibehangar' }).click()
    await p.getByRole('heading', { name: 'Welcome' }).waitFor()

    // This browser knows who it is, so the password is enough.
    await p.goto(`${s.url}/login`)
    await p.getByText('ana@example.com').waitFor()
    await p.getByRole('button', { name: 'Open my vault' }).click()
    await p.getByRole('heading', { name: 'Unlock your vault' }).waitFor()
    await p.getByLabel('Master password').fill('ana has a long password')
    await p.keyboard.press('Enter')
    await p.getByRole('heading', { name: 'Welcome' }).waitFor()
    await open(p, '/connect')
    await p.getByText('For a computer without a browser').click()
    await p.getByText(/login http:\/\/localhost:\d+\/v\/u-/).waitFor()

    // A second device, which first asks for a code.
    await s.sql('UPDATE mails SET at = at - 31000')
    const q = await ui.page()
    await q.goto(`${s.url}/login`)
    await q.getByRole('heading', { name: 'Sign in' }).waitFor()
    // Somebody who signed up with a username, before this server asked for an email address, types that.
    await q.getByLabel('Email or username').fill('ben')
    await q.getByRole('button', { name: 'Continue' }).click()
    await q.getByLabel('Master password').fill('ben has a long password')
    await q.getByRole('button', { name: 'Sign in' }).click()
    await q.getByText('This does not match.').waitFor()
    await q.getByRole('button', { name: 'Use an email address' }).click()
    await q.getByLabel('Email').fill('Ana@example.com')
    await q.getByRole('button', { name: 'Email me a code' }).click()
    await q.getByText('If ana@example.com has an account here').waitFor()
    await q.getByLabel('Code').fill(await mail.code('ana@example.com', 1))
    await q.getByRole('button', { name: 'Continue' }).click()
    await q.getByLabel('Master password').fill('ana has a long password')
    await q.keyboard.press('Enter')
    await q.getByRole('heading', { name: 'Welcome' }).waitFor()

    // Leaving the account on this device.
    await q.reload()
    await q.getByRole('button', { name: 'Use another account' }).click()
    await q.getByRole('heading', { name: 'Sign in' }).waitFor()
    assert.deepEqual(ui.problems.filter((x) => !x.includes('401')), [])
  } finally {
    await ui.stop()
    await Promise.all([s.stop(), mail.stop()])
  }
})
