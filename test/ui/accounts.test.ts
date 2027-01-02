import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { codeAt } from '../../server/second.ts'
import { Api } from '../../shared/api.ts'
import { createVault, signIn, turnOnSecond } from '../../shared/auth.ts'
import type { App } from '../../shared/model.ts'
import { newCodeSecret } from '../../shared/second.ts'
import { skipOnCloud, startShared } from '../helpers.ts'
import { open, startUi } from './browser.ts'

const TOKEN = 'github_pat_made_up_for_this_test'
const repo = (name: string, state: string, alert?: string) => ({
  nameWithOwner: `ana/${name}`, url: `https://github.com/ana/${name}`, isPrivate: true, isFork: false, pushedAt: new Date(Date.now() - 7200000).toISOString(), description: `About ${name}`, homepageUrl: null,
  primaryLanguage: { name: 'PHP' }, issues: { totalCount: 0 }, pullRequests: { totalCount: 4 },
  defaultBranchRef: { name: 'main', target: { messageHeadline: `Work on ${name}`, committedDate: new Date(Date.now() - 7200000).toISOString(), url: 'https://github.com', statusCheckRollup: { state } } },
  vulnerabilityAlerts: { totalCount: alert ? 1 : 0, nodes: alert ? [{ number: 1, createdAt: '2026-11-01T00:00:00Z', securityVulnerability: { severity: 'CRITICAL', package: { name: alert, ecosystem: 'NPM' }, firstPatchedVersion: { identifier: '9.9.9' } }, securityAdvisory: { summary: 'Runs code from strangers' } }] : [] },
})
/** Stands in for GitHub, so the test needs neither the internet nor an account. */
async function fakeGithub(p: Page, seen: string[]) {
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 15)).toISOString()
  await p.route('https://api.github.com/**', async (route) => {
    const r = route.request()
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    seen.push(r.headers().authorization ?? '')
    const answer = (json: unknown, status = 200) => route.fulfill({ status, headers, json })
    if (r.headers().authorization !== `Bearer ${TOKEN}`) return answer({ message: 'Bad credentials' }, 401)
    const url = r.url()
    if (url.endsWith('/user')) return answer({ login: 'ana', plan: { name: 'pro' } })
    if (url.includes('/graphql')) return answer({ data: { repositoryOwner: { __typename: 'User', repositories: { pageInfo: { hasNextPage: false, endCursor: '' }, nodes: [repo('shop', 'FAILURE', 'evil-pad'), repo('blog-site', 'SUCCESS')] } } } })
    return answer({ usageItems: url.endsWith(`year=${month.slice(0, 4)}`) ? [{ date: month, product: 'actions', netAmount: 7.5, repositoryName: 'shop' }] : [] })
  })
}

