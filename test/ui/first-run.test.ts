import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { open, startUi, unlock } from './browser.ts'

test('first run, forgotten password, and moving to another server with a backup', async () => {
  const ui = await startUi()
  try {
    const [a, b] = await Promise.all([ui.server(), ui.server()])
    const p = await ui.page({ acceptDownloads: true })
    const dialog = p.getByRole('dialog')

    await p.goto(`${a.url}/#/setup/test-code`)
    const create = p.getByRole('button', { name: 'Create vault' })
    await p.getByLabel('Master password').fill('short')
    await p.getByLabel('Repeat password').fill('short')
    // Without accepting the terms nothing happens. Reading them does not empty the form.
    await create.click()
    assert.equal(await p.getByLabel('I accept the terms').evaluate((x: HTMLInputElement) => x.validity.valueMissing), true)
    const [terms] = await Promise.all([p.context().waitForEvent('page'), p.getByRole('link', { name: 'Read the terms' }).click()])
    await terms.getByRole('heading', { name: 'Terms of service' }).waitFor()
    await terms.getByText('we are not liable for any loss').waitFor()
    await terms.close()
    await p.getByLabel('I accept the terms').check()
    await create.click()
    await p.getByText(/Use at least 12/).waitFor()
    await p.getByLabel('Master password').fill('first password here')
    await create.click()
    await p.getByText(/not the same/).waitFor()
    await p.getByLabel('Repeat password').fill('first password here')
    await p.getByLabel('Main currency').selectOption('EUR')
    // On a slow connection the currency is still on its way when somebody goes on.
    await p.route('**/api/batch', async (r) => (await new Promise((done) => setTimeout(done, 700)), r.continue()), { times: 1 })
    await create.click()

    await p.getByRole('heading', { name: 'Save your recovery key' }).waitFor()
    const key = (await p.locator('code').innerText()).replace(/\s/g, '')
    assert.match(key, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/)
    assert.ok(await p.getByRole('button', { name: 'Open Vibehangar' }).isDisabled())
    await p.getByLabel('I saved it somewhere safe').check()
    await p.getByRole('button', { name: 'Open Vibehangar' }).click()

    await p.getByRole('heading', { name: 'Welcome' }).waitFor()
    await p.getByRole('button', { name: 'Add app' }).click()
    await dialog.getByLabel('Name', { exact: true }).fill('Survivor')
    await dialog.getByRole('button', { name: 'Add app' }).click()
    await p.getByRole('heading', { name: /Survivor/ }).waitFor()
    await p.getByRole('link', { name: 'Variables' }).click()
    await p.getByRole('button', { name: 'Add production' }).click()
    await p.getByRole('button', { name: 'Add environment' }).click()
    await p.getByRole('button', { name: 'Add variable' }).click()
    await dialog.getByLabel('Name', { exact: true }).fill('API_KEY')
    await dialog.getByLabel('Value', { exact: true }).fill('kept-value')
    await dialog.getByRole('button', { name: 'Add variable' }).click()
    await p.getByText('API_KEY', { exact: true }).waitFor()
    await p.getByRole('link', { name: 'Files' }).click()
    await p.getByLabel('Choose files').setInputFiles({ name: 'upload.jks', mimeType: 'application/octet-stream', buffer: Buffer.from('keystore bytes') })
    await p.getByText('upload.jks', { exact: true }).waitFor()

    await p.getByRole('link', { name: 'Settings' }).click()
    const [backup] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Download backup' }).click()])
    const file = await backup.path()
    for (const word of ['Survivor', 'API_KEY', 'kept-value', 'upload.jks']) assert.ok(!readFileSync(file, 'utf8').includes(word), `${word} is readable in the backup`)

    // The recovery key opens the vault, in any case, and sets a new password.
    await p.goto(a.url)
    await p.reload()
    await p.getByRole('button', { name: 'I forgot my password' }).click()
    await p.getByLabel('Recovery key').fill(key.toLowerCase())
    await p.getByRole('button', { name: 'Continue' }).click()
    await p.getByLabel('New master password').fill('second password here')
    await p.getByRole('button', { name: 'Save and open' }).click()
    await p.evaluate(() => void (location.hash = '/apps/survivor/variables'))
    await p.getByRole('button', { name: 'Show API_KEY' }).click()
    await p.getByText('kept-value').waitFor()

    // The backup was made before that, so it opens with the first password.
    await p.goto(`${b.url}/#/setup/test-code`)
    const choose = () => p.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: readFileSync(file) })
    await choose()
    await p.getByText('Accept the terms first.').waitFor()
    // A browser does not report the same file a second time, unless the field is empty again.
    assert.equal(await p.locator('input[type=file]').inputValue(), '')
    await p.getByLabel('I accept the terms').check()
    await choose()
    await p.getByRole('heading', { name: /^(Unlock|Sign in as) / }).waitFor()
    await p.getByLabel('Master password').fill('first password here')
    await p.keyboard.press('Enter')
    await p.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor()
    await p.evaluate(() => void (location.hash = '/apps/survivor/files'))
    const [restored] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Download upload.jks' }).click()])
    assert.equal(readFileSync(await restored.path(), 'utf8'), 'keystore bytes')
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})

test('an empty vault shows the way that works on this device first', async () => {
  const ui = await startUi()
  try {
    const s = await ui.server()
    await createVault(s.url, 'test-code', 'correct horse battery', TERMS_VERSION)
    for (const [phone, first] of [[false, 'Scan a folder'], [true, 'Connect an account']] as const) {
      const p = await ui.page(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {})
      await p.goto(s.url)
      await p.getByLabel('Master password').fill('correct horse battery')
      await p.keyboard.press('Enter')
      await p.getByRole('heading', { name: 'Welcome' }).waitFor()
      for (const path of ['/', '/apps', '/keys', '/needs', '/map']) {
        await open(p, path)
        assert.equal(await p.getByRole('main').getByRole('button').first().innerText(), first, path)
      }
      await p.getByRole('button', { name: 'Connect an account' }).click()
      await p.getByRole('heading', { name: 'Connect your first account' }).waitFor()
      await p.context().close()
    }
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})

test('with one empty app nothing is said to be all right yet, and every page has a next step', async () => {
  const ui = await startUi()
  try {
    const s = await ui.server()
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery', TERMS_VERSION)
    await vault.create({ kind: 'app', name: 'First app', slug: 'first-app', status: 'building' })
    const p = await ui.page()
    await unlock(p, s.url, 'correct horse battery')
    await p.getByRole('heading', { name: 'Nothing to check yet' }).waitFor()
    for (const path of ['/costs', '/services', '/domains', '/tools', '/apps/first-app']) {
      await open(p, path)
      assert.ok((await p.getByRole('main').locator('button, a').count()) > 0, path)
    }
    await p.getByRole('heading', { name: 'Where everything is' }).waitFor()
    // Filters are in the way of one app, but not when it is the archived one.
    await open(p, '/apps')
    assert.equal(await p.getByRole('group', { name: 'Status' }).isVisible(), false)
    await vault.patch(vault.data.apps[0]!.id, { status: 'archived' })
    await p.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'Archived 1' }).click()
    await p.getByRole('link', { name: /First app/ }).last().waitFor()
    await open(p, '/apps/first-app')
    await p.getByRole('button', { name: 'Add environment' }).click()
    await p.getByRole('dialog').waitFor()
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})
