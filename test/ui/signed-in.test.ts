import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { PASSWORD } from '../../scripts/demo-data.ts'
import type { SignedIn } from '../../shared/api.ts'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { open, startUi, type Ui } from './browser.ts'

let ui: Ui
before(async () => void (ui = await startUi()))
after(() => ui.stop())

const signIn = async (p: Page, url: string) => {
  await p.goto(url)
  await p.getByLabel('Master password').fill(PASSWORD)
  await p.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
  await p.getByRole('heading', { name: 'Welcome' }).waitFor()
}

test('the Security page shows who is signed in, and can sign another browser out', async () => {
  const s = await ui.server()
  const { vault } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  const list = async () => vault.api.json<SignedIn[]>('GET', '/sessions')
  const [here, other] = [await ui.page(), await ui.page()]
  await signIn(here, s.url)
  await signIn(other, s.url)
  assert.match((await list()).find((x) => !x.here)!.device!, /^Chrome on (Mac|Windows|Linux)$/)
  await open(here, '/security')
  await here.getByText('This one').waitFor()
  // Somebody is filling in a form there.
  await open(other, '/apps')
  await other.getByRole('button', { name: 'Add app' }).first().click()
  await other.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Half typed')
  assert.equal(await here.getByRole('button', { name: 'Sign out' }).count(), 2)
  // The newest first: this page, the other one, and the test itself.
  await here.getByRole('listitem').filter({ hasText: /Chrome on/ }).getByRole('button', { name: 'Sign out' }).click()
  await here.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click()
  await here.getByText('Signed out').waitFor()
  await other.getByText('This page was signed out. Its sign-in ended, or was ended on another device. What you were typing was not saved.').waitFor()
  await other.getByLabel('Master password').waitFor()
  await open(here, '/activity')
  await here.getByText(/signed in, Chrome on/).first().waitFor()
  await here.getByText('signed out another browser').waitFor()

  // A page that is loaded again or closed does not stay signed in.
  assert.equal((await list()).length, 2)
  await here.reload()
  await here.getByLabel('Master password').waitFor()
  for (let i = 0; i < 40 && (await list()).length > 1; i++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual((await list()).map((x) => x.here), [true])
  assert.deepEqual(ui.problems.filter((x) => !x.includes('401')), [])
})