test('connect GitHub, turn projects into apps, and see builds, alerts and real costs', async () => {
  const ui = await startUi()
  try {
    const s = await ui.server()
    const { vault } = await createVault(s.url, 'test-code', 'a long enough password')
    await vault.create({ kind: 'app', name: 'My shop', slug: 'my-shop', status: 'live', repos: [{ url: 'https://github.com/ana/shop' }] } as App)
    const p = await ui.page()
    const github: string[] = []
    const ours: string[] = []
    p.on('request', (r) => r.url().startsWith(s.url) && ours.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`))
    await fakeGithub(p, github)
    await p.goto(s.url)
    await p.getByLabel('Master password').fill('a long enough password')
    await p.keyboard.press('Enter')
    await p.getByRole('button', { name: 'Connect an account' }).click()

    // A wrong token is refused before anything is saved.
    await p.getByRole('button', { name: /^GitHub/ }).click()
    const form = p.getByRole('dialog')
    const link = new URL((await form.getByRole('link', { name: 'Create the token on GitHub' }).getAttribute('href'))!)
    assert.ok([...link.searchParams].filter(([k]) => !['name', 'description', 'expires_in'].includes(k)).every(([, v]) => v === 'read'), 'asks for reading only')
    await form.getByLabel('Token', { exact: true }).fill('wrong')
    await form.getByRole('button', { name: 'Check and connect' }).click()
    await form.getByText('GitHub did not accept this token').waitFor()
    await vault.sync()
    assert.equal(vault.data.connections.length, 0)

    await form.getByLabel('Token', { exact: true }).fill(TOKEN)
    await form.getByRole('button', { name: 'Check and connect' }).click()
    await p.getByText('ana, Pro plan').waitFor()
    await p.getByText(/2 projects, costs of 1 month, 1 security alert/).waitFor()

    // The shop was matched by its repository. The other one becomes an app.
    await p.getByRole('button', { name: 'Add as app' }).click()
    await p.getByText('Every project has its app').waitFor()
    await p.getByRole('button', { name: /^In an app/ }).click()
    assert.equal(await p.getByLabel('App for shop').evaluate((e: HTMLSelectElement) => e.selectedOptions[0]!.text), 'My shop')
    await p.getByRole('navigation', { name: 'Your apps' }).getByText('Blog Site').waitFor()

    await open(p, '/releases')
    await p.getByRole('link', { name: /My shop.*Build broken.*Work on shop/s }).click()
    await p.getByText('evil-pad').waitFor()
    await open(p, '/security')
    await p.getByRole('link', { name: /Critical.*evil-pad.*My shop.*9\.9\.9/s }).waitFor()
    await open(p, '/costs')
    const card = p.getByRole('article').filter({ hasText: 'GitHub' })
    await card.getByText('You have $7.50 saved').waitFor()
    await card.getByText('Matches').waitFor()
    await open(p, '/')
    await p.getByText('My shop: the build on main is broken').waitFor()

    // The token went to GitHub and nowhere else.
    assert.ok(github.includes(`Bearer ${TOKEN}`))
    assert.ok(ours.length > 5 && ours.every((r) => !r.includes(TOKEN)))

    await open(p, '/accounts')
    await p.getByRole('button', { name: 'Disconnect' }).click()
    await p.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click()
    await p.getByRole('heading', { name: 'Connect your first account' }).waitFor()
    await vault.sync()
    assert.deepEqual([vault.data.connections.length, vault.data.live.length, vault.data.apps.length, vault.data.services.length], [0, 0, 2, 1])
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})

test('the page may only talk to the providers it knows', async () => {
  const ui = await startUi()
  try {
    const s = await ui.server()
    const p = await ui.page()
    await p.goto(s.url)
    assert.equal(await p.evaluate(() => fetch('https://example.com/').then(() => 'allowed', () => 'blocked')), 'blocked')
    assert.ok(ui.problems.every((x) => x.includes('Content Security Policy') || x.includes('example.com')), ui.problems.join())
  } finally {
    await ui.stop()
  }
})

test('a shared server: an invitation makes an account with a vault of its own, and its owner can delete it', async () => {
  const ui = await startUi()
  const { url, invite, stop } = await startShared()
  try {
    const p = await ui.page()
    await p.goto(`${url}/#/new/${await invite()}`)
    await p.getByRole('heading', { name: 'Create your account' }).waitFor()
    await p.getByLabel('Username').fill('Ana-Apps')
    await p.getByRole('button', { name: 'Continue' }).click()
    await p.getByRole('heading', { name: 'Choose your master password' }).waitFor()
    // Left halfway: this browser can go on, and nobody else.
    const front = skipOnCloud ? `${url}/login` : url
    await p.goto(front)
    await p.getByRole('button', { name: 'Finish my account' }).click()
    await p.getByRole('heading', { name: 'Choose your master password' }).waitFor()
    assert.equal(await p.getByLabel('Setup code').count(), 0)
    // The address is a random code. With it alone there is nothing to do, and the username leads nowhere.
    const address = p.url().split('#')[0]!
    assert.match(new URL(address).pathname, /^\/v\/u-[a-z0-9]{20}\/$/)
    const q = await ui.page()
    await q.goto(address)
    await q.getByRole('heading', { name: 'This account has no password yet' }).waitFor()
    await q.goto(`${url}/v/ana-apps/`)
    await q.getByRole('heading', { name: 'There is no vault at this address' }).waitFor()
    await q.getByRole('button', { name: 'Sign in' }).click()
    const wrong = q.getByText('This does not match. Check the username and the password.')
    await q.getByLabel('Username').fill('ana-apps')
    await q.getByLabel('Master password').fill('a long enough password')
    await q.getByRole('button', { name: 'Sign in' }).click()
    await wrong.waitFor()
    await p.getByLabel('Master password').fill('a long enough password')
    await p.getByLabel('Repeat password').fill('a long enough password')
    await p.getByLabel('I accept the terms').check()
    await p.getByRole('button', { name: 'Create account' }).click()
    await p.getByLabel('I saved it somewhere safe').check()
    await p.getByRole('button', { name: 'Open Vibehangar' }).click()
    await p.getByRole('heading', { name: 'Welcome' }).waitFor()
    await open(p, '/connect')
    await p.getByText('For a computer without a browser').click()
    await p.getByText(`login ${address.slice(0, -1)} --token`).waitFor()

    // On another device, with the username. On Cloudflare the public site is at the top, and this is at /login.
    await q.getByLabel('Username').fill(' Ana-Apps ')
    await q.keyboard.press('Enter')
    await q.getByRole('heading', { name: 'Welcome' }).waitFor()
    assert.equal(q.url().split('#')[0], address)
    await open(q, '/connect')
    await q.getByText('For a computer without a browser').click()
    await q.getByText(`login ${address.slice(0, -1)} --token`).waitFor()
    await q.reload()
    await q.getByRole('heading', { name: 'Sign in as ana-apps' }).waitFor()
    await q.getByLabel('Master password').fill('a long enough password')
    await q.keyboard.press('Enter')
    await q.getByRole('navigation').first().waitFor()
    // That browser knows the username from now on, until somebody else wants to sign in.
    await q.goto(front)
    await q.getByText('ana-apps').waitFor()
    await q.getByRole('button', { name: 'Open my vault' }).click()
    await q.getByRole('button', { name: 'Use another account' }).click()
    await q.getByRole('heading', { name: 'Sign in' }).waitFor()
    assert.equal(await q.getByLabel('Username').inputValue(), '')

    await open(p, '/settings')
    await p.getByRole('button', { name: 'Delete this vault' }).click()
    await p.getByRole('dialog').getByLabel('Master password').fill('a long enough password')
    await p.getByRole('button', { name: 'Delete for good' }).click()
    await p.getByRole('heading', { name: skipOnCloud ? 'Every app you' : 'Sign in' }).waitFor()
    assert.equal((await fetch(`${address}api/status`)).status, 404)
    assert.deepEqual(ui.problems.filter((x) => !/40[14]/.test(x)), [])
  } finally {
    await ui.stop()
    await stop()
  }
})

test('signing in with a username: the code from a phone, the recovery key, and a browser that knows the address from before', async () => {
  const ui = await startUi()
  const { url, invite, stop } = await startShared()
  try {
    const front = skipOnCloud ? `${url}/login` : url
    const made = await new Api(url).json<{ path: string; setupCode: string }>('POST', '/vaults', { name: 'ana', invite: await invite() })
    const { vault, recoveryKey } = await createVault(url + made.path.slice(0, -1), made.setupCode, PASSWORD)
    const secret = newCodeSecret()
    const step = Math.floor(Date.now() / 30000)
    await turnOnSecond(vault, PASSWORD, secret, { code: codeAt(secret, step) })

    const p = await ui.page()
    await p.goto(front)
    // As the version before left it, when the address was the username.
    await p.evaluate(() => {
      localStorage.setItem('account', JSON.stringify({ login: 'ana', path: '/v/ana/' }))
      localStorage.setItem('seen:/v/ana', 'kept')
    })
    await p.reload()
    await p.getByRole('heading', { name: 'Sign in' }).waitFor()
    assert.equal(await p.getByLabel('Username').inputValue(), 'ana')
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.getByRole('button', { name: 'Sign in' }).click()
    await p.getByText('If you use a code from your phone, enter it as well.').waitFor()
    await p.getByLabel('Code from your authenticator app').fill(codeAt(secret, step + 1))
    await p.getByRole('button', { name: 'Sign in' }).click()
    await p.getByRole('heading', { name: 'Welcome' }).waitFor()
    assert.deepEqual(await p.evaluate(() => [localStorage.getItem('seen:/v/ana'), JSON.parse(localStorage.getItem('account')!).path]), [null, made.path])
    // This browser is known now, so the next time the password is enough.
    await p.reload()
    await p.getByRole('heading', { name: 'Sign in as ana' }).waitFor()
    assert.equal(await p.getByLabel('Code from your authenticator app').count(), 0)
    await p.getByLabel('Master password').fill(PASSWORD)
    await p.keyboard.press('Enter')
    await p.getByRole('heading', { name: 'Welcome' }).waitFor()

    const q = await ui.page()
    await q.goto(front)
    await q.getByRole('button', { name: 'I forgot my password' }).click()
    await q.getByLabel('Username').fill('ana')
    await q.getByLabel('Recovery key').fill(recoveryKey)
    await q.getByRole('button', { name: 'Continue' }).click()
    await q.getByLabel('New master password').fill('another long password')
    await q.getByRole('button', { name: 'Save and open' }).click()
    await q.getByRole('heading', { name: 'Welcome' }).waitFor()
    assert.equal(new URL(q.url()).pathname, made.path)
    assert.ok((await signIn(url, 'ana', { password: 'another long password' })).vault)
    assert.deepEqual(ui.problems.filter((x) => !x.includes('401')), [])
  } finally {
    await ui.stop()
    await stop()
  }
})
