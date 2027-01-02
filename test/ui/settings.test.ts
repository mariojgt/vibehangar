import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { createToken, createVault, unlock as signIn, unlockWithRecovery } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { Vault } from '../../shared/vault.ts'
import { cli } from '../helpers.ts'
import { open, startUi } from './browser.ts'

/** Saving goes on after the page shows its answer. */
async function until(done: () => Promise<boolean>) {
  for (let i = 0; i < 40; i++) {
    if (await done()) return
    await new Promise((r) => setTimeout(r, 250))
  }
  assert.fail('It did not happen in time')
}

test('settings: a new recovery key needs the password, other devices can be locked, and wrong passwords are reported', async () => {
  const ui = await startUi()
  try {
    const { url } = await ui.server()
    await createVault(url, 'test-code', PASSWORD)
    const before = await signIn(url, PASSWORD)
    await createToken(before, 'Claude Code', { write: false, secrets: 'none' }, null)
    for (let i = 0; i < 3; i++) await assert.rejects(signIn(url, `wrong ${i}`))
    const p = await ui.page()
    await p.goto(url)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')
    await p.getByText('3 wrong passwords were tried').waitFor()

    // This vault is from before the current terms, so the owner is asked once.
    await p.getByRole('region', { name: 'New terms' }).getByRole('button', { name: 'I accept the terms' }).click()
    await p.getByText('Thank you').waitFor()
    assert.equal(await p.getByRole('region', { name: 'New terms' }).count(), 0)
    assert.equal((await signIn(url, PASSWORD)).terms, TERMS_VERSION)

    await open(p, '/settings')
    const make = p.getByRole('button', { name: 'Create new recovery key' })
    await p.getByLabel('Your password').fill('not the password')
    await make.click()
    await p.getByText('The password is not right.').waitFor()
    await p.getByLabel('Your password').fill(PASSWORD)
    await make.click()
    await unlockWithRecovery(url, (await p.locator('code').innerText()).replace(/\s/g, ''))

    // A thief could have left something behind.
    await p.getByText('1 token still opens this vault').waitFor()

    // The new key already locked whoever was signed in.
    await assert.rejects(before.sync(), /Locked/)
    const elsewhere = await signIn(url, PASSWORD)
    await p.getByRole('button', { name: 'Lock all other devices' }).click()
    await p.getByText('Locked everywhere else').waitFor()
    await assert.rejects(elsewhere.sync(), /Locked/)
    assert.deepEqual(ui.problems.filter((x) => !x.includes('403')), [])
  } finally {
    await ui.stop()
  }
})

test('the vault gets new encryption keys from the settings page, and the new recovery key cannot be missed', async () => {
  const ui = await startUi()
  try {
    const { url } = await ui.server()
    const { vault } = await createVault(url, 'test-code', PASSWORD)
    const id = await vault.create({ kind: 'secret', appId: 'a', environmentId: 'e', key: 'K', order: 1, changedAt: 1 }, 'still the same')
    const token = await createToken(vault, 'Agent', { write: true, secrets: 'use' }, null)
    const p = await ui.page()
    await p.goto(url)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')
    await open(p, '/settings')
    await p.getByRole('button', { name: 'Change the encryption keys' }).click()
    const box = p.getByRole('dialog')
    await box.getByText('Your AI token stops working').waitFor()
    await box.getByLabel('Master password').fill('not the password')
    await box.getByRole('button', { name: 'Change the keys' }).click()
    await p.getByText('The password is not right.').waitFor()
    await box.getByLabel('Master password').fill(PASSWORD)
    await box.getByRole('button', { name: 'Change the keys' }).click()
    await box.getByText('Save your new recovery key').waitFor()
    // Should the page lock now, the next sign-in says that nobody has the key.
    await until(async () => !!(await signIn(url, PASSWORD)).data.settings.recoveryUnsaved)

    // Neither Escape nor a click next to it hides the key that is shown once.
    for (let i = 0; i < 3; i++) await p.keyboard.press('Escape')
    await p.mouse.click(5, 5)
    const key = (await box.locator('code').innerText()).replace(/\s/g, '')
    assert.ok(await box.getByRole('button', { name: 'Done' }).isDisabled())
    await box.getByLabel('I saved it somewhere safe').check()
    await box.getByRole('button', { name: 'Done' }).click()
    await box.waitFor({ state: 'hidden' })
    await until(async () => !(await signIn(url, PASSWORD)).data.settings.recoveryUnsaved)

    assert.equal((await (await unlockWithRecovery(url, key)).readSecrets([id])).get(id), 'still the same')
    await assert.rejects(Vault.fromToken(url, token), /not valid/)
    await open(p, '/activity')
    await p.getByText('gave the vault new encryption keys').waitFor()
    assert.deepEqual(ui.problems.filter((x) => !x.includes('403')), [])
  } finally {
    await ui.stop()
  }
})

