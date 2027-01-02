import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { TokenInfo } from '../../shared/api.ts'
import { ask, readAsking, seal } from '../../shared/handoff.ts'
import { cli, startShared } from '../helpers.ts'
import { demo, startUi } from './browser.ts'
import { PASSWORD } from '../../scripts/demo-data.ts'

const OWN = 'seven quiet rivers under glass'
const PROGRAM = join(import.meta.dirname, '../../dist/cli.mjs')

/** `login` as somebody runs it, except that the test opens the browser. */
async function login(t: TestContext, ...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), 'vibehangar-login-'))
  const env = { PATH: process.env.PATH!, VIBEHANGAR_HOME: home, BROWSER: 'none' }
  const child = spawn(process.execPath, [PROGRAM, 'login', ...args, '--browser'], { env })
  t.after(() => (child.kill(), rmSync(home, { recursive: true, force: true })))
  let said = ''
  child.stdout.on('data', (x) => (said += String(x)))
  child.stderr.on('data', (x) => (said += String(x)))
  const ended = new Promise<number | null>((done) => child.on('close', done))
  for (let i = 0; i < 200 && !/Waiting for you/.test(said) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50))
  return { env, ended, said: () => said, link: /go to (\S+)/.exec(said)?.[1] ?? '', code: /code: +(\S+)/.exec(said)?.[1] ?? '', config: () => join(home, 'config.json') }
}
const post = (link: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${link}done`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers } }).then((r) => r.status)

test('login opens the browser, and the program gets a token that the server never sees', async (t) => {
  const ui = await startUi()
  t.after(() => ui.stop())
  const { url, vault } = await demo(ui)
  const run = await login(t, url)
  const p = await ui.page()
  const sent: string[] = []
  p.on('request', (r) => r.url().startsWith(url) && sent.push(`${r.url()} ${r.postData() ?? ''}`))
  await p.goto(run.link)
  await p.getByText('is waiting to be connected').waitFor()
  assert.equal(new URL(p.url()).hash, '#/', 'the question does not stay in the address')
  assert.ok(p.url().startsWith(url))

  // The link leads somewhere once. And nobody gets an answer in who does not have the key.
  assert.equal((await fetch(run.link, { redirect: 'manual' })).status, 410)
  assert.equal(await post(run.link, 'box=x~v1.x'), 400)
  assert.equal(await post(run.link, 'no=guess'), 400)
  const stranger = await ask(Number(new URL(run.link).port), 'x')
  assert.equal(await post(run.link, new URLSearchParams({ box: await seal(stranger.asking, { address: url, token: 'x' }) }).toString()), 400)
  const byName = await new Promise<number | undefined>((done) => request(run.link, { headers: { Host: 'evil.example' } }, (r) => (r.resume(), done(r.statusCode))).end())
  assert.equal(byName, 403)

  await p.getByLabel('Master password').fill(PASSWORD)
  await p.keyboard.press('Enter')
  await p.getByRole('heading', { name: 'Connect this computer?' }).waitFor()
  await p.getByText(run.code, { exact: true }).waitFor()
  assert.deepEqual(await vault.api.json<TokenInfo[]>('GET', '/tokens'), [], 'nothing is made before the owner agrees')
  await p.evaluate(readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'))
  const { violations } = await p.evaluate(() => (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; nodes: { failureSummary: string }[] }[] }> } }).axe.run())
  assert.deepEqual(violations.map((v) => [v.id, v.nodes[0]!.failureSummary]), [])
  await p.getByText('No access', { exact: true }).click()
  await p.getByRole('button', { name: 'Connect', exact: true }).click()
  await p.getByRole('heading', { name: 'This computer is connected' }).waitFor()
  assert.equal(await run.ended, 0, run.said())
  assert.match(run.said(), /Connected to \S+\. 5 apps, can edit, secrets: none\./)

  const { token, url: saved } = JSON.parse(readFileSync(run.config(), 'utf8')) as { token: string; url: string }
  assert.equal(saved, url)
  assert.ok(!run.said().includes(token) && !p.url().includes(token))
  // The secret is the last 43 characters, and may have a _ in it.
  const secret = token.slice(-43)
  assert.ok(sent.length > 3, `${sent.length} requests`)
  for (let i = 0; i + 8 <= secret.length; i++) assert.ok(!sent.some((x) => x.includes(secret.slice(i, i + 8))), 'the server never gets any part of the token')
  assert.match((await cli(['status'], run.env, '', PROGRAM)).out, /5 apps/)
  assert.equal(await p.getByRole('link', { name: 'Open my vault' }).getAttribute('href'), `${url}/`)
  assert.deepEqual(ui.problems, [])
})

test('on a server with many vaults, somebody without an account makes one on the way', async (t) => {
  const ui = await startUi()
  t.after(() => ui.stop())
  const s = await startShared()
  t.after(() => s.stop())
  const p = await ui.page()
  const first = await login(t, s.url)
  await p.goto(first.link)
  await p.getByText('is waiting to be connected').waitFor()
  await p.getByRole('button', { name: 'Create an account' }).click()
  await p.getByLabel('Username').fill('ana')
  const invite = p.getByLabel('Invitation')
  if (await invite.count()) await invite.fill(await s.invite())
  await p.getByRole('button', { name: 'Continue' }).click()
  await p.getByLabel('Master password').fill(OWN)
  await p.getByLabel('Repeat password').fill(OWN)
  await p.getByRole('checkbox').check()
  await p.getByRole('button', { name: 'Create account' }).click()
  await p.getByLabel('I saved it somewhere safe').check()
  await p.getByRole('button', { name: 'Open Vibehangar' }).click()
  await p.getByRole('heading', { name: 'Connect this computer?' }).waitFor()
  await p.getByRole('button', { name: 'Cancel' }).click()
  await p.getByRole('heading', { name: 'Nothing was connected' }).waitFor()
  assert.equal(await first.ended, 1)
  assert.match(first.said(), /Cancelled in the browser/)
  assert.ok(!existsSync(first.config()))

  // The next time this browser knows the account, and goes to the password at once.
  const second = await login(t, s.url)
  await p.goto(second.link)
  await p.getByRole('heading', { name: 'Sign in as ana' }).waitFor()
  await p.getByLabel('Master password').fill(OWN)
  await p.keyboard.press('Enter')
  await p.getByRole('button', { name: 'Connect', exact: true }).click()
  await p.getByRole('heading', { name: 'This computer is connected' }).waitFor()
  assert.equal(await second.ended, 0, second.said())
  const { url } = JSON.parse(readFileSync(second.config(), 'utf8')) as { url: string }
  assert.match(url.slice(s.url.length), /^\/v\/u-[a-z0-9]{20}$/, 'the program learns the address from the page')

  // A token belongs to one vault, so the address that all of them share is not enough.
  const shared = await cli(['login', s.url, '--token'], second.env, 'x\n', PROGRAM)
  assert.match(shared.err, /is the site that all vaults share/)
  assert.deepEqual(ui.problems, [])
})

test('an answer that names another site is refused', async (t) => {
  const ui = await startUi()
  t.after(() => ui.stop())
  const { url } = await demo(ui)
  const run = await login(t, url)
  const to = (await fetch(run.link, { redirect: 'manual' })).headers.get('location')!
  const asking = readAsking(new URL(to).hash)!
  assert.equal(await post(run.link, new URLSearchParams({ box: await seal(asking, { address: 'http://evil.example', token: 'x' }) }).toString()), 400)
  assert.equal(await run.ended, 1)
  assert.match(run.said(), /not HTTPS/)
  assert.ok(!existsSync(run.config()))
})
