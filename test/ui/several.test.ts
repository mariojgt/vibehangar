import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import type { Service } from '../../shared/model.ts'
import { demo, open, startUi, unlock } from './browser.ts'

/** GitHub with two people in it. The token says whose account it is. */
async function fakeGitHub(p: Page): Promise<void> {
  await p.route('https://api.github.com/**', async (r) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers })
    const who = /^Bearer token-of-([\w-]+)$/.exec((await r.request().allHeaders()).authorization ?? '')?.[1]
    if (!who) return r.fulfill({ status: 401, headers, json: { message: 'Bad credentials' } })
    const url = r.request().url()
    if (url.endsWith('/user')) return r.fulfill({ headers, json: { login: who, plan: { name: 'free' } } })
    if (!url.endsWith('/graphql')) return r.fulfill({ status: 404, headers, json: {} })
    const repo = { nameWithOwner: `${who}/garden`, url: `https://github.com/${who}/garden`, isPrivate: true, isFork: false, pushedAt: '2026-12-01T10:00:00Z', description: null, homepageUrl: null, primaryLanguage: null, issues: { totalCount: 0 }, pullRequests: { totalCount: 0 }, defaultBranchRef: null, vulnerabilityAlerts: null }
    return r.fulfill({ headers, json: { data: { repositoryOwner: { __typename: 'User', repositories: { pageInfo: { hasNextPage: false, endCursor: '' }, nodes: [repo] } } } } })
  })
}

test('a service that does not answer web pages: the page saves the token, and the computer does the rest', async () => {
  const ui = await startUi()
  try {
    const { url, vault } = await demo(ui)
    const p = await ui.page()
    const asked: string[] = []
    p.on('request', (r) => asked.push(new URL(r.url()).origin))
    await unlock(p, url)
    await open(p, '/accounts')
    await p.getByRole('button', { name: /^Cloudflare/ }).click()
    const link = new URL((await p.getByRole('link', { name: 'Create the token on Cloudflare' }).getAttribute('href'))!)
    assert.deepEqual((JSON.parse(link.searchParams.get('permissionGroupKeys')!) as { key: string; type: string }[]).map((x) => `${x.key} ${x.type}`), ['account_settings read', 'page read', 'workers_scripts read', 'zone read', 'billing read', 'account_analytics read', 'd1 read'])
    await p.getByLabel('Token', { exact: true }).fill('a-made-up-token')
    await p.getByRole('button', { name: 'Save and connect' }).click()
    const card = p.getByRole('region', { name: 'Cloudflare', exact: true }).first()
    await card.getByText('Waiting').waitFor()
    await card.getByText(/cli\.mjs -o \S+ && node \S+ sync cloudflare --now$/).waitFor()
    assert.equal(await card.getByRole('button', { name: 'Refresh' }).count(), 0)

    // The computer reads it, and the open page shows what it found.
    await vault.sync()
    const c = vault.data.connections.find((x) => x.provider === 'cloudflare')!
    await vault.commit([{ id: `live${c.id}`, live: true, put: { kind: 'live', connectionId: c.id, at: Date.now(), account: 'Ana', notes: [], projects: [{ id: 'x', name: 'harbour', paused: true }], events: [], costs: [], domains: [], alerts: [] } }])
    await card.getByText('Connected').waitFor()
    await p.getByText('Paused', { exact: true }).waitFor()
    assert.ok(!asked.some((x) => x.includes('cloudflare.com')), 'the page itself never asked')
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})

test('two accounts at one service: each has a name, none is connected twice by mistake, and logins show what is where', async () => {
  const ui = await startUi()
  try {
    const { url, vault } = await demo(ui)
    const [first, second] = vault.data.apps
    const login = (account: string, appIds: string[]) => vault.create({ kind: 'service', name: 'Supabase', provider: 'supabase', category: 'database', account, plan: 'Free', appIds, cost: null } as Service)
    await login('one@mail.example', [first!.id])
    await login('two@mail.example', [second!.id])
    const p = await ui.page()
    await fakeGitHub(p)
    await unlock(p, url)
    await open(p, '/accounts')

    const supabase = p.getByRole('region', { name: 'Supabase' })
    await supabase.getByRole('listitem').filter({ hasText: 'one@mail.example' }).getByRole('link', { name: first!.name }).waitFor()
    await supabase.getByRole('listitem').filter({ hasText: 'two@mail.example' }).getByRole('link', { name: second!.name }).waitFor()

    const add = p.getByRole('button', { name: /^GitHub\s*1 connected, add another/ })
    const connect = async (token: string, name = '') => {
      await p.getByLabel('Name (optional)').fill(name)
      await p.getByLabel('Token', { exact: true }).fill(token)
      await p.getByRole('button', { name: 'Check and connect' }).click()
    }
    // The demo is connected to "example" already.
    await add.click()
    await connect('token-of-example')
    await p.getByText('This account is connected already').waitFor()
    await p.getByRole('button', { name: 'Use another token' }).click()
    await connect('token-of-client-co', 'Client')
    const client = p.getByRole('region', { name: 'Client', exact: true })
    await client.getByText('client-co, Free plan').waitFor()
    await p.getByText('Client, client-co/garden').or(p.getByText('Client', { exact: true })).first().waitFor()
    await vault.sync()
    assert.deepEqual(vault.data.connections.filter((c) => c.provider === 'github').map((c) => c.name).sort(), ['Client', 'GitHub'])
    assert.ok(vault.data.services.some((s) => s.name === 'GitHub (Client)'), 'its service can be told apart as well')

    await client.getByRole('button', { name: 'Rename' }).click()
    await client.getByLabel('Name of Client').fill('Work')
    await p.keyboard.press('Enter')
    const work = p.getByRole('region', { name: 'Work', exact: true })
    await work.waitFor()

    // The wrong token in the wrong place: it says so before anything is replaced.
    await work.getByRole('button', { name: 'Replace token' }).click()
    await p.getByLabel('Token', { exact: true }).fill('token-of-somebody')
    await p.getByRole('dialog').getByRole('button', { name: 'Replace token' }).click()
    await p.getByText('This is another account').waitFor()
    await p.getByRole('button', { name: 'Add it as another account' }).click()
    await p.getByRole('region', { name: 'GitHub (somebody)' }).waitFor()
    await vault.sync()
    assert.deepEqual(vault.data.live.filter((l) => vault.data.connections.some((c) => c.id === l.connectionId && c.provider === 'github')).map((l) => l.account).sort(), ['client-co', 'example', 'somebody'])
    assert.deepEqual(ui.problems.filter((x) => !/401|404/.test(x)), [])
  } finally {
    await ui.stop()
  }
})