test('a recovery key that was shown and not confirmed is not forgotten, and leaving the page locks it', async () => {
  const ui = await startUi()
  try {
    const { url } = await ui.server()
    await createVault(url, 'test-code', PASSWORD)
    const p = await ui.page()
    const signInHere = async () => {
      await p.getByLabel('Master password').fill(PASSWORD)
      await p.keyboard.press('Enter')
      await p.getByRole('link', { name: 'Settings' }).first().waitFor()
    }
    await p.goto(url)
    await signInHere()
    await open(p, '/settings')
    await p.getByLabel('Your password').fill(PASSWORD)
    await p.getByRole('button', { name: 'Create new recovery key' }).click()
    await p.getByText('It is shown once').waitFor()
    await until(async () => !!(await signIn(url, PASSWORD)).data.settings.recoveryUnsaved)

    // The browser may keep the page for the Back button, with everything it has in memory.
    const owner = await signIn(url, PASSWORD)
    const sessions = async () => (await owner.api.json<unknown[]>('GET', '/sessions')).length
    const before = await sessions()
    await p.evaluate(() => void dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
    await p.getByLabel('Master password').waitFor()
    assert.equal(await p.locator('code').count(), 0)
    await until(async () => (await sessions()) === before - 1)
    await signInHere()
    await open(p, '/')
    await p.getByRole('region', { name: 'Recovery key' }).getByRole('button', { name: 'Open Settings' }).click()
    await p.getByText('Your last recovery key was shown').waitFor()
    await p.getByLabel('Your password').fill(PASSWORD)
    await p.getByRole('button', { name: 'Create new recovery key' }).click()
    const key = (await p.locator('code').innerText()).replace(/\s/g, '')
    await p.getByRole('button', { name: 'I saved it somewhere safe' }).click()
    await p.getByRole('button', { name: 'Create new recovery key' }).waitFor()
    assert.equal(await p.getByText('Your last recovery key was shown').count(), 0)
    assert.equal((await unlockWithRecovery(url, key)).data.settings.recoveryUnsaved, undefined)
    assert.deepEqual(ui.problems.filter((x) => !x.includes('403')), [])
  } finally {
    await ui.stop()
  }
})

test('an item that a program saved as nonsense is reported, and Repair brings the good version back', async () => {
  const ui = await startUi()
  try {
    const { url } = await ui.server()
    const { vault } = await createVault(url, 'test-code', PASSWORD)
    const id = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
    const ai = await Vault.fromToken(url, await createToken(vault, 'Planner', { write: true, secrets: 'none' }, null))
    await ai.api.json('POST', '/batch', { ops: [id, 'made'].map((x) => ({ op: 'put', id: x, baseRev: x === id ? 1 : 0, meta: `v1.${'A'.repeat(60)}` })) })
    const p = await ui.page()
    await p.goto(url)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')
    const bar = p.getByRole('region', { name: 'Damaged items' })
    await bar.getByText('2 items were saved in a way that cannot be opened').waitFor()
    assert.equal(await p.getByRole('link', { name: 'Shop' }).count(), 0)
    await bar.getByRole('button', { name: 'Repair' }).click()
    await p.getByText('1 brought back, 1 removed').waitFor()
    await bar.waitFor({ state: 'hidden' })
    await p.getByRole('link', { name: 'Shop' }).first().waitFor()
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})

test('the page cannot turn text into code or markup, and a broken link still opens it', async () => {
  const ui = await startUi()
  try {
    const { url } = await ui.server()
    await createVault(url, 'test-code', PASSWORD)
    const p = await ui.page()
    await p.goto(`${url}/#/%E0%A4%A`)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')
    await p.getByRole('heading', { name: 'Welcome' }).waitFor()
    assert.deepEqual(ui.problems, [])
    const tries = await p.evaluate(async () => {
      // The browser lets the test itself use eval, but not what runs later.
      await new Promise((r) => setTimeout(r, 10))
      const out: Record<string, boolean> = {}
      const blocked = (name: string, run: () => void) => {
        try {
          run()
          out[name] = false
        } catch {
          out[name] = true
        }
      }
      blocked('markup', () => (document.createElement('div').innerHTML = '<img src=x>'))
      blocked('eval', () => void (0, eval)('1'))
      blocked('script address', () => (document.createElement('script').src = 'https://example.com/x.js'))
      blocked('an own exception', () => void (globalThis as unknown as { trustedTypes: { createPolicy(n: string, r: object): void } }).trustedTypes.createPolicy('mine', { createHTML: (x: string) => x }))
      out['sending elsewhere'] = await fetch('https://example.com/').then(() => false, () => true)
      return out
    })
    assert.deepEqual(tries, { markup: true, eval: true, 'script address': true, 'an own exception': true, 'sending elsewhere': true })

    // An easy new password is refused before anything is sent.
    await open(p, '/settings')
    await p.getByLabel('Current password').fill(PASSWORD)
    await p.getByLabel('New password').fill('pass' + 'word1234')
    await p.getByRole('button', { name: 'Change password' }).click()
    await p.getByText('That is easy to guess').waitFor()
  } finally {
    await ui.stop()
  }
})

test('daily backups are set up from the settings page, and stopped there', async () => {
  const ui = await startUi()
  const home = mkdtempSync(join(tmpdir(), 'daily-'))
  try {
    const { url } = await ui.server()
    await createVault(url, 'test-code', PASSWORD)
    const p = await ui.page()
    const unlock = async () => {
      await p.goto(url)
      await p.getByLabel('Master password').fill(PASSWORD)
      await p.keyboard.press('Enter')
      await p.getByRole('button', { name: 'Lock', exact: true }).waitFor()
    }
    await unlock()
    await open(p, '/settings')
    await p.getByText('No backup yet').waitFor()
    await p.getByRole('button', { name: 'Show the steps' }).click()
    const steps = p.getByRole('dialog', { name: /^Move to / })
    assert.equal(await steps.getByRole('listitem').count(), 7)
    await steps.getByRole('button', { name: 'Done' }).click()
    await p.getByRole('button', { name: 'Set up daily backups' }).click()
    const dialog = p.getByRole('dialog', { name: 'Back up every day' })
    await dialog.getByText('backup login').waitFor()
    const token = (await dialog.locator('code').last().innerText()).trim()
    const use = { VIBEHANGAR_HOME: join(home, 'own') }
    const made = await cli(['backup', 'login', url, join(home, 'saved')], use, token)
    assert.match(made.out, /The first backup is in /, made.err)
    await dialog.getByRole('button', { name: 'Done' }).click()

    // The page is opened again, because it looks only now and then.
    await p.reload()
    await unlock()
    await open(p, '/settings')
    await p.getByText('Last backup just now').waitFor()
    await p.getByText('Last one just now').waitFor()
    await open(p, '/connect')
    await p.getByText('No tokens yet.').waitFor()
    await open(p, '/settings')
    await p.getByRole('button', { name: 'Remove', exact: true }).click()
    await p.getByRole('button', { name: 'Remove', exact: true }).last().click()
    await p.getByText('Token removed').waitFor()
    assert.match((await cli(['backup'], use)).err, /not valid/)
    assert.deepEqual(ui.problems, [])
  } finally {
    rmSync(home, { recursive: true })
    await ui.stop()
  }
})

test('a server that comes back with an old copy is reported, also after signing in again, until the owner says it is expected', async () => {
  const ui = await startUi()
  try {
    const { url, db } = await ui.server()
    const { vault } = await createVault(url, 'test-code', PASSWORD, TERMS_VERSION)
    const app = (status: 'live' | 'paused') => ({ kind: 'app', name: 'Shop', slug: 'shop', status }) as const
    const id = await vault.create(app('live'))
    const [old] = await db.all<{ meta: string }>('SELECT meta FROM records WHERE id = ?', id)
    await vault.commit([{ id, put: app('paused') }])
    const p = await ui.page()
    const unlockPage = async () => {
      await p.goto(url)
      await p.getByLabel('Master password').fill(PASSWORD)
      await p.keyboard.press('Enter')
      await p.getByRole('button', { name: 'Lock', exact: true }).waitFor()
    }
    await unlockPage()
    await p.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('seen:')))
    const bar = p.getByRole('alert').filter({ hasText: 'than this browser saw before' })
    assert.equal(await bar.count(), 0)

    await db.run('UPDATE records SET meta = ?, rev = rev + 1, seq = seq + 1 WHERE id = ?', old!.meta, id)
    await bar.getByText('copy of Shop').waitFor()
    await unlockPage()
    await bar.waitFor()
    await bar.getByRole('button', { name: 'This is expected' }).click()
    await bar.waitFor({ state: 'hidden' })
    await unlockPage()
    await p.getByText('Shop').first().waitFor()
    assert.equal(await bar.count(), 0)
  } finally {
    await ui.stop()
  }
})
