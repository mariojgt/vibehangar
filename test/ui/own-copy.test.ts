import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createFront } from '../../server/front.ts'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { open, startUi, type Ui } from './browser.ts'

let ui: Ui
before(async () => void (ui = await startUi()))
after(() => ui.stop())

test('the web app from a copy of the code opens a vault on another server, and shows the address of that one', async (t) => {
  const s = await ui.server()
  await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  const dist = join(import.meta.dirname, '../../dist')
  const front = createFront({ vault: s.url, webDir: join(dist, 'web'), cliFile: join(dist, 'cli.mjs') })
  const server = createServer(front.handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => (server.closeAllConnections(), server.close()))
  const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const p = await ui.page()
  const from = new Set<string>()
  p.on('request', (r) => from.add(new URL(r.url()).origin))
  await p.goto(here)
  await p.getByText(`Your vault stays at ${s.url.replace('http://', '')}`).waitFor()
  await p.getByLabel('Master password').fill(PASSWORD)
  await p.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
  await p.getByRole('heading', { name: 'Welcome' }).waitFor()
  await open(p, '/security')
  await p.getByText('Comes from your own copy of the code').waitFor()
  await open(p, '/connect')
  // The browser is asked here, and what it hands over has the address of the vault.
  await p.getByText(`login ${here}`).first().waitFor()
  await p.getByText(`curl -fsSL ${here}/cli.mjs`).first().waitFor()
  assert.match(await (await fetch(`${here}/cli.mjs`)).text(), /^#!/)
  assert.deepEqual([...from], [here], 'the browser talks to this computer only')
  // Another server can be behind the same address tomorrow.
  await p.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('seen:')))
  assert.deepEqual((await p.evaluate(() => Object.keys(localStorage))).filter((k) => /^(seen|known|passkey|account)/.test(k)), [`seen:${s.url}`])
  assert.deepEqual(ui.problems, [])
})
