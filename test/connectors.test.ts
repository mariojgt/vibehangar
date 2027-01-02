import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDemoData } from '../scripts/demo-data.ts'
import { addDemoLive } from '../scripts/demo-live.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { signAws } from '../shared/aws.ts'
import { CONNECTOR_HOSTS, looksRight, monthStart, readAccount, readValues } from '../shared/connectors.ts'
import { newId } from '../shared/crypto.ts'
import { actionsSecrets, actuals, addConnection, appLive, connectedAs, copyFromHost, foundDomains, hostKeys, hostMark, importProjects, isDue, linkProject, liveAlerts, liveRows, logins, refresh, replaceToken, saveDomains, usageShares } from '../shared/live.ts'
import { toData, type App, type Connection, type Domain, type Environment, type Rec, type Service, type LiveProject } from '../shared/model.ts'
import { variables } from '../shared/lookup.ts'
import { deleteRecord, readVariables, setVariables } from '../shared/ops.ts'
import { find, findable } from '../shared/find.ts'
import { elsewhere, placesOf } from '../shared/replace.ts'
import { appMonthly, costReport, findIssues, moneyFlow } from '../shared/report.ts'
import { Vault } from '../shared/vault.ts'
import { readQuietly } from '../cli/sync.ts'
import { cli, startServer } from './helpers.ts'

const NOW = Date.parse('2027-03-10T12:00:00Z')
type Seen = { url: string; auth: string | null; body: string }
/** Answers like the real provider would. Anything unexpected is a 404. */
function fake(routes: Record<string, unknown>, seen: Seen[] = []): typeof fetch {
  return (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, auth: new Headers(init.headers).get('authorization'), body: String(init.body ?? '') })
    const hit = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => url.startsWith(k))
    const r = hit ? routes[hit] : new Response('{"message":"Not Found"}', { status: 404 })
    return r instanceof Response ? r.clone() : typeof r === 'string' ? new Response(r) : Response.json(r)
  }) as typeof fetch
}
const refuse = (status: number, body = '{}') => new Response(body, { status })

const repo = (name: string, extra = {}) => ({
  nameWithOwner: `ana/${name}`, url: `https://github.com/ana/${name}`, isPrivate: true, isFork: false, pushedAt: '2027-03-09T10:00:00Z', description: 'A shop', homepageUrl: null, primaryLanguage: { name: 'TypeScript' }, issues: { totalCount: 2 }, pullRequests: { totalCount: 1 },
  defaultBranchRef: { name: 'main', target: { messageHeadline: 'Fix cart', committedDate: '2027-03-09T10:00:00Z', url: `https://github.com/ana/${name}/commit/1`, statusCheckRollup: { state: 'FAILURE' } } },
  vulnerabilityAlerts: { totalCount: 1, nodes: [{ number: 4, createdAt: '2027-03-01T00:00:00Z', securityVulnerability: { severity: 'HIGH', package: { name: 'left-pad', ecosystem: 'NPM' }, firstPatchedVersion: { identifier: '1.3.1' } }, securityAdvisory: { summary: 'Pads too much' } }] },
  ...extra,
})
const github = (nodes: unknown[], extra: Record<string, unknown> = {}) => ({
  'https://api.github.com/user': { login: 'ana', plan: { name: 'pro' } },
  'https://api.github.com/repos/ana/shop/actions/secrets': { total_count: 2, secrets: [{ name: 'MAIL_KEY', created_at: '2027-01-01T00:00:00Z' }, { name: 'DEPLOY_SSH_KEY' }, { name: 'no name' }] },
  'https://api.github.com/graphql': { data: { repositoryOwner: { __typename: 'User', repositories: { pageInfo: { hasNextPage: false, endCursor: '' }, nodes } } } },
  'https://api.github.com/users/ana/settings/billing/usage?year=2026': { usageItems: [] },
  'https://api.github.com/users/ana/settings/billing/usage?year=2027': { usageItems: [
    { date: '2027-02-03T00:00:00Z', product: 'actions', netAmount: 3, repositoryName: 'shop' }, { date: '2027-02-04', product: 'actions', netAmount: 1.25, repositoryName: 'ana/blog' }, { date: '2027-03-01', product: 'packages', netAmount: 0.5 },
  ] },
  ...extra,
})
const vercel = {
  'https://api.vercel.com/v2/teams': { teams: [{ id: 'team_1', slug: 'ana', name: 'Ana', billing: { plan: 'pro' } }] },
  'https://api.vercel.com/v10/projects': { projects: [{ id: 'prj_1', name: 'shop-web', framework: 'nextjs', updatedAt: NOW, link: { type: 'github', org: 'ana', repo: 'shop' }, targets: { production: { alias: ['shop-web.vercel.app', 'www.shop.dev', 'shop.dev'], readyState: 'READY', createdAt: NOW - 9e6 } } }] },
  'https://api.vercel.com/v7/deployments': { deployments: [
    { uid: 'd2', projectId: 'prj_1', name: 'shop-web', created: NOW - 1000, state: 'BUILDING', target: null, meta: { githubCommitMessage: 'Try\nmore', githubCommitRef: 'next' } },
    { uid: 'd1', projectId: 'prj_1', name: 'shop-web', created: NOW - 5000, state: 'ERROR', target: 'production', inspectorUrl: 'https://vercel.com/ana/shop-web/d1', meta: { githubCommitMessage: 'Fix cart', githubCommitRef: 'main' } },
  ] },
  'https://api.vercel.com/v10/projects/prj_1/env': { envs: [], pagination: { count: 0, next: null, prev: null } },
  'https://api.vercel.com/v5/domains': { domains: [{ name: 'shop.dev', expiresAt: Date.parse('2027-09-01T00:00:00Z'), renew: true, boughtAt: 1 }] },
  'https://api.vercel.com/v1/billing/charges': [
    { BilledCost: 20, ChargePeriodStart: '2027-02-01T08:00:00.000Z', ServiceName: 'Pro' }, { BilledCost: 10.5, ChargePeriodStart: '2027-02-02T08:00:00.000Z', ServiceName: 'Functions', Tags: { ProjectId: 'prj_1' } },
    { BilledCost: 0.25, ChargePeriodStart: '2027-03-02T08:00:00.000Z', ServiceName: 'Functions', Tags: { ProjectId: 'prj_1' } },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n',
}

test('GitHub: repositories, builds, alerts and costs by repository', async () => {
  const seen: Seen[] = []
  const r = await readAccount('github', ' tok ', { now: NOW, fetch: fake(github([repo('shop'), repo('blog', { vulnerabilityAlerts: null, defaultBranchRef: null }), null]), seen) })
  assert.deepEqual([r.account, r.plan, r.projects.length, r.notes], ['ana', 'Pro', 2, []])
  assert.equal(r.projects[0]!.check!.state, 'failed')
  assert.deepEqual(r.projects[0]!.alerts, { critical: 0, high: 1, medium: 0, low: 0 })
  assert.equal(r.projects[1]!.alerts, undefined, 'unknown is not the same as none')
  assert.deepEqual([r.alerts[0]!.package, r.alerts[0]!.fixedIn, r.alerts[0]!.url], ['left-pad', '1.3.1', 'https://github.com/ana/shop/security/dependabot/4'])
  assert.deepEqual(r.costs.map((c) => [c.month, c.total]), [['2027-02', 4.25], ['2027-03', 0.5]])
  assert.deepEqual(r.costs[0]!.projects, [{ id: 'ana/shop', amount: 3 }, { id: 'ana/blog', amount: 1.25 }])
  assert.ok(seen.every((s) => s.auth === 'Bearer tok' && s.url.startsWith('https://api.github.com/')))
  assert.deepEqual(r.projects.map((p) => p.secrets), [['DEPLOY_SSH_KEY', 'MAIL_KEY'], undefined], 'one that cannot be read is not the same as none')
})

test('GitHub: keys that only its builds have are found, and are on the list when a key is replaced', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const shop = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/ana/shop' }] } as App)
    const env = vault.get<Rec<Environment>>(await vault.create({ kind: 'environment', appId: shop, name: 'production', type: 'production' } as Environment))!
    await setVariables(vault, env, [{ key: 'MAIL_KEY', value: 'a-mail-key-value' }], { newId })
    const gh = await addConnection(vault, newId, { provider: 'github', secret: 'gh-token-value-1' })
    const seen: Seen[] = []
    await refresh(vault, gh, { now: NOW, fetch: fake(github([repo('shop'), repo('blog')]), seen) })
    assert.deepEqual(seen.flatMap((x) => /repos\/(.+)\/actions\/secrets/.exec(x.url)?.[1] ?? []), ['ana/shop'], 'only repositories of apps are asked')
    const app = () => vault.get<Rec<App>>(shop)!
    assert.deepEqual(actionsSecrets(vault.data, app()).map((x) => [x.same, x.extra]), [[['MAIL_KEY'], ['DEPLOY_SSH_KEY']]])
    assert.deepEqual(hostKeys(vault.data, app()), [], 'builds are not where the app runs')
    const found = find(findable(vault.data), 'deploy ssh')[0]!
    assert.deepEqual([found.title, found.where], ['DEPLOY_SSH_KEY', 'Only on GitHub Actions (shop), for Shop. Not saved here'])
    assert.equal(findIssues(vault.data, NOW).find((i) => i.title.includes('GitHub Actions'))?.title, 'Shop: 1 key is only on GitHub Actions')
    const left = elsewhere(vault.data, placesOf(vault.data, vault.data.secrets[0]!.id))
    assert.deepEqual(left.map((x) => [x.kind, 'url' in x && x.url]), [['actions', 'https://github.com/ana/shop/settings/secrets/actions']])
    // A key in a public repository comes before everything else.
    const leaks = () => findIssues(vault.data, NOW).filter((i) => i.title.includes('Git')).map((i) => i.title)
    await vault.patch<App>(shop, { needs: { at: 1, phones: {}, ai: { servers: [], guides: [], skills: [], exposed: [] }, tools: [], local: [], keys: [], commands: [], files: [], optional: [], leaks: [{ where: 'repo', file: '.env', what: ['MAIL_KEY'] }] } })
    assert.equal(leaks()[0], 'Shop: a key is in the Git repository')
    await refresh(vault, gh, { now: NOW, fetch: fake(github([repo('shop', { isPrivate: false }), repo('blog')])) })
    assert.equal(findIssues(vault.data, NOW)[0]!.title, 'Shop: a key is in the Git repository, and everybody can read it')
    // Nobody said that about the other place where the code is, and one that only has the same name may be another project.
    const { repos } = app()
    for (const other of [[...repos!, { url: 'https://gitlab.com/ana/shop' }], [...repos!, { url: 'https://github.com/ana/shop-api' }], []]) {
      await vault.patch<App>(shop, { repos: other })
      assert.equal(leaks()[0], 'Shop: a key is in the Git repository')
    }
    await vault.patch<App>(shop, { repos })
    await vault.patch<App>(shop, { needs: undefined })
    await vault.patch<App>(shop, { notNeeded: [hostMark('DEPLOY_SSH_KEY')] })
    assert.deepEqual(actionsSecrets(vault.data, app())[0]!.extra, [])
    const no = await readAccount('github', 't', { now: NOW, fetch: fake({ ...github([repo('shop')]), 'https://api.github.com/repos/ana/shop/actions/secrets': refuse(403) }) })
    assert.match(no.notes.join(), /"Secrets: Read"/)
  } finally {
    await s.stop()
  }
})

test('GitHub: a serious alert is found behind hundreds of small ones, and what is left out is said', async () => {
  const alert = (number: number, severity: string) => ({ number, createdAt: '2027-03-01T00:00:00Z', securityVulnerability: { severity, package: { name: `p${number}`, ecosystem: 'NPM' }, firstPatchedVersion: null }, securityAdvisory: { summary: 'x' } })
  const page = (from: number, n: number, last: boolean, severity = 'LOW') => ({ totalCount: 350, pageInfo: { hasNextPage: !last, endCursor: `c${from + n}` }, nodes: Array.from({ length: n }, (_, i) => alert(from + i, severity)) })
  const routes = github([repo('old', { vulnerabilityAlerts: page(0, 25, false) }), repo('shop')])
  const asked: string[] = []
  const answer = (broken = false) => (async (url: string, init: RequestInit = {}) => {
    const { query, variables } = url.endsWith('/graphql') ? JSON.parse(String(init.body)) : {}
    if (!variables?.name) return fake(routes)(url, init)
    assert.ok(query.includes('fragment alerts') && query.includes('...alerts'))
    asked.push(`${variables.owner}/${variables.name} ${variables.after}`)
    if (broken) return refuse(502)
    const from = Number(variables.after.slice(1))
    return Response.json({ data: { repository: { vulnerabilityAlerts: from < 325 ? page(from, 100, false) : page(from, 25, true, 'CRITICAL') } } })
  }) as typeof fetch
  const r = await readAccount('github', 't', { now: NOW, fetch: answer() })
  assert.deepEqual(asked, ['ana/old c25', 'ana/old c125', 'ana/old c225', 'ana/old c325'])
  assert.deepEqual(r.projects[0]!.alerts, { critical: 25, high: 0, medium: 0, low: 325 })
  assert.equal(r.alerts.length, 300)
  assert.deepEqual([r.alerts[24]!.level, r.alerts[25]!.package, r.alerts[26]!.level], ['critical', 'left-pad', 'low'])
  assert.deepEqual(r.notes, ['The 300 most serious of 351 security alerts are listed.'])

  const half = await readAccount('github', 't', { now: NOW, fetch: answer(true) })
  assert.equal(half.alerts.length, 26)
  assert.ok(half.notes.some((n) => /325 more security alerts were not read/.test(n)), half.notes.join())
})

test('GitHub: missing permissions become notes, and builds are read another way', async () => {
  const routes = github([repo('shop', { defaultBranchRef: { name: 'main', target: { messageHeadline: 'x', committedDate: '2027-03-09T10:00:00Z', url: 'u', statusCheckRollup: null } } })], {
    'https://api.github.com/users/ana/settings/billing/usage': refuse(403),
    'https://api.github.com/repos/ana/shop/actions/runs': { workflow_runs: [{ status: 'completed', conclusion: 'success', created_at: '2027-03-09T10:01:00Z', display_title: 'Fix cart', html_url: 'https://github.com/ana/shop/actions/runs/1' }] },
  })
  for (const y of ['2026', '2027']) delete (routes as Record<string, unknown>)[`https://api.github.com/users/ana/settings/billing/usage?year=${y}`]
  Object.assign(routes['https://api.github.com/graphql'], { errors: [{ message: 'no', path: ['repositoryOwner', 'repositories', 'nodes', 0, 'defaultBranchRef', 'target', 'statusCheckRollup'] }] })
  const r = await readAccount('github', 't', { now: NOW, fetch: fake(routes) })
  assert.equal(r.projects[0]!.check!.state, 'ok')
  assert.equal(r.notes.length, 1)
  assert.match(r.notes[0]!, /Plan: Read/)
})

test('a refused token, a busy provider and no internet each get their own message', async () => {
  const on = (r: Response) => readAccount('github', 't', { fetch: fake({ 'https://api.github.com/user': r }) })
  await assert.rejects(on(refuse(401)), /did not accept this token/)
  await assert.rejects(on(refuse(403, '{"message":"API rate limit exceeded"}')), /asks to wait/)
  await assert.rejects(readAccount('vercel', 't', { fetch: fake({ 'https://api.vercel.com/v2/teams': refuse(403, '{"error":{"code":"forbidden","invalidToken":true}}') }) }), /Vercel did not accept this token/)
  await assert.rejects(readAccount('netlify', 't', { fetch: (async () => { throw new TypeError('offline') }) as typeof fetch }), /Could not reach Netlify/)
})

test('Vercel: releases, addresses, domains and charges by project', async () => {
  const seen: Seen[] = []
  const r = await readAccount('vercel', 't', { now: NOW, fetch: fake(vercel, seen) })
  const p = r.projects[0]!
  assert.deepEqual([p.url, p.repo, p.deploy!.state, p.domains], ['https://shop.dev', 'https://github.com/ana/shop', 'failed', ['www.shop.dev', 'shop.dev']])
  assert.deepEqual(r.events.map((e) => [e.state, e.title, e.preview]), [['running', 'Try', true], ['failed', 'Fix cart', undefined]])
  assert.deepEqual(r.domains, [{ name: 'shop.dev', expiresOn: '2027-09-01', autoRenew: true, registrar: 'Vercel' }])
  assert.deepEqual(r.costs[0], { month: '2027-02', currency: 'USD', total: 30.5, items: [{ name: 'Pro', amount: 20 }, { name: 'Functions', amount: 10.5 }], projects: [{ id: 'prj_1', amount: 10.5 }] })
  const charges = () => new URL(seen.findLast((s) => s.url.includes('/charges'))!.url).searchParams
  assert.deepEqual([charges().get('from'), charges().get('teamId')], ['2026-10-01T00:00:00.000Z', 'team_1'])
  // The next refresh starts with the last month it has, keeps the older ones, and knows that a month without charges cost nothing.
  const before = { kind: 'live' as const, connectionId: 'x', at: 1, ...r, costs: [{ month: '2026-12', currency: 'USD', total: 9, items: [], projects: [] }] }
  const again = await readAccount('vercel', 't', { now: NOW, before, fetch: fake(vercel, seen) })
  assert.equal(charges().get('from'), '2026-12-01T00:00:00.000Z')
  assert.deepEqual(again.costs.map((c) => [c.month, c.total]), [['2026-12', 9], ['2027-01', 0], ['2027-02', 30.5], ['2027-03', 0.25]])
  await readAccount('vercel', 't', { now: NOW, before: { ...before, costs: r.costs }, fetch: fake(vercel, seen) })
  assert.equal(charges().get('from'), '2027-02-01T00:00:00.000Z')
})

test('one team that does not answer does not make the month look cheaper', async () => {
  const two = { ...vercel, 'https://api.vercel.com/v2/teams': { teams: [{ id: 'team_1', slug: 'ana', name: 'Ana' }, { id: 'team_2', slug: 'ben', name: 'Ben' }] } }
  const answers = (ben: Response) => {
    const real = fake(two)
    return ((u: string, i: RequestInit) => (u.includes('/charges') && u.includes('team_2') ? Promise.resolve(ben) : real(u, i))) as typeof fetch
  }
  const costs = [{ month: '2027-02', currency: 'USD', total: 120, items: [], projects: [] }]
  const before = { kind: 'live' as const, connectionId: 'x', at: 1, account: 'x', notes: [], projects: [], events: [], domains: [], alerts: [], costs }
  for (const broken of [refuse(500), refuse(429), new Response('{"BilledCost": 1')]) {
    const r = await readAccount('vercel', 't', { now: NOW, before, fetch: answers(broken) })
    assert.deepEqual([r.costs, r.notes.length], [costs, 1])
  }
  assert.deepEqual((await readAccount('vercel', 't', { now: NOW, fetch: answers(refuse(500)) })).costs, [], 'half a sum is not shown as the whole')
  // A free team never shares its costs, and that must not hide those of the other.
  assert.equal((await readAccount('vercel', 't', { now: NOW, before, fetch: answers(refuse(403)) })).costs.find((m) => m.month === '2027-02')!.total, 30.5)
  // When nobody shares them any more, the months since then are unknown. They did not cost nothing.
  const old = [{ ...costs[0]!, month: '2026-12' }]
  for (const status of [400, 402, 403, 404]) {
    const closed = ((u: string, i: RequestInit) => (u.includes('/charges') ? Promise.resolve(refuse(status)) : fake(two)(u, i))) as typeof fetch
    const r = await readAccount('vercel', 't', { now: NOW, before: { ...before, costs: old }, fetch: closed })
    assert.deepEqual([r.costs, r.notes.length], [old, 1])
  }
})

test('AWS: an account that stopped charging, and one that was not read for months', async () => {
  const month = (m: string, a?: string) => ({ TimePeriod: { Start: `${m}-01` }, Groups: a ? [{ Keys: ['AWS Lambda'], Metrics: { UnblendedCost: { Amount: a } } }] : [] })
  const secret = JSON.stringify({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 's3cr3t-part' })
  const aws = (...list: ReturnType<typeof month>[]) => fake({ 'https://ce.us-east-1.amazonaws.com/': { ResultsByTime: list } })
  const r = await readAccount('aws', secret, { now: NOW, fetch: aws(month('2026-11'), month('2026-12', '54.2'), month('2027-01'), month('2027-02'), month('2027-03')) })
  assert.deepEqual(r.costs.map((m) => [m.month, m.total]), [['2026-12', 54.2], ['2027-01', 0], ['2027-02', 0]])
  assert.deepEqual((await readAccount('aws', secret, { now: NOW, fetch: aws(month('2027-02'), month('2027-03')) })).costs, [], 'an account without any costs has none to show')
})

test('Netlify: a failed release is shown even though an older one is still published', async () => {
  const api = 'https://api.netlify.com/api/v1'
  const r = await readAccount('netlify', 't', { now: NOW, fetch: fake({
    [`${api}/accounts`]: [{ name: 'Ana', slug: 'ana', type_name: 'Pro' }],
    [`${api}/sites?`]: [{ id: 's1', name: 'blog', ssl_url: 'https://blog.dev', custom_domain: 'blog.dev', account_slug: 'ana', updated_at: '2027-03-01T00:00:00Z', published_deploy: { id: 'd1', state: 'ready', published_at: '2027-03-01T00:00:00Z' }, build_settings: { repo_url: 'git@github.com:ana/blog.git' } }],
    [`${api}/sites/s1/deploys`]: [{ id: 'd2', state: 'error', context: 'production', branch: 'main', created_at: '2027-03-02T00:00:00Z', error_message: 'Build failed' }, { id: 'd1', state: 'ready', context: 'production', created_at: '2027-03-01T00:00:00Z' }],
  }) })
  assert.deepEqual([r.plan, r.projects[0]!.repo, r.projects[0]!.deploy!.state, r.events.length, r.costs.length], ['Pro', 'https://github.com/ana/blog', 'failed', 2, 0])
  assert.match(r.notes[0]!, /does not share costs/)
})

test('names of variables are compared with the host, and their values are dropped', async () => {
  const value = 'the-value-nobody-may-see'
  const envs = 'https://api.vercel.com/v10/projects/prj_1/env'
  const key = (name: string, target: unknown, type = 'encrypted') => ({ key: name, target, type, value })
  const withKeys = (answer: unknown) => ({ ...vercel, [envs]: answer })
  const all = [key('DB_URL', ['production', 'preview']), key('DB_URL', 'development'), key('MAIL_KEY', ['production'], 'sensitive'), key('ONLY_TEST', ['preview']), key('VERCEL_URL', ['production'], 'system'), key('odd name\n', ['production'])]
  const seen: Seen[] = []
  const r = await readAccount('vercel', 't', { now: NOW, fetch: fake(withKeys({ envs: all, pagination: { count: 6, next: null, prev: null } }), seen) })
  assert.deepEqual(r.projects[0]!.keys, [{ name: 'DB_URL', at: ['production', 'preview', 'local'] }, { name: 'MAIL_KEY', at: ['production'], hidden: true }, { name: 'ONLY_TEST', at: ['preview'] }])
  assert.ok(!JSON.stringify(r).includes(value))
  assert.ok(seen.some((x) => x.url === `${envs}?teamId=team_1`))

  // Half a list says nothing about what is missing. A plain list is fine.
  for (const half of [{ envs: all, pagination: { next: 5 } }, { envs: all, hiddenProductionEnvCount: 2 }, refuse(403)]) {
    const x = await readAccount('vercel', 't', { now: NOW, fetch: fake(withKeys(half)) })
    assert.deepEqual([x.projects[0]!.keys, x.notes], [undefined, ['The names of some variables could not be read.']])
  }
  assert.equal((await readAccount('vercel', 't', { now: NOW, fetch: fake(withKeys(all)) })).projects[0]!.keys!.length, 3)

  const api = 'https://api.netlify.com/api/v1'
  const site = await readAccount('netlify', 't', { now: NOW, fetch: fake({
    [`${api}/accounts`]: [{ name: 'Ana', slug: 'ana' }], [`${api}/sites?`]: [{ id: 's1', name: 'blog', account_slug: 'ana' }], [`${api}/sites/s1/deploys`]: [],
    [`${api}/sites/s1/env`]: [{ key: 'A_KEY', is_secret: false, values: [{ context: 'all', value }] }, { key: 'B_KEY', values: [{ context: 'dev', value }, { context: 'branch', context_parameter: 'next', value }] }, { key: 'EMPTY', values: [] }],
  }) })
  assert.deepEqual(site.projects[0]!.keys, [{ name: 'A_KEY', at: ['production', 'preview', 'local'] }, { name: 'B_KEY', at: ['local', 'preview'] }])
  assert.ok(!JSON.stringify(site).includes(value))

  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const shop = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/ana/shop' }] } as App)
    const vc = await addConnection(vault, newId, { provider: 'vercel', secret: 'vc-token-value-1' })
    const asked: Seen[] = []
    const again = () => refresh(vault, vc, { now: NOW, fetch: fake(withKeys(all), asked) })
    const check = () => hostKeys(vault.data, vault.get<Rec<App>>(shop)!)
    const issues = () => findIssues(vault.data, NOW).map((i) => i.title).filter((t) => / key|keys /.test(t))
    await again()
    // Nothing is saved yet, so everything the host has would be lost with it.
    assert.deepEqual([check()[0]!.missing, check()[0]!.extra], [[], ['DB_URL', 'MAIL_KEY']])
    assert.deepEqual(issues(), ['Shop: 2 keys are only on Vercel'])

    const env = await vault.create({ kind: 'environment', appId: shop, name: 'production', type: 'production', hostId: vault.get<Connection>(vc)!.serviceId } as Environment)
    await setVariables(vault, vault.get<Environment>(env)! as Rec<Environment>, [{ key: 'DB_URL', value: 'x' }, { key: 'NEW_KEY', value: 'y' }, { key: 'NODE_ENV', value: 'production' }], { newId })
    assert.deepEqual([check()[0]!.missing, check()[0]!.extra, check()[0]!.same, check()[0]!.url], [['NEW_KEY'], ['MAIL_KEY'], ['DB_URL'], 'https://vercel.com/ana/shop-web/settings/environment-variables'])
    assert.deepEqual(issues(), ['Shop: 1 key saved for production is not on Vercel', 'Shop: 1 key is only on Vercel'])
    // It is in production, so only one of the two warnings is right.
    const local = await vault.create({ kind: 'environment', appId: shop, name: 'local', type: 'local' } as Environment)
    await setVariables(vault, vault.get<Environment>(local)! as Rec<Environment>, [{ key: 'MAIL_KEY', value: 'x' }], { newId })
    assert.ok(!issues().some((t) => t.includes('in local but not')))

    await vault.patch<App>(shop, { notNeeded: [hostMark('NEW_KEY'), hostMark('MAIL_KEY')] })
    assert.deepEqual([check()[0]!.missing, check()[0]!.extra], [[], []])
    // An API on a server of its own has other keys.
    await vault.patch<Environment>(env, { hostId: shop })
    assert.equal(check()[0]!.env, undefined)

    // Projects that are not one of the apps are not asked about.
    await linkProject(vault, newId, liveRows(vault.data)[0]!, null)
    asked.length = 0
    await again()
    assert.ok(asked.length && !asked.some((x) => x.url.startsWith(envs)))
  } finally {
    await s.stop()
  }
})

test('keys that only the host has are copied into the vault, and nothing saved is replaced', async () => {
  const api = 'https://api.vercel.com'
  const k = (id: string, name: string, type = 'encrypted', more = {}) => ({ id, key: name, type, target: ['production'], value: 'still-locked', ...more })
  const open = (name: string, value: string, more = {}) => ({ key: name, type: 'encrypted', value, decrypted: true, ...more })
  const list = [k('e1', 'DB_URL'), k('e2', 'MAIL_KEY'), k('e3', 'HIDDEN_KEY', 'sensitive'), k('e4', 'LOCKED_KEY'), k('e5', 'SITE_NAME', 'plain'), k('e6', 'MAIL_KEY', 'encrypted', { target: ['preview'], gitBranch: 'next' })]
  const routes = {
    ...vercel,
    // The first team does not know this project.
    [`${api}/v2/teams`]: { teams: [{ id: 'team_0', slug: 'old', name: 'Old' }, { id: 'team_1', slug: 'ana', name: 'Ana' }] },
    [`${api}/v10/projects?limit=100&teamId=team_0`]: { projects: [] }, [`${api}/v7/deployments?limit=60&teamId=team_0`]: { deployments: [] },
    [`${api}/v10/projects/prj_1/env`]: { envs: list }, [`${api}/v10/projects/prj_1/env?teamId=team_0`]: refuse(404),
    [`${api}/v1/projects/prj_1/env/e1`]: open('DB_URL', 'from-vercel'), [`${api}/v1/projects/prj_1/env/e2`]: open('MAIL_KEY', 'mail-value'), [`${api}/v1/projects/prj_1/env/e4`]: open('LOCKED_KEY', 'still-locked', { decrypted: false }),
    [`${api}/v1/projects/prj_1/env/e5`]: open('SITE_NAME', 'Shop', { type: 'plain', decrypted: undefined }), [`${api}/v1/projects/prj_1/env/e6`]: open('MAIL_KEY', 'for-the-branch'),
  }
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const shop = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/ana/shop' }] } as App)
    const vc = await addConnection(vault, newId, { provider: 'vercel', secret: 'vc-token-value-1' })
    const seen: Seen[] = []
    const o = { fetch: fake(routes, seen) }
    await refresh(vault, vc, { now: NOW, ...o })
    const app = () => vault.get<Rec<App>>(shop)!
    const check = () => hostKeys(vault.data, app())[0]!
    assert.deepEqual([check().extra, check().hidden], [['DB_URL', 'HIDDEN_KEY', 'LOCKED_KEY', 'MAIL_KEY', 'SITE_NAME'], ['HIDDEN_KEY']])
    assert.ok(!seen.some((x) => x.url.includes('/v1/projects/')), 'values are only read when asked for')

    const before = check()
    assert.deepEqual((await copyFromHost(vault, newId, app(), before, o)).saved.sort(), ['DB_URL', 'MAIL_KEY', 'SITE_NAME'])
    const env = check().env!
    assert.deepEqual([env.name, env.hostId, env.url], ['production', vault.get<Connection>(vc)!.serviceId, 'https://shop.dev'])
    assert.deepEqual(Object.fromEntries((await readVariables(vault, env.id)).map((x) => [x.key, x.value])), { DB_URL: 'from-vercel', MAIL_KEY: 'mail-value', SITE_NAME: 'Shop' })
    assert.deepEqual([check().extra, check().same], [['HIDDEN_KEY', 'LOCKED_KEY'], ['DB_URL', 'MAIL_KEY', 'SITE_NAME']])
    assert.ok(seen.every((x) => x.auth === 'Bearer vc-token-value-1' && x.url.startsWith(`${api}/`)))
    assert.ok(!seen.some((x) => x.url.includes('/env/e6') || x.url.includes('/env/e3')))

    // Someone saved another value in the meantime. It stays.
    await setVariables(vault, env, [{ key: 'DB_URL', value: 'mine' }], { newId })
    assert.deepEqual(await copyFromHost(vault, newId, app(), before, o), { saved: [], differ: [] })
    assert.equal((await readVariables(vault, env.id)).find((x) => x.key === 'DB_URL')!.value, 'mine')

    // Production runs on another server, so the keys of Vercel get an environment of their own.
    await vault.patch<Environment>(env.id, { hostId: shop, name: 'api' })
    assert.equal(check().env, undefined)
    for (const x of vault.data.secrets) await deleteRecord(vault, x.id)
    assert.equal((await copyFromHost(vault, newId, app(), check(), o)).saved.length, 3)
    assert.deepEqual([check().env!.name, variables(vault.data, env.id).length], ['Vercel production', 0])
  } finally {
    await s.stop()
  }

  const nf = (values: unknown) => readValues('netlify', 't', 's1', ['A_KEY', 'B_KEY', 'C_KEY'], { fetch: fake({ 'https://api.netlify.com/api/v1/sites/s1/env': values }) })
  assert.deepEqual([...await nf([
    { key: 'A_KEY', values: [{ context: 'all', value: 'every' }, { context: 'production', value: 'live' }] }, { key: 'B_KEY', is_secret: true, values: [{ context: 'all', value: '****' }] },
    { key: 'C_KEY', values: [{ context: 'dev', value: 'dev' }] }, { key: 'D_KEY', values: [{ context: 'all', value: 'not asked' }] },
  ])], [['A_KEY', 'live']])
})

test('Sentry: open errors by project, from the region the data is in', async () => {
  const seen: Seen[] = []
  const r = await readAccount('sentry', 't', { now: NOW, fetch: fake({
    'https://sentry.io/api/0/organizations/': [{ slug: 'ana', name: 'Ana', links: { regionUrl: 'https://de.sentry.io' } }],
    'https://de.sentry.io/api/0/organizations/ana/projects/': [{ id: '1', slug: 'shop', name: 'shop', platform: 'node' }],
    'https://de.sentry.io/api/0/organizations/ana/issues/': [{ id: '9', title: 'TypeError', count: '12', userCount: 3, lastSeen: '2027-03-10T11:00:00Z', permalink: 'https://ana.sentry.io/issues/9/', project: { id: '1' } }],
  }, seen) })
  assert.deepEqual(r.projects[0]!.errors, { open: 1, events: 12, users: 3 })
  // A region address is only followed when it is one of Sentry's own.
  await assert.rejects(readAccount('sentry', 't', { fetch: fake({ 'https://sentry.io/api/0/organizations/?': [], 'https://sentry.io/api/0/organizations/': [{ slug: 'x', name: 'X', links: { regionUrl: 'https://evil.example' } }] }, seen) }))
  assert.ok(seen.every((s) => /^https:\/\/(de\.)?sentry\.io\//.test(s.url)))
})

test("AWS: the signature matches Amazon's published example, and costs are read with one request", async () => {
  const h = await signAws(
    { method: 'GET', url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }, body: '' },
    { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }, 'us-east-1', 'iam', Date.parse('2015-08-30T12:36:00Z'),
  )
  assert.match(h.authorization!, /Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7$/)
  const seen: Seen[] = []
  const group = (k: string, a: string) => ({ Keys: [k], Metrics: { UnblendedCost: { Amount: a } } })
  const r = await readAccount('aws', JSON.stringify({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 's3cr3t-part' }), { now: NOW, fetch: fake({ 'https://ce.us-east-1.amazonaws.com/': { ResultsByTime: [{ TimePeriod: { Start: '2027-02-01' }, Groups: [group('Amazon Simple Storage Service', '4.105'), group('AWS Lambda', '1.5'), group('Tax', '0')] }] } }, seen) })
  assert.deepEqual(r.costs[0]!.items, [{ name: 'Simple Storage Service', amount: 4.11 }, { name: 'Lambda', amount: 1.5 }])
  assert.equal(seen.filter((x) => x.url.startsWith('https://ce.')).length, 1)
  assert.deepEqual(JSON.parse(seen[0]!.body).TimePeriod, { Start: '2026-04-01', End: '2027-03-10' })
  assert.ok(!JSON.stringify(seen).includes('s3cr3t-part'))
  assert.equal(monthStart(Date.parse('2027-01-31T23:00:00Z'), 1), '2026-12-01')
})

test('a month with more refunds than charges costs nothing', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const id = await addConnection(vault, newId, { provider: 'aws', secret: JSON.stringify({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 's3cr3t-part' }) })
    const c = vault.get<Connection>(id)!
    const group = (k: string, a: string) => ({ Keys: [k], Metrics: { UnblendedCost: { Amount: a } } })
    const live = await refresh(vault, id, { now: NOW, fetch: fake({ 'https://ce.us-east-1.amazonaws.com/': { ResultsByTime: [{ TimePeriod: { Start: '2027-02-01' }, Groups: [group('Amazon Elastic Compute Cloud', '3.10'), group('Refund', '-90')] }] } }) })
    assert.deepEqual([live.costs[0]!.total, c.updatePrice], [-86.9, true])
    assert.deepEqual(vault.get<Service>(c.serviceId!)!.cost, { amount: 0, currency: 'USD', interval: 'usage' })
  } finally {
    await s.stop()
  }
})

test('connecting, refreshing, importing and real costs, end to end', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const shop = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/Ana/shop.git' }] } as App)
    const other = await vault.create({ kind: 'app', name: 'Other', slug: 'other', status: 'live', repos: [{ url: 'https://github.com/x/other' }] } as App)
    const price = await vault.create({ kind: 'service', name: 'Vercel', provider: 'vercel', category: 'hosting', appIds: [shop, other], cost: { amount: 20, currency: 'USD', interval: 'month' } } as Service)
    const gh = await addConnection(vault, newId, { provider: 'github', secret: 'gh-token-value-1' })
    const vc = await addConnection(vault, newId, { provider: 'vercel', secret: 'vc-token-value-1' })
    assert.equal(vault.get<Connection>(vc)!.serviceId, price, 'uses the service that is already there')
    assert.equal(vault.get<Connection>(vc)!.updatePrice, false, 'a price someone typed is not overwritten')
    assert.equal(vault.get<Connection>(gh)!.updatePrice, true)
    assert.ok(isDue(vault.data, vault.get<Connection>(gh)!))

    const now = NOW
    await refresh(vault, gh, { now, fetch: fake(github([repo('shop'), repo('blog')])) })
    await refresh(vault, vc, { now, fetch: fake(vercel) })
    assert.ok(!isDue(vault.data, vault.get<Connection>(gh)!, now + 1000) && isDue(vault.data, vault.get<Connection>(gh)!, now + 7 * 3600000))
    assert.deepEqual(liveRows(vault.data).map((r) => [r.name, r.app?.name]), [['shop', 'Shop'], ['blog', undefined], ['shop-web', 'Shop']])
    assert.deepEqual([appLive(vault.data, shop).state, appLive(vault.data, shop).urgentAlerts], ['failed', 1])
    assert.equal(liveAlerts(vault.data).length, 2)

    // GitHub's price follows the last full month. Vercel's stays, but the difference is pointed out.
    assert.deepEqual(vault.get<Service>(vault.get<Connection>(gh)!.serviceId!)!.cost, { amount: 4.25, currency: 'USD', interval: 'usage' })
    assert.equal(actuals(vault.data, now).find((a) => a.connection.id === vc)!.last!.total, 30.5)
    const titles = findIssues(vault.data, now).map((i) => i.title)
    for (const t of ['Shop: the last release failed', 'Shop: the build on main is broken', 'Shop: 1 serious security alert', 'Vercel charged $30.50 last month']) assert.ok(titles.includes(t), t)

    // $10.50 of $30.50 was used by the shop, and the rest is shared by both apps.
    const share = usageShares(vault.data, price, now)!.get(shop)!
    assert.ok(Math.abs(share - 10.5 / 30.5) < 1e-9)
    const r = costReport(vault.data)
    assert.ok(appMonthly(r, shop) > appMonthly(r, other))
    assert.ok(Math.abs(r.byApp.reduce((n, a) => n + a.monthly, 0) - r.monthly) < 1e-9, 'nothing is counted twice')
    assert.ok(Math.abs(moneyFlow(vault.data).links.reduce((n, l) => n + l.value, 0) - r.monthly) < 1e-9)

    // The repository without an app becomes one. Hiding and choosing are remembered.
    const blog = liveRows(vault.data).find((x) => x.name === 'blog')!
    const [made] = await importProjects(vault, newId, [blog])
    assert.deepEqual([vault.get<App>(made!)!.name, vault.get<App>(made!)!.repos], ['Blog', [{ url: 'https://github.com/ana/blog' }]])
    const web = () => liveRows(vault.data).find((x) => x.name === 'shop-web')!
    await linkProject(vault, newId, web(), null)
    assert.deepEqual([web().ignored, web().app], [true, undefined])
    await linkProject(vault, newId, web(), other)
    assert.equal(web().app!.name, 'Other')
    assert.deepEqual(vault.data.environments.map((e) => [e.appId, e.url, e.hostId]), [[other, 'https://shop.dev', price]])

    await saveDomains(vault, foundDomains(vault.data))
    assert.deepEqual(vault.data.domains.map((x) => [x.name, x.expiresOn, x.appIds]), [['shop.dev', '2027-09-01', [other]]])
    assert.equal(foundDomains(vault.data).length, 0)

    // A failed refresh keeps what was known, and a later good one clears the error.
    await refresh(vault, vc, { now: now + 5, fetch: fake({}) })
    const l = vault.data.live.find((x) => x.connectionId === vc)!
    assert.deepEqual([l.projects.length, l.at, !!l.error], [1, now, true])
    await refresh(vault, vc, { now: now + 9, fetch: fake(vercel) })
    assert.equal(vault.data.live.find((x) => x.connectionId === vc)!.error, undefined)

    // Refreshes are logged as such, keep no old versions, and the server never stores anything readable.
    assert.equal((await s.db.all("SELECT 1 FROM audit WHERE action = 'live.refreshed'")).length, 4)
    assert.equal((await s.db.all("SELECT 1 FROM revisions WHERE record_id LIKE 'live%'")).length, 0)
    const stored = JSON.stringify(await s.db.all('SELECT * FROM records'))
    for (const word of ['gh-token-value-1', 'left-pad', 'shop.dev', 'ana/blog']) assert.ok(!stored.includes(word))
    // An ordinary record cannot be turned into one without history.
    const app = vault.get<App>(shop)!
    await vault.commit([{ id: shop, put: { ...app, name: 'Shop 2' }, live: true }])
    assert.equal((await s.db.all('SELECT 1 FROM revisions WHERE record_id = ?', shop)).length, 1)
  } finally {
    await s.stop()
  }
})

const CF = 'https://api.cloudflare.com/client/v4'
const page = (result: unknown[], result_info = {}) => ({ success: true, errors: [], result, result_info })
const run = (o: { env?: string; stage?: string; status?: string; at?: string; message?: string; branch?: string }) => ({
  url: 'https://abc.shop.pages.dev', environment: o.env ?? 'production', created_on: o.at, latest_stage: { name: o.stage ?? 'deploy', status: o.status ?? 'success', started_on: o.at, ended_on: o.at },
  deployment_trigger: { type: 'github:push', metadata: { branch: o.branch ?? 'main', commit_message: o.message ?? 'Fix cart\n\nmore' } },
})
const cloudflare = (extra: Record<string, unknown> = {}) => ({
  [`${CF}/accounts?`]: page([{ id: 'acc1', name: 'Ana' }, { id: 'acc2', name: 'Client' }], { total_pages: 1 }),
  [`${CF}/accounts/acc1/pages/projects?page=1`]: page([{
    name: 'shop', subdomain: 'shop.pages.dev', domains: ['shop.pages.dev', 'shop.dev'], created_on: '2027-01-01T00:00:00Z', source: { type: 'github', config: { owner: 'ana', repo_name: 'shop' } },
    latest_deployment: run({ env: 'preview', stage: 'build', status: 'active', at: '2027-03-10T10:00:00Z', message: 'Try', branch: 'next' }), canonical_deployment: run({ at: '2027-03-09T10:00:00Z' }),
    deployment_configs: { production: { env_vars: { MAIL_KEY: { type: 'secret_text', value: '' }, SITE: { type: 'plain_text', value: 'a-value-that-must-not-be-kept' }, 'no name': {} } }, preview: { env_vars: { SITE: { type: 'plain_text', value: 'x' } } } },
  }], { total_pages: 2 }),
  [`${CF}/accounts/acc1/pages/projects?page=2`]: page([{ name: 'old', subdomain: 'old.pages.dev', domains: [], latest_deployment: run({ status: 'failure', stage: 'build', at: '2027-03-01T10:00:00Z' }), canonical_deployment: null }], { total_pages: 2 }),
  [`${CF}/accounts/acc1/workers/workers`]: page([{ name: 'api', updated_on: '2027-03-02T00:00:00Z', deployed_on: '2027-03-03T00:00:00Z', subdomain: { enabled: true, url: 'api.ana.workers.dev' } }, { name: 'draft', updated_on: '2027-03-02T00:00:00Z', deployed_on: null }], { total_pages: 1 }),
  [`${CF}/accounts/acc2/pages/projects`]: page([]), [`${CF}/accounts/acc2/workers/workers`]: refuse(403),
  [`${CF}/zones`]: page([{ name: 'shop.dev', account: { id: 'acc1' } }, { name: 'client.example', account: { id: 'acc2' } }, { name: 'stranger.example', account: { id: 'acc9' } }], { total_pages: 1 }),
  [`${CF}/accounts/acc1/registrar/registrations`]: page([{ domain_name: 'shop.dev', expires_at: '2027-09-01T00:00:00Z', auto_renew: true }], { cursor: '' }),
  ...extra,
})

test('Cloudflare: Pages, Workers and domains of every account, without the values', async () => {
  const seen: Seen[] = []
  const r = await readAccount('cloudflare', ' tok ', { now: NOW, fetch: fake(cloudflare(), seen) })
  assert.equal(r.account, 'Ana, Client')
  assert.deepEqual(r.projects.map((p) => [p.id, p.url, p.repo, p.deploy?.state]), [
    ['pages/acc1/shop', 'https://shop.dev', 'https://github.com/ana/shop', 'ok'], ['pages/acc1/old', 'https://old.pages.dev', undefined, 'failed'],
    ['worker/acc1/api', 'https://api.ana.workers.dev', undefined, 'ok'], ['worker/acc1/draft', undefined, undefined, undefined],
  ])
  assert.deepEqual(r.projects[0]!.keys, [{ name: 'MAIL_KEY', at: ['production'], hidden: true }, { name: 'SITE', at: ['production', 'preview'] }])
  assert.ok(!JSON.stringify(r).includes('must-not-be-kept'))
  assert.equal(r.projects[0]!.deploy!.title, 'Fix cart', 'a preview that is still being built is not the release')
  assert.deepEqual(r.events.filter((e) => e.projectId === 'pages/acc1/shop').map((e) => [e.state, e.preview]), [['running', true], ['ok', undefined]])
  assert.deepEqual(r.domains, [{ name: 'shop.dev', expiresOn: '2027-09-01', autoRenew: true, registrar: 'Cloudflare' }, { name: 'client.example' }], 'a domain of somebody else is left out')
  assert.deepEqual(r.notes, ['Workers could not be read. Give the token "Workers Scripts: Read".'])
  assert.ok(seen.every((s) => s.auth === 'Bearer tok' && s.url.startsWith(`${CF}/`)))

  const one = await readAccount('cloudflare', 'tok', { scope: 'client', now: NOW, fetch: fake(cloudflare()) })
  assert.deepEqual([one.account, one.projects, one.domains], ['Client', [], [{ name: 'client.example' }]])
  await assert.rejects(readAccount('cloudflare', 'tok', { scope: 'nobody', fetch: fake(cloudflare()) }), /no account called "nobody". It sees Ana, Client/)
  await assert.rejects(readAccount('cloudflare', 'tok', { fetch: fake({ [`${CF}/accounts`]: page([]) }) }), /Account Settings: Read/)
  // What Cloudflare really answers to something that is no token, and to one that was deleted.
  for (const [status, body] of [[400, '{"success":false,"errors":[{"code":6003,"message":"Invalid request headers"}]}'], [401, '{"success":false,"errors":[{"code":1000,"message":"Invalid API Token"}]}']] as const)
    await assert.rejects(readAccount('cloudflare', 'tok', { fetch: fake({ [`${CF}/accounts`]: refuse(status, body) }) }), /did not accept this token/)
})

/** Two Workers that know a lot. The values in here must never come out. */
const workers = (extra: Record<string, unknown> = {}) => cloudflare({
  [`${CF}/accounts?`]: page([{ id: 'acc1', name: 'Ana' }], { total_pages: 1 }),
  [`${CF}/accounts/acc1/pages/projects?page=1`]: page([]), [`${CF}/zones`]: page([]),
  [`${CF}/accounts/acc1/workers/workers`]: page([
    { id: 'w1', name: 'api', deployed_on: '2027-03-09T12:00:00Z', subdomain: { enabled: true, url: 'api.ana.workers.dev' }, references: { domains: [{ hostname: 'www.api.shop.dev' }, { hostname: 'api.shop.dev' }] } },
    { id: 'w2', name: 'mailer', deployed_on: '2027-03-01T12:00:00Z', subdomain: { enabled: false } },
  ], { total_pages: 1 }),
  [`${CF}/accounts/acc1/workers/scripts?`]: page([{ id: 'api', tag: 'tag-api' }, { id: 'mailer', tag: 'tag-mailer' }]),
  [`${CF}/accounts/acc1/workers/scripts/api/settings`]: { success: true, result: { bindings: [
    { type: 'plain_text', name: 'SITE', text: 'a-value-that-must-not-be-kept' }, { type: 'secret_text', name: 'MAIL_KEY', text: 'never-this-either' }, { type: 'json', name: 'LIMITS', json: { secret: 'nor-this-one' } },
    { type: 'd1', name: 'DB', database_id: 'db-1' }, { type: 'r2_bucket', name: 'FILES', bucket_name: 'receipts' }, { type: 'kv_namespace', name: 'CACHE', namespace_id: 'k1' }, { type: 'durable_object_namespace', name: 'ROOMS' }, { type: 'assets', name: 'ASSETS' },
  ] } },
  [`${CF}/accounts/acc1/workers/scripts/mailer/settings`]: { success: true, result: { bindings: [] } },
  [`${CF}/accounts/acc1/workers/scripts/api/deployments`]: { success: true, result: { deployments: [
    { created_on: '2027-03-09T12:00:00Z', source: 'wrangler', author_email: 'ana@example.com', annotations: { 'workers/triggered_by': 'secret' } },
    { created_on: '2027-03-08T10:03:00Z', source: 'api', annotations: { 'workers/triggered_by': 'deployment' } },
    { created_on: '2027-03-07T10:00:00Z', source: 'wrangler', annotations: { 'workers/message': 'Faster search\n\nmore', 'workers/triggered_by': 'deployment' } },
  ] } },
  [`${CF}/accounts/acc1/workers/scripts/mailer/deployments`]: { success: true, result: { deployments: [{ created_on: '2027-03-01T12:00:00Z', annotations: null }] } },
  [`${CF}/accounts/acc1/builds/workers/tag-api/builds`]: page([
    { build_outcome: 'fail', status: 'stopped', created_on: '2027-03-10T10:00:00Z', stopped_on: '2027-03-10T10:02:00Z', build_trigger_metadata: { branch: 'main', commit_message: 'Break it' }, trigger: { branch_includes: ['main'] } },
    { build_outcome: 'success', status: 'stopped', created_on: '2027-03-10T11:00:00Z', stopped_on: '2027-03-10T11:02:00Z', build_trigger_metadata: { branch: 'try', commit_message: 'Try' }, trigger: { branch_includes: ['main'] } },
    { build_outcome: 'success', status: 'stopped', created_on: '2027-03-08T10:00:00Z', stopped_on: '2027-03-08T10:03:30Z', build_trigger_metadata: { branch: 'main', commit_message: 'Add cart' }, trigger: { branch_includes: ['main'] } },
  ]),
  [`${CF}/accounts/acc1/builds/workers/tag-mailer/builds`]: page([]),
  [`${CF}/accounts/acc1/d1/database`]: page([{ uuid: 'db-1', name: 'shop', file_size: 12_400_000 }]),
  [`${CF}/graphql`]: { data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{ sum: { requests: 9000, errors: 600 }, dimensions: { scriptName: 'api' } }, { sum: { requests: 1000, errors: 0 }, dimensions: { scriptName: 'api' } }, { sum: { requests: 5, errors: 5 }, dimensions: { scriptName: 'other' } }] }] } }, errors: null },
  [`${CF}/accounts/acc1/subscriptions`]: page([
    { price: 5, currency: 'USD', frequency: 'monthly', state: 'Paid', current_period_start: '2027-02-20T00:00:00Z', rate_plan: { public_name: 'Workers Paid' } },
    { price: 240, currency: 'USD', frequency: 'yearly', state: 'Paid', current_period_start: '2026-08-01T00:00:00Z', rate_plan: { public_name: 'Pro' }, zone: { name: 'shop.dev' } },
    { price: 0, currency: 'USD', frequency: 'monthly', state: 'Paid', rate_plan: { public_name: 'Free plan' } }, { price: 99, currency: 'USD', frequency: 'monthly', state: 'Cancelled', rate_plan: { public_name: 'Old' } },
  ]),
  ...extra,
})

test('Cloudflare: a Worker with its keys, its databases, failed builds, requests and what the plans cost', async () => {
  const seen: Seen[] = []
  const r = await readAccount('cloudflare', 'tok', { now: NOW, fetch: fake(workers(), seen) })
  const [api, mailer] = r.projects as [LiveProject, LiveProject]
  assert.deepEqual([api.url, api.domains], ['https://api.shop.dev', ['api.shop.dev', 'www.api.shop.dev']])
  assert.equal(api.description, 'Cloudflare Worker with the D1 database shop (12 MB), the R2 storage receipts, a KV store and Durable Objects')
  assert.deepEqual(api.keys, [{ name: 'LIMITS', at: ['production'] }, { name: 'MAIL_KEY', at: ['production'], hidden: true }, { name: 'SITE', at: ['production'] }])
  for (const word of ['must-not-be-kept', 'never-this', 'nor-this', 'ana@example.com']) assert.ok(!JSON.stringify(r).includes(word), word)
  // The newest build failed, and the older version is still online.
  assert.deepEqual([api.deploy!.state, api.deploy!.title, api.deploy!.branch], ['failed', 'Break it', 'main'])
  assert.deepEqual(r.events.filter((e) => e.projectId === api.id).map((e) => [e.title, e.state, e.preview]), [
    ['Try', 'ok', true], ['Break it', 'failed', undefined], ['A secret was changed', 'ok', undefined], ['Add cart', 'ok', undefined], ['Faster search', 'ok', undefined],
  ], 'what a build put online is there once')
  assert.deepEqual([api.traffic, mailer.traffic], [{ requests: 10000, failed: 600, days: 7 }, { requests: 0, failed: 0, days: 7 }])
  assert.deepEqual([mailer.url, mailer.description, mailer.keys, mailer.deploy?.title], [undefined, 'Cloudflare Worker', [], 'New version of the Worker'])
  assert.equal(r.plan, 'Workers Paid, Pro for shop.dev')
  const month = r.costs.find((x) => x.month === new Date(NOW).toISOString().slice(0, 7))!
  assert.equal(month.total, 25, 'a year counts with a twelfth')
  assert.deepEqual(r.notes, [])
  const asked = JSON.parse(seen.find((s) => s.url.endsWith('/graphql'))!.body!) as { variables: { account: string; from: string; to: string } }
  assert.deepEqual([asked.variables.account, Date.parse(asked.variables.to) - Date.parse(asked.variables.from)], ['acc1', 7 * 86400000])

  // Only the Workers of an app are worth more questions.
  const some: Seen[] = []
  await readAccount('cloudflare', 'tok', { now: NOW, fetch: fake(workers(), some), mine: (p) => p.name === 'api' })
  assert.ok(some.some((s) => s.url.includes('/scripts/api/settings')) && !some.some((s) => s.url.includes('/scripts/mailer/')))
})

test('Cloudflare: a token from before still works, and it is said once what it may not see', async () => {
  const r = await readAccount('cloudflare', 'tok', { now: NOW, fetch: fake(workers({
    [`${CF}/accounts/acc1/builds/workers/`]: refuse(403), [`${CF}/accounts/acc1/builds/workers/tag-api/builds`]: refuse(403), [`${CF}/accounts/acc1/builds/workers/tag-mailer/builds`]: refuse(403), [`${CF}/accounts/acc1/d1/database`]: refuse(403), [`${CF}/accounts/acc1/subscriptions`]: refuse(403),
    [`${CF}/graphql`]: { data: null, errors: [{ message: 'not authorized for that account', extensions: { code: 'authz' } }] },
  })) })
  const api = r.projects[0]!
  assert.deepEqual([api.deploy?.state, api.deploy?.title, api.traffic], ['ok', 'A secret was changed', undefined])
  assert.match(api.description!, /with a D1 database, the R2 storage/)
  assert.deepEqual([r.plan, r.costs], [undefined, []])
  assert.equal(r.notes.length, 1)
  for (const name of ['D1', 'Account Analytics', 'Billing', 'Workers Builds Configuration']) assert.ok(r.notes[0]!.includes(`"${name}: Read"`), name)
  // A token of an account and not of a person gets no answer about builds, whatever it may do. Saying so would help nobody.
  const own = await readAccount('cloudflare', 'tok', { now: NOW, fetch: fake(workers({ [`${CF}/accounts/acc1/builds/workers/tag-api/builds`]: refuse(401), [`${CF}/accounts/acc1/builds/workers/tag-mailer/builds`]: refuse(401) })) })
  assert.deepEqual(own.notes, [])
})

const SB = 'https://api.supabase.com/v1'
test('Supabase: a free database that was paused is said, and it is a part of an app', async () => {
  const routes = {
    [`${SB}/organizations`]: [{ id: 'old-id', slug: 'ana-org', name: 'Ana' }, { id: 'x', slug: 'client-org', name: 'Client' }],
    [`${SB}/organizations/ana-org`]: { id: 'old-id', name: 'Ana', plan: 'free' }, [`${SB}/organizations/client-org`]: refuse(403),
    [`${SB}/projects`]: [
      { ref: 'abcdefghijklmnopqrst', id: 'abcdefghijklmnopqrst', name: 'Shop', organization_slug: 'ana-org', region: 'eu-west-1', status: 'INACTIVE' },
      { ref: 'bbcdefghijklmnopqrst', id: 'bbcdefghijklmnopqrst', name: 'Blog', organization_slug: 'client-org', region: 'us-east-1', status: 'ACTIVE_UNHEALTHY' },
    ],
  }
  const r = await readAccount('supabase', 'tok', { now: NOW, fetch: fake(routes) })
  assert.deepEqual([r.account, r.plan], ['Ana, Client', 'Free'])
  assert.deepEqual(r.projects.map((p) => [p.name, p.paused, p.description]), [['Shop', true, 'Database in eu-west-1'], ['Blog', undefined, 'Database in us-east-1. It has problems.']])
  assert.deepEqual((await readAccount('supabase', 'tok', { scope: 'Client', fetch: fake(routes) })).projects.map((p) => p.name), ['Blog'])
  await assert.rejects(readAccount('supabase', 'tok', { fetch: fake({ [SB]: refuse(401, '{"message":"JWT could not be decoded"}') }) }), /did not accept this token/)
})

const RN = 'https://api.render.com/v1'
test('Render: services, releases and names of variables, page by page', async () => {
  const service = (n: number, extra = {}) => ({ cursor: `c${n}`, service: { id: `srv-${n}`, name: `s${n}`, type: 'web_service', ownerId: 'tea-1', dashboardUrl: `https://dashboard.render.com/web/srv-${n}`, updatedAt: '2027-03-01T00:00:00Z', suspended: 'not_suspended', serviceDetails: { url: `https://s${n}.onrender.com`, plan: 'free' }, ...extra } })
  const routes = {
    [`${RN}/owners`]: [{ cursor: 'a', owner: { id: 'tea-1', name: 'Ana', email: 'a@mail.example' } }],
    [`${RN}/services?includePreviews=false&limit=100`]: Array.from({ length: 100 }, (_, i) => service(i, i ? {} : { repo: 'https://github.com/ana/shop', suspended: 'suspended' })),
    [`${RN}/services?includePreviews=false&limit=100&cursor=c99`]: [service(100), service(101, { ownerId: 'tea-9' })],
    [`${RN}/services/srv-0/deploys`]: [{ deploy: { id: 'd2', status: 'build_failed', commit: { message: 'Break it' }, createdAt: '2027-03-09T00:00:00Z' } }, { deploy: { id: 'd1', status: 'live', createdAt: '2027-03-08T00:00:00Z' } }],
    [`${RN}/services/srv-0/env-vars`]: [{ cursor: 'x', envVar: { key: 'MAIL_KEY', value: 'a-value-that-must-not-be-kept' } }],
  }
  const seen: Seen[] = []
  const r = await readAccount('render', 'tok', { now: NOW, fetch: fake(routes, seen), mine: (p) => p.id === 'srv-0' })
  assert.deepEqual([r.account, r.projects.length], ['Ana', 101], 'without the one of another workspace')
  const p = r.projects[0]!
  assert.deepEqual([p.repo, p.paused, p.deploy?.state, p.deploy?.title, p.keys, p.description], ['https://github.com/ana/shop', true, 'failed', 'Break it', [{ name: 'MAIL_KEY', at: ['production'] }], 'Web service, free plan'])
  assert.ok(!JSON.stringify(r).includes('must-not-be-kept'))
  assert.deepEqual(r.events.map((e) => e.state), ['failed', 'ok'])
  assert.equal(seen.length, 5, 'only what belongs to an app is asked about')
})

test('Railway: projects, releases of each service, addresses and names of variables, without any value', async () => {
  const list = (items: unknown[], next?: string) => ({ edges: items.map((node) => ({ node })), pageInfo: { hasNextPage: !!next, endCursor: next ?? null } })
  const project = (id: string, extra = {}) => ({ id, name: id, description: null, updatedAt: '2027-03-01T00:00:00Z', primaryEnvironmentId: null, environments: list([{ id: `${id}-pr`, name: 'pr-4', isEphemeral: true }, { id: `${id}-dev`, name: 'dev', isEphemeral: false }, { id: `${id}-prod`, name: 'production', isEphemeral: false }]), ...extra })
  const release = (status: string, day: string, message?: unknown, name = 'web') => ({ status, createdAt: `2027-03-0${day}T00:00:00Z`, meta: message === undefined ? null : { commitMessage: message, other: 'not-kept' }, service: { name } })
  const service = (serviceName: string, extra = {}) => ({ serviceName, source: { repo: null }, domains: { customDomains: [], serviceDomains: [] }, latestDeployment: null, ...extra })
  const asked: { query: string; variables: Record<string, string | null> }[] = []
  const answers = (o: { first?: unknown; keys?: unknown } = {}) => (async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://backboard.railway.com/graphql/v2')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer a-made-up-token')
    const q = JSON.parse(String(init.body)) as (typeof asked)[number]
    asked.push(q)
    assert.ok(q.query.startsWith('query') && !/mutation/.test(q.query), 'it only reads')
    if (q.query.includes('apiToken')) return Response.json(o.first ?? { data: { apiToken: { workspaces: [{ id: 'w1', name: 'Ana' }, { id: 'w2', name: 'Client' }] } } })
    if (q.query.includes('plan')) return Response.json(q.variables.workspace === 'w1' ? { data: { workspace: { plan: 'PRO' } } } : { errors: [{ message: 'Not Authorized' }], data: null })
    if (q.query.includes('projects(')) return Response.json({ data: { projects: q.variables.workspace === 'w2' ? list([]) : q.variables.after ? list([project('blog', { primaryEnvironmentId: 'blog-dev' })]) : list([project('shop', { description: 'A shop' }), project('empty', { environments: list([]) })], 'two') } })
    if (q.query.includes('variables(')) return Response.json(o.keys ?? { data: { environment: { variables: q.variables.after ? list([{ name: 'MAIL_KEY', isSealed: true }]) : list([{ name: 'RAILWAY_TOKEN', isSealed: false }, { name: 'DATABASE_URL', isSealed: false }], 'more') } } })
    return Response.json({ data: q.variables.project === 'blog' ? { environment: { serviceInstances: list([service('site', { latestDeployment: release('SUCCESS', '2', 42) })]) }, deployments: list([release('REMOVED', '1', 'Start\n\nmore', 'site')]) } : {
      environment: { serviceInstances: list([
        service('web', { source: { repo: 'ana/shop' }, domains: { customDomains: [{ domain: 'Shop.example' }], serviceDomains: [{ domain: 'shop.up.railway.app' }] }, latestDeployment: release('SUCCESS', '9', 'Add a cart') }),
        service('worker', { source: { repo: 'https://evil.example/x' }, latestDeployment: release('CRASHED', '8', 'Send mails') }), service('Postgres')]) },
      deployments: list([release('SUCCESS', '9', 'Add a cart'), release('CRASHED', '8', 'Send mails', 'worker'), release('BUILDING', '9')]),
    } })
  }) as typeof fetch
  const r = await readAccount('railway', 'a-made-up-token', { now: NOW, fetch: answers(), mine: (p) => p.name !== 'empty' })
  assert.deepEqual([r.account, r.plan, r.notes], ['Ana, Client', 'Pro', ['The plan could not be read.']])
  const [shop, none, blog] = r.projects
  assert.deepEqual([shop!.repo, shop!.url, shop!.domains, shop!.description], ['https://github.com/ana/shop', 'https://shop.example', ['shop.example', 'shop.up.railway.app'], 'A shop. 3 services: web, worker, Postgres'])
  assert.deepEqual([shop!.deploy?.state, shop!.deploy?.title], ['failed', 'worker: Send mails'], 'what is broken counts more than what is new')
  assert.deepEqual(shop!.keys, [{ name: 'DATABASE_URL', at: ['production'] }, { name: 'MAIL_KEY', at: ['production'], hidden: true }])
  assert.deepEqual([none!.deploy, none!.keys], [undefined, undefined])
  assert.deepEqual([blog!.deploy?.state, blog!.deploy?.title], ['ok', undefined])
  assert.deepEqual(r.events.map((e) => [e.state, e.title]).sort(), [['failed', 'worker: Send mails'], ['ok', 'Start'], ['ok', 'web: Add a cart'], ['running', 'web']])
  assert.ok(asked.some((q) => q.variables.environment === 'shop-prod') && asked.some((q) => q.variables.environment === 'blog-dev') && !asked.some((q) => q.variables.environment === 'shop-dev'))
  assert.ok(!JSON.stringify(r).includes('not-kept'))

  await assert.rejects(readAccount('railway', 'a-made-up-token', { now: NOW, scope: 'Nobody', fetch: answers() }), /no workspace called "Nobody". It sees Ana, Client/)
  await assert.rejects(readAccount('railway', 'a-made-up-token', { now: NOW, fetch: answers({ first: { errors: [{ message: 'Not Authorized' }], data: null } }) }), /The token of a project does not work here/)
  const closed = await readAccount('railway', 'a-made-up-token', { now: NOW, scope: 'ana', fetch: answers({ keys: { errors: [{ message: 'Problem with a-made-up-token' }], data: null } }) })
  assert.deepEqual([closed.account, closed.notes, closed.projects[0]!.keys], ['Ana', ['The names of some variables could not be read.'], undefined])
})

const NE = 'https://console.neon.tech/api/v2'
test('Neon: the databases of each organization, how big they are and when they were used', async () => {
  const db = (n: number, extra = {}) => ({ id: `db-${n}`, name: `d${n}`, region_id: 'aws-eu-central-1', pg_version: 17, updated_at: '2027-03-01T00:00:00Z', ...extra })
  const routes = {
    [`${NE}/users/me/organizations`]: { organizations: [{ id: 'org-a', name: 'Ana', plan: 'launch' }, { id: 'org-b', name: 'Client', plan: 'free' }] },
    [`${NE}/projects?org_id=org-a&limit=100`]: { projects: Array.from({ length: 100 }, (_, i) => db(i, i ? {} : { synthetic_storage_size: 120e6, compute_last_active_at: '2027-03-08T00:00:00Z' })), pagination: { cursor: 'p 2' } },
    [`${NE}/projects?org_id=org-a&limit=100&cursor=p%202`]: { projects: [db(100, { region_id: undefined, pg_version: undefined })], pagination: { cursor: 'end' } },
    [`${NE}/projects?org_id=org-b&limit=100`]: { projects: [] },
  }
  const seen: Seen[] = []
  const r = await readAccount('neon', 'tok', { now: NOW, fetch: fake(routes, seen) })
  assert.deepEqual([r.account, r.plan, r.projects.length, r.notes], ['Ana, Client', 'Launch, Free', 101, []])
  assert.deepEqual([r.projects[0]!.description, r.projects[0]!.part, r.projects[0]!.updatedAt], ['Postgres 17 in eu-central-1, 120 MB', true, Date.parse('2027-03-08T00:00:00Z')])
  assert.equal(r.projects[100]!.description, 'Database')
  assert.equal(seen.length, 4)
  assert.equal((await readAccount('neon', 'tok', { now: NOW, scope: 'client', fetch: fake(routes) })).account, 'Client')
  await assert.rejects(readAccount('neon', 'tok', { now: NOW, fetch: fake({ [`${NE}/users/me/organizations`]: refuse(401) }) }), /did not accept this token/)
})

const FL = 'https://api.machines.dev/v1'
test('Fly.io: apps of the organization of the token, releases, addresses and names of secrets', async () => {
  const image = (app: string, id: string) => `registry.fly.io/${app}:deployment-${id}`
  const machine = (app: string, extra = {}) => ({ id: 'm1', app_name: app, name: 'x', state: 'started', region: 'ams', updated_at: '2027-03-09T10:00:00Z', config: { image: image(app, '01ARZ3NDEKTSV4RRFFQ69G5FAV'), metadata: { fly_release_version: '12' } }, ...extra })
  const routes = {
    [`${FL}/tokens/current`]: { tokens: [{ token_id: 't', org_slug: 'ana-shop', organization: 'Ana Shop', user: 'abc1234' }, { token_id: 'u', org_slug: 'ana-shop', organization: 'Ana Shop' }] },
    [`${FL}/apps?org_slug=ana-shop`]: { total_apps: 5, apps: [{ name: 'shop-prod', machine_count: 2, status: 'deployed' }, { name: 'shop-db', machine_count: 1 }, { name: 'worker', machine_count: 1 }, { name: 'new-one', machine_count: 0, status: 'pending' }, { name: 'other', machine_count: 1 }] },
    [`${FL}/orgs/ana-shop/machines?limit=1000`]: { next_cursor: 'two', machines: [machine('shop-prod'), machine('shop-prod', { region: 'iad', state: 'stopped' }), machine('shop-prod', { region: 'sin', state: 'destroyed' }), machine('shop-db', { config: { image: 'registry-1.docker.io/flyio/postgres-flex:17' } })] },
    [`${FL}/orgs/ana-shop/machines?limit=1000&cursor=two`]: { machines: [machine('worker', { state: 'failed', config: { image: 'registry.fly.io/worker:latest' } }), machine('other', { state: 'stopped' })] },
    [`${FL}/apps/shop-prod/certificates`]: { total_count: 2, certificates: [{ hostname: '*.shop.example', status: 'Ready' }, { hostname: 'Shop.example', status: 'Ready' }] },
    [`${FL}/apps/shop-prod/secrets`]: { secrets: [{ name: 'MAIL_KEY', digest: 'abc' }] },
    [`${FL}/apps/shop-prod/machines`]: [{ id: 'm1', config: { services: [{ internal_port: 80 }], env: { PORT: '80', FLY_PROCESS_GROUP: 'app', SITE: 'a-value-that-must-not-be-kept' } } }],
    [`${FL}/apps/worker/certificates`]: { total_count: 0, certificates: null },
    [`${FL}/apps/worker/secrets`]: { secrets: [] },
    [`${FL}/apps/worker/machines`]: [{ id: 'm1', config: { env: {} } }],
  }
  const seen: Seen[] = []
  const r = await readAccount('fly', ' FlyV1 fm2_made,fm2_up\n', { now: NOW, fetch: fake(routes, seen), mine: (p) => p.name === 'shop-prod' || p.name === 'worker' })
  assert.deepEqual([r.account, r.notes], ['Ana Shop', []])
  const at = Date.parse('2016-07-30T23:54:10.259Z') // What the time in that id stands for.
  assert.deepEqual(r.projects.map((p) => [p.name, p.url, p.part, p.description, p.deploy && [p.deploy.state, p.deploy.at, p.deploy.title]]), [
    ['shop-prod', 'https://shop.example', undefined, '2 machines, 1 running, in ams, iad', ['ok', at, 'Release 12']],
    ['shop-db', undefined, true, '1 machine, 1 running, in ams', undefined],
    ['worker', undefined, undefined, '1 machine, asleep, in ams', ['failed', 0, undefined]],
    ['new-one', 'https://new-one.fly.dev', undefined, '0 machines', undefined],
    ['other', 'https://other.fly.dev', undefined, '1 machine, asleep, in ams', ['ok', at, 'Release 12']],
  ])
  assert.deepEqual(r.projects[0]!.domains, ['*.shop.example', 'shop.example'])
  assert.deepEqual(r.projects[0]!.keys, [{ name: 'MAIL_KEY', at: ['production'], hidden: true }, { name: 'PORT', at: ['production'] }, { name: 'SITE', at: ['production'] }])
  assert.deepEqual(r.projects.map((p) => p.paused), [undefined, undefined, undefined, undefined, undefined], 'machines that sleep are no problem')
  assert.deepEqual(r.events.map((e) => e.projectId), ['shop-prod', 'other'], 'a release without a time is no event')
  assert.ok(!JSON.stringify(r).includes('must-not-be-kept'))
  assert.ok(seen.every((s) => s.auth === 'Bearer FlyV1 fm2_made,fm2_up' && !s.url.includes('show_secrets')))
  assert.equal(seen.length, 10, 'only what belongs to an app is asked about')
  seen.length = 0
  await readAccount('fly', 'fm2_made', { now: NOW, fetch: fake(routes, seen), mine: () => false })
  assert.equal(seen[0]!.auth, 'Bearer FlyV1 fm2_made', 'the word in front was left out')
  // What a real account got for all machines together: a fault at Fly.io. Each app is asked instead.
  const broken = {
    ...routes, [`${FL}/orgs/ana-shop/machines?limit=1000`]: new Response('{"error":"misfired replay: \\"\\""}', { status: 400 }),
    [`${FL}/apps/shop-prod/machines`]: [machine('shop-prod'), machine('shop-prod', { region: 'iad', state: 'stopped' })], [`${FL}/apps/shop-db/machines`]: [machine('shop-db', { config: { image: 'registry-1.docker.io/flyio/postgres-flex:17' } })],
    [`${FL}/apps/worker/machines`]: [machine('worker', { state: 'failed', config: { image: 'registry.fly.io/worker:latest' } })], [`${FL}/apps/other/machines`]: [machine('other', { state: 'stopped' })],
  }
  seen.length = 0
  const each = await readAccount('fly', 'fm2_made', { now: NOW, fetch: fake(broken, seen), mine: () => false })
  const short = (list: typeof r.projects) => list.map((p) => [p.name, p.part, p.description, p.deploy])
  assert.deepEqual([short(each.projects), each.notes], [short(r.projects), []])
  assert.ok(!seen.some((s) => s.url.includes('/apps/new-one/')), 'an app without machines is not asked')
  const some = await readAccount('fly', 'fm2_made', { now: NOW, fetch: fake({ ...broken, [`${FL}/apps/other/machines`]: new Response('{}', { status: 500 }) }), mine: () => false })
  assert.deepEqual([some.projects.at(-1)!.description, some.notes], ['1 machine', ['Some machines could not be read.']])
  await assert.rejects(readAccount('fly', 'x', { fetch: fake({ [`${FL}/tokens/current`]: { tokens: [] } }) }), /no Fly.io organization/)
  await assert.rejects(readAccount('fly', 'x', { fetch: fake({ [`${FL}/tokens/current`]: new Response('{"error":"Authenticate: token validation error"}', { status: 401 }) }) }), /Fly.io did not accept this token/)
  assert.ok(looksRight('fly', 'FlyV1 fm2_a-made-up-token-of-fly') && !looksRight('fly', 'see my notes'))
})

const GL = 'https://gitlab.com/api/v4'
test('GitLab: pipelines, open merge requests and who can see the code', async () => {
  const project = (id: number, name: string, extra = {}) => ({ id, name, path_with_namespace: `ana/${name}`, web_url: `https://gitlab.com/ana/${name}`, last_activity_at: '2027-03-09T10:00:00Z', default_branch: 'main', open_issues_count: 3, visibility: 'private', ...extra })
  const routes = {
    [`${GL}/user`]: { username: 'ana' },
    [`${GL}/projects?membership=true`]: [project(1, 'shop'), project(2, 'blog', { visibility: 'public', default_branch: null })],
    [`${GL}/groups/team%2Fweb/projects?include_subgroups=true`]: [project(1, 'shop')],
    [`${GL}/projects/1/repository/commits/main`]: { title: 'Fix cart', committed_date: '2027-03-09T10:00:00Z', web_url: 'https://gitlab.com/ana/shop/-/commit/1', last_pipeline: { status: 'failed', web_url: 'https://gitlab.com/ana/shop/-/pipelines/7', updated_at: '2027-03-09T10:05:00Z' } },
    [`${GL}/projects/1/merge_requests`]: new Response('[{"title":"x"}]', { headers: { 'x-total': '4' } }),
  }
  const seen: Seen[] = []
  const r = await readAccount('gitlab', 'tok', { now: NOW, fetch: fake(routes, seen) })
  assert.deepEqual([r.account, r.notes, r.projects.map((p) => [p.name, p.private, p.pulls, p.issues, p.check?.state, p.repo])], ['ana', [], [['shop', true, 4, 3, 'failed', 'https://gitlab.com/ana/shop'], ['blog', false, undefined, 3, undefined, 'https://gitlab.com/ana/blog']]])
  assert.deepEqual(r.events.map((e) => [e.type, e.state, e.title]), [['push', 'failed', 'Fix cart']])
  assert.ok(seen.every((s) => s.auth === 'Bearer tok' && s.url.startsWith(`${GL}/`)))
  assert.deepEqual((await readAccount('gitlab', 'tok', { scope: 'team/web', now: NOW, fetch: fake(routes) })).projects.map((p) => p.name), ['shop'])
})

/** Whether the browser lets the web page ask this. Only a whole address, a host, or what is below an address that ends with a slash. */
const mayAsk = (url: string) => CONNECTOR_HOSTS.some((h) => (h.endsWith('/') ? url.startsWith(h) : new URL(h).pathname === '/' ? new URL(url).origin === h : url.split('?')[0] === h))
const OA = 'https://api.openai.com/v1/organization'
test('OpenAI: a year of costs by model and by project, from an admin key only', async () => {
  const sec = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000
  const cost = (value: number | string, line_item: string | null, project_id: string | null) => ({ amount: { value, currency: 'usd' }, line_item, project_id })
  const routes = {
    [OA]: { object: 'organization', id: 'org-1', title: 'Ana Labs', name: 'ana-labs' },
    [`${OA}/costs`]: { data: [
      { start_time: sec('2027-02-03'), results: [cost(1.5, 'model-big, input_tokens', 'proj_shop'), cost('2.25', 'model-big, output_tokens', 'proj_shop'), cost(0.25, 'web search', 'proj_old')] }], has_more: true, next_page: 'page 2' },
    [`${OA}/costs?start_time=${sec('2026-04-01')}&bucket_width=1d&limit=180&group_by=project_id&group_by=line_item&page=page%202`]: { data: [{ start_time: sec('2027-03-01'), results: [cost(0.5, null, null)] }, { start_time: sec('2027-03-02'), results: [] }], has_more: false, next_page: null },
    [`${OA}/projects`]: { data: [{ id: 'proj_shop', name: 'Shop', status: 'active' }, { id: 'proj_old', name: 'Old', status: 'archived' }, { id: 'proj_gone', name: 'Gone', status: 'archived' }], has_more: false, last_id: 'proj_gone' },
  }
  const seen: Seen[] = []
  const r = await readAccount('openai', 'sk-admin-made-up-for-this-test', { now: NOW, fetch: fake(routes, seen) })
  assert.deepEqual([r.account, r.notes], ['Ana Labs', []])
  assert.deepEqual(r.costs, [
    { month: '2027-02', currency: 'USD', total: 4, items: [{ name: 'model-big', amount: 3.75 }, { name: 'web search', amount: 0.25 }], projects: [{ id: 'proj_shop', amount: 3.75 }, { id: 'proj_old', amount: 0.25 }] },
    { month: '2027-03', currency: 'USD', total: 0.5, items: [{ name: 'Other', amount: 0.5 }], projects: [] },
  ])
  // One that is archived is only worth a line when it cost something.
  assert.deepEqual(r.projects.map((p) => [p.id, p.name, p.part]), [['proj_shop', 'Shop', true], ['proj_old', 'Old', true]])
  // The next time only the newest months are asked for, and the others stay.
  const older = { month: '2026-11', currency: 'USD', total: 9, items: [], projects: [] }
  const before = { kind: 'live' as const, connectionId: 'c', at: NOW, ...r, costs: [older, ...r.costs] }
  const again: Seen[] = []
  const next = await readAccount('openai', 'sk-admin-made-up-for-this-test', { now: NOW, fetch: fake(routes, again), before })
  assert.ok(again.some((x) => x.url.startsWith(`${OA}/costs?start_time=${sec('2027-02-01')}&`)))
  assert.deepEqual(next.costs.map((m) => m.month), ['2026-11', '2027-02', '2027-03'])
  // The costs of another organization do not belong to this one.
  assert.deepEqual((await readAccount('openai', 'sk-admin-made-up-for-this-test', { now: NOW, fetch: fake(routes), before: { ...before, account: 'Somebody else' } })).costs.map((m) => m.month), ['2027-02', '2027-03'])
  // A normal key is refused before it is sent anywhere.
  const none: Seen[] = []
  await assert.rejects(readAccount('openai', 'sk-proj-made-up-for-this-test', { now: NOW, fetch: fake(routes, none) }), /This is a normal key.*sk-admin-/)
  assert.equal(none.length, 0)
  assert.ok([...seen, ...again].every((x) => mayAsk(x.url)))
  // The pages that take texts and files are closed for the web page.
  assert.ok(!mayAsk('https://api.openai.com/v1/files') && !mayAsk('https://openrouter.ai/api/v1/chat/completions') && !mayAsk('https://api.elevenlabs.io/v1/voices/add'))
  await assert.rejects(readAccount('openai', 'sk-admin-made-up-for-this-test', { now: NOW, fetch: fake({ [OA]: refuse(403) }) }), /OpenAI did not allow this.*admin key/)
  await assert.rejects(readAccount('openai', 'sk-admin-made-up-for-this-test', { now: NOW, fetch: fake({ [OA]: refuse(401) }) }), /did not accept this token/)
})

test('Anthropic: costs month by month, in cents, by workspace', async () => {
  const api = 'https://api.anthropic.com/v1/organizations'
  const seen: { url: URL; headers: Headers }[] = []
  const row = (workspace_id: string | null, model: string | null, amount: string) => ({ group: { workspace_id, model }, cost: { currency: 'USD', amount } })
  const answers = (o: { oldest?: string; me?: Response } = {}) => (async (at: string, init: RequestInit = {}) => {
    const url = new URL(at)
    seen.push({ url, headers: new Headers(init.headers) })
    if (at === `${api}/me`) return o.me ?? Response.json({ id: 'org_1', name: 'Ana Labs', type: 'organization' })
    if (at.startsWith(`${api}/workspaces?`)) return Response.json({ data: [{ id: 'wrkspc_shop', name: 'Shop', archived_at: null }, { id: 'wrkspc_old', name: 'Old', archived_at: '2026-01-01T00:00:00Z' }], has_more: false, last_id: 'wrkspc_old' })
    const month = url.searchParams.get('starting_at')!.slice(0, 7)
    if (month < (o.oldest ?? '2026-12')) return refuse(400)
    if (month === '2027-02') return url.searchParams.get('page') ? Response.json({ data: [row(null, null, '25')], has_more: false, next_page: null }) : Response.json({ data: [row('wrkspc_shop', 'claude-big', '1250.400000')], has_more: true, next_page: 'page_2' })
    return Response.json({ data: month === '2027-03' ? [row('wrkspc_shop', 'claude-small', '99.6')] : month === '2026-12' ? [row('wrkspc_shop', 'claude-big', '300')] : [], has_more: false, next_page: null })
  }) as typeof fetch
  const key = 'sk-ant-admin01-made-up-for-this-test'
  const r = await readAccount('anthropic', key, { now: NOW, fetch: answers() })
  assert.deepEqual([r.account, r.notes, r.projects.map((p) => p.name)], ['Ana Labs', [], ['Shop']])
  assert.deepEqual(r.costs.map((m) => [m.month, m.total, m.items.map((x) => x.name), m.projects]), [
    ['2026-12', 3, ['claude-big'], [{ id: 'wrkspc_shop', amount: 3 }]], ['2027-01', 0, [], []], ['2027-02', 12.75, ['claude-big', 'Other'], [{ id: 'wrkspc_shop', amount: 12.5 }]], ['2027-03', 1, ['claude-small'], [{ id: 'wrkspc_shop', amount: 1 }]],
  ])
  const asked = seen.filter((x) => x.url.pathname.endsWith('/analytics/cost'))
  // No question is about more than a month, and the one of today ends now.
  assert.deepEqual(asked.slice(0, 2).map((x) => [x.url.searchParams.get('starting_at'), x.url.searchParams.get('ending_at')]), [['2027-03-01T00:00:00Z', '2027-03-10T12:00:00Z'], ['2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z']])
  assert.ok(asked.every((x) => x.headers.get('anthropic-beta') === 'analytics-usage-cost-2026-08-24' && x.headers.get('x-api-key') === key && x.headers.get('anthropic-version') && x.url.searchParams.getAll('group_by[]').length === 2))
  // A key that may only read costs works too, without the names.
  const plain = await readAccount('anthropic', key, { now: NOW, fetch: answers({ me: refuse(403) }) })
  assert.deepEqual([plain.account, plain.projects, plain.costs.length], ['', [], 4])
  await assert.rejects(readAccount('anthropic', 'sk-ant-api03-made-up-for-this-test', { now: NOW, fetch: answers() }), /This is a normal key.*sk-ant-admin/)
  await assert.rejects(readAccount('anthropic', key, { now: NOW, fetch: fake({ [api]: refuse(401) }) }), /did not accept this token/)
})

test('OpenRouter: costs by model and by key, and the credit that is left', async () => {
  const api = 'https://openrouter.ai/api/v1'
  const bodies: { metrics: string[]; time_range: { start: string; end: string } }[] = []
  const answers = (credits: Response) => (async (url: string, init: RequestInit = {}) => {
    assert.ok(mayAsk(url), `${url} may be asked from the web page`)
    if (url.startsWith(`${api}/keys?`)) return Response.json({ data: [{ hash: 'aa11', name: 'shop' }, { hash: 'bb22', name: '', label: 'sk-or-v1-abc...123' }] })
    if (url === `${api}/credits`) return credits.clone()
    const q = JSON.parse(String(init.body)) as (typeof bodies)[number]
    bodies.push(q)
    const month = q.time_range.start.slice(0, 7)
    const rows = month === '2027-03' ? [{ api_key_id: 'shop', model: 'maker/model', credits_usage: '1.5' }] : month === '2027-02' ? [{ api_key_id: 'shop', model: 'maker/model', credits_usage: 4 }, { api_key_id: 'deleted-one', model: 'maker/other', credits_usage: 2 }] : []
    return Response.json({ data: { data: rows, metadata: { truncated: month === '2027-02', row_count: rows.length, query_time_ms: 1 } } })
  }) as typeof fetch
  const r = await readAccount('openrouter', 'sk-or-v1-made-up-for-this-test', { now: NOW, fetch: answers(Response.json({ data: { total_credits: 100.5, total_usage: 25.75 } })) })
  assert.deepEqual(r.costs.map((m) => [m.month, m.total, m.projects]), [['2027-02', 6, [{ id: 'aa11', amount: 4 }, { id: 'deleted-one', amount: 2 }]], ['2027-03', 1.5, [{ id: 'aa11', amount: 1.5 }]]])
  assert.deepEqual(r.projects.map((p) => p.name), ['shop', 'Key without a name', 'deleted-one'])
  assert.deepEqual(r.notes, ['Costs: OpenRouter had more models and keys than fit in one answer, so the smallest ones are missing.', '$74.75 of your credit is left.'])
  assert.ok(bodies.length === 12 && bodies.every((b) => b.metrics[0] === 'credits_usage'))
  assert.deepEqual((await readAccount('openrouter', 'sk-or-v1-made-up-for-this-test', { now: NOW, fetch: answers(refuse(403)) })).notes.length, 1)
  await assert.rejects(readAccount('openrouter', 'sk-or-v1-made-up-for-this-test', { now: NOW, fetch: fake({ [api]: refuse(403) }) }), /management key/)
})

test('ElevenLabs: the plan, the next bill and what is used', async () => {
  const at = 'https://api.elevenlabs.io/v1/user/subscription'
  assert.ok(mayAsk(at))
  const plan = (extra = {}) => fake({ [at]: { tier: 'creator', character_count: 41000, character_limit: 100000, next_character_count_reset_unix: Date.parse('2027-03-20T00:00:00Z') / 1000, currency: 'eur', billing_period: 'monthly_period', next_invoice: { amount_due_cents: 2200 }, ...extra } })
  const r = await readAccount('elevenlabs', 'made-up-for-this-test', { now: NOW, fetch: plan() })
  assert.deepEqual([r.plan, r.notes, r.costs.map((m) => [m.month, m.currency, m.total])], ['Creator', ['41% of the credits for this month are used.'], [['2027-02', 'EUR', 22], ['2027-03', 'EUR', 22]]])
  // A yearly bill counts as a twelfth each month. What was seen before stays as it was.
  const before = { kind: 'live' as const, connectionId: 'c', at: NOW, ...r }
  assert.deepEqual((await readAccount('elevenlabs', 'made-up-for-this-test', { now: NOW, before, fetch: plan({ billing_period: 'annual_period', next_invoice: { amount_due_cents: 120000 } }) })).costs.map((m) => m.total), [22, 100])
  assert.deepEqual((await readAccount('elevenlabs', 'made-up-for-this-test', { now: NOW, fetch: plan({ tier: 'free', next_invoice: null }) })).costs, [])
  await assert.rejects(readAccount('elevenlabs', 'made-up-for-this-test', { now: NOW, fetch: fake({ [at]: refuse(401, '{"detail":{"status":"missing_permissions"}}') }) }), /"User: Read"/)
})

const DO = 'https://api.digitalocean.com/v2'
test('DigitalOcean: apps, servers, domains and the real invoices', async () => {
  const routes = {
    [`${DO}/account`]: { account: { email: 'ana@mail.example', team: { name: 'Shop' } } },
    [`${DO}/apps?`]: { apps: [{ id: 'a1', live_url: 'https://shop-x.ondigitalocean.app', updated_at: '2027-03-09T10:00:00Z', spec: { name: 'shop', envs: [{ key: 'SITE', value: 'a-value-that-must-not-be-kept' }], services: [{ github: { repo: 'ana/shop', branch: 'main' }, envs: [{ key: 'MAIL_KEY', value: 'EV[1:x]', type: 'SECRET' }] }] } }], links: {} },
    [`${DO}/apps/a1/deployments`]: { deployments: [{ phase: 'ERROR', cause: 'commit 9a4df0b pushed', updated_at: '2027-03-09T10:00:00Z' }, { phase: 'SUPERSEDED', cause: 'manual', created_at: '2027-03-08T10:00:00Z' }] },
    [`${DO}/droplets`]: { droplets: [{ id: 7, name: 'box', status: 'off', created_at: '2026-01-01T00:00:00Z', region: { slug: 'fra1' }, size: { price_monthly: 6 }, networks: { v4: [{ ip_address: '10.0.0.2', type: 'private' }, { ip_address: '203.0.113.9', type: 'public' }] } }] },
    [`${DO}/domains`]: refuse(403),
    [`${DO}/customers/my/invoices`]: { invoices: [{ amount: '12.50', invoice_period: '2027-02' }, { amount: '11.00', invoice_period: '2027-01' }], invoice_preview: { amount: '3.10', invoice_period: '2027-03' } },
  }
  const r = await readAccount('digitalocean', 'tok', { now: NOW, fetch: fake(routes) })
  assert.equal(r.account, 'ana@mail.example, Shop')
  assert.deepEqual(r.projects.map((p) => [p.name, p.part, p.paused, p.deploy?.state, p.repo, p.domains]), [['shop', undefined, undefined, 'failed', 'https://github.com/ana/shop', undefined], ['box', true, true, undefined, undefined, ['203.0.113.9']]])
  assert.equal(r.projects[1]!.description, 'Server in fra1, 203.0.113.9, $6 a month')
  assert.deepEqual(r.projects[0]!.keys, [{ name: 'MAIL_KEY', at: ['production'], hidden: true }, { name: 'SITE', at: ['production'] }])
  assert.ok(!/must-not-be-kept|EV\[1/.test(JSON.stringify(r)))
  assert.deepEqual(r.costs.map((m) => [m.month, m.total]), [['2027-01', 11], ['2027-02', 12.5], ['2027-03', 3.1]])
  assert.deepEqual([r.domains, r.notes], [[], ['Domains could not be read. Give the token "domain: read".']])
})

test('an account that only the program can read: it waits, is read when it is time, and a new token is used at once', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const app = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/ana/shop' }] } as App)
    const id = await addConnection(vault, newId, { provider: 'cloudflare', secret: 'a' })
    const two = await addConnection(vault, newId, { provider: 'cloudflare', secret: 'b', scope: 'Client' })
    await addConnection(vault, newId, { provider: 'github', secret: 'c' })
    assert.deepEqual(vault.data.connections.filter((c) => c.provider === 'cloudflare').map((c) => c.name).sort(), ['Cloudflare', 'Cloudflare 2'])
    const seen: Seen[] = []
    await readQuietly(vault, { fetch: fake(cloudflare(), seen) })
    assert.ok(seen.length && seen.every((x) => x.url.startsWith(CF)), 'GitHub is read by the page')
    assert.deepEqual(vault.data.live.map((l) => l.account).sort(), ['Ana, Client', 'Client'])
    const asked = seen.length
    await readQuietly(vault, { fetch: fake(cloudflare(), seen) })
    assert.equal(seen.length, asked, 'not again so soon')
    assert.equal(appLive(vault.data, app).state, 'ok')
    assert.deepEqual(hostKeys(vault.data, vault.get<App>(app) as Rec<App>).map((h) => [h.provider, h.extra, h.hidden, h.url]), [['cloudflare', ['MAIL_KEY', 'SITE'], ['MAIL_KEY'], 'https://dash.cloudflare.com/acc1/pages/view/shop']])

    await replaceToken(vault, id, 'd')
    assert.ok(isDue(vault.data, vault.get<Connection>(id) as Rec<Connection>) && !isDue(vault.data, vault.get<Connection>(two) as Rec<Connection>))
    assert.equal(vault.data.live.find((l) => l.connectionId === id)!.projects.length, 4, 'what was known stays')
    await readQuietly(vault, { fetch: fake(cloudflare(), (seen.length = 0, seen)) })
    assert.ok(seen.length && seen.every((x) => x.auth === 'Bearer d'))

    // Somebody stopped the database of this app.
    const sb = await addConnection(vault, newId, { provider: 'supabase', secret: 'e' })
    await refresh(vault, sb, { fetch: fake({ [`${SB}/organizations`]: [{ id: 'o', slug: 'o', name: 'Ana' }], [`${SB}/projects`]: [{ id: 'r', ref: 'r', name: 'Shop', organization_slug: 'o', status: 'INACTIVE' }] }) })
    await linkProject(vault, newId, liveRows(vault.data).find((r) => r.provider === 'supabase')!, app)
    assert.ok(findIssues(vault.data).some((i) => i.title === 'Shop: Shop on Supabase is paused'))

    // A token that may not use keys leaves them alone.
    const look = await Vault.fromToken(s.url, await createToken(vault, 'look', { write: true, secrets: 'none' }, null))
    seen.length = 0
    await readQuietly(look, { fetch: fake(cloudflare(), seen) })
    assert.equal(seen.length, 0)
  } finally {
    await s.stop()
  }
})

test('a Worker of an app: its keys are compared, a failed build and many failed requests are told, and its plan is a cost', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const id = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' } as App)
    const env = await vault.create({ kind: 'environment', appId: id, name: 'production', type: 'production' } as Environment)
    await setVariables(vault, vault.get<Environment>(env) as Rec<Environment>, [{ key: 'SITE', value: 'x' }, { key: 'MAIL_KEY', value: 'y' }, { key: 'STRIPE_KEY', value: 'z' }, { key: 'VITE_SITE', value: 'v' }, { key: 'CLOUDFLARE_API_TOKEN', value: 't' }], { newId })
    await addConnection(vault, newId, { provider: 'cloudflare', secret: 'a' })
    const routes = workers()
    const c = vault.data.connections[0]!.id
    const app = () => vault.get<App>(id) as Rec<App>
    const row = (name: string) => liveRows(vault.data).find((r) => r.name === name)!
    await refresh(vault, c, { now: NOW, fetch: fake(routes) })
    await linkProject(vault, newId, row('mailer'), id)
    await refresh(vault, c, { now: NOW, fetch: fake(routes) })
    assert.deepEqual(hostKeys(vault.data, app())[0]!.missing, [], 'a Worker without any variable says nothing about keys')

    await linkProject(vault, newId, row('api'), id)
    await refresh(vault, c, { now: NOW, fetch: fake(routes) })
    const [h] = hostKeys(vault.data, app())
    assert.deepEqual([h!.missing, h!.extra, h!.same], [['STRIPE_KEY'], ['LIMITS'], ['MAIL_KEY', 'SITE']], 'what a build uses is not expected there')
    const titles = findIssues(vault.data, NOW).map((i) => i.title)
    assert.ok(titles.includes('Shop: 6% of the requests to api failed'), titles.join('\n'))
    assert.ok(titles.includes('Shop: the last release failed'), titles.join('\n'))
    assert.deepEqual(vault.data.live[0]!.costs.at(-1)!.total, 25)
  } finally {
    await s.stop()
  }
})

test('several accounts of one service are told apart', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const read = async (login: string) => readAccount('github', 'tok', { now: NOW, fetch: fake(github([], { 'https://api.github.com/user': { login } })) })
    const one = await addConnection(vault, newId, { provider: 'github', secret: 'a', first: await read('ana') })
    const two = await addConnection(vault, newId, { provider: 'github', secret: 'b', first: await read('ben') })
    const three = await addConnection(vault, newId, { provider: 'github', name: 'Client', secret: 'c', first: await read('cem') })
    assert.deepEqual([one, two, three].map((id) => vault.get<Connection>(id)!.name), ['GitHub', 'GitHub (ben)', 'Client'])
    assert.deepEqual([one, two, three].map((id) => vault.get<Service>(vault.get<Connection>(id)!.serviceId!)!.name), ['GitHub', 'GitHub (ben)', 'GitHub (Client)'])
    assert.equal(connectedAs(vault.data, 'github', 'ben')?.id, two)
    assert.equal(connectedAs(vault.data, 'github', 'ben', two), undefined, 'a new token for the same account is fine')
    assert.equal(connectedAs(vault.data, 'vercel', 'ben'), undefined)

    // Connected accounts are not listed a second time under the logins.
    assert.deepEqual(logins(vault.data), [])
    const app = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' } as App)
    const login = (provider: string, account: string | undefined, appIds: string[]) => vault.create({ kind: 'service', name: provider, provider, category: 'database', account, appIds, cost: null } as Service)
    await login('neon', undefined, [app])
    await login('supabase', 'z@mail.example', [app])
    await login('supabase', 'a@mail.example', [])
    await login('resend', 'a@mail.example', [app])
    assert.deepEqual(logins(vault.data).map((g) => [g.name, g.list.map((x) => x.account)]), [['Supabase', ['a@mail.example', 'z@mail.example']], ['Resend', ['a@mail.example']]], 'one without a login says nothing')
  } finally {
    await s.stop()
  }
})

test('a failed release shows although another project of the app was released later', () => {
  const at = Date.parse('2027-01-01T00:00:00Z')
  const DAY = 86400000
  const state = (api: number, web: number, apiState = 'failed', webState = 'ok') => {
    const project = (id: string, t: number, s: string) => ({ id, name: id, deploy: { state: s, at: t, title: id } })
    return appLive(toData([
      { id: 'a', rev: 1, updatedAt: 0, hasSecret: false, kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [] }, { id: 'c', rev: 1, updatedAt: 0, hasSecret: true, kind: 'connection', provider: 'vercel', name: 'Vercel', projects: { api: 'a', web: 'a' } },
      { id: 'l', rev: 1, updatedAt: 0, hasSecret: false, kind: 'live', connectionId: 'c', at, account: 'x', notes: [], projects: [project('api', api, apiState), project('web', web, webState)], events: [], costs: [], domains: [], alerts: [] },
    ] as unknown as Rec[]), 'a')
  }
  assert.deepEqual([state(at, at + DAY).state, state(at, at + DAY).deploy!.name], ['failed', 'api'])
  assert.deepEqual([state(at, at + DAY, 'ok', 'running').state, state(at, at + DAY, 'ok').state], ['running', 'ok'])
  assert.equal(state(at, at + 100 * DAY).state, 'ok', 'nobody uses that project any more')
})

test('two repositories with the same name become two apps, and a renewed domain gets its new date', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const gh = await addConnection(vault, newId, { provider: 'github', secret: 'gh-token-value-1' })
    const vc = await addConnection(vault, newId, { provider: 'vercel', secret: 'vc-token-value-1' })
    await vault.commit([{ put: { kind: 'domain', name: 'shop.dev', appIds: [], expiresOn: '2026-09-01', autoRenew: true } as unknown as Domain }])
    assert.deepEqual(findIssues(vault.data, NOW).filter((i) => i.title.includes('shop.dev')).map((i) => [i.level, i.title]), [['warning', 'Check that shop.dev was renewed']])
    await refresh(vault, gh, { now: NOW, fetch: fake(github([repo('website'), repo('website', { nameWithOwner: 'acme/website', url: 'https://github.com/acme/website' })])) })
    const site = { id: 'prj_9', name: 'website', updatedAt: NOW, link: null, targets: {} }
    await refresh(vault, vc, { now: NOW, fetch: fake({ ...vercel, 'https://api.vercel.com/v10/projects': { projects: [site] } }) })
    assert.deepEqual(vault.data.domains.map((x) => x.expiresOn), ['2027-09-01'], 'Vercel renewed it')
    await importProjects(vault, newId, liveRows(vault.data))
    assert.deepEqual(vault.data.apps.map((a) => [a.name, a.slug, a.repos!.map((r) => r.url)]), [['Website', 'website', ['https://github.com/ana/website']], ['Website (acme)', 'website-2', ['https://github.com/acme/website']]])
    assert.deepEqual(liveRows(vault.data).map((r) => [r.provider, r.repo?.split('/').at(-2), r.app!.slug]), [['github', 'ana', 'website'], ['github', 'acme', 'website-2'], ['vercel', undefined, 'website']])
  } finally {
    await s.stop()
  }
})

test('an app that is two projects on its host: different values under one name are not saved as if they were one', async () => {
  const api = 'https://api.vercel.com'
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const shop = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/ana/shop' }] } as App)
    const service = await vault.create({ kind: 'service', name: 'Vercel', provider: 'vercel', category: 'hosting', appIds: [shop] } as unknown as Service)
    const env = await vault.create({ kind: 'environment', appId: shop, name: 'production', type: 'production', hostId: service } as Environment)
    await setVariables(vault, vault.get<Environment>(env) as Rec<Environment>, ['TURBO_TOKEN', 'NX_CLOUD_ACCESS_TOKEN', 'VERCEL_URL', 'REAL_GAP'].map((key) => ({ key, value: 'x' })), { newId })
    const c = await vault.commit([{ put: { kind: 'connection', provider: 'vercel', name: 'Vercel', serviceId: service, updatePrice: false, projects: {} } as Connection, secret: 'vc-token' }])
    const project = (id: string, keys: { name: string; hidden?: boolean }[]) => ({ id, name: id, repo: 'https://github.com/ana/shop', keys: keys.map((k) => ({ at: ['production' as const], ...k })) })
    await vault.commit([{ live: true, put: { kind: 'live', connectionId: c[0]!, at: 1, account: 'a', notes: [], events: [], costs: [], domains: [], alerts: [], projects: [
      project('web', [{ name: 'SESSION_KEY' }, { name: 'SAME_KEY' }, { name: 'ONE_HIDDEN' }]), project('api', [{ name: 'SESSION_KEY' }, { name: 'SAME_KEY' }, { name: 'ONE_HIDDEN', hidden: true }]),
    ] } }])
    const app = vault.get<App>(shop) as Rec<App>
    const [h] = hostKeys(vault.data, app)
    assert.deepEqual(h!.missing, ['REAL_GAP'], 'what Vercel keeps to itself is not missing there')
    const names = ['SESSION_KEY', 'SAME_KEY', 'ONE_HIDDEN']
    const routes: Record<string, unknown> = { [`${api}/v2/teams`]: { teams: [] }, [`${api}/v2/teams?limit=100`]: { teams: [] }, [`${api}/v2/user`]: { user: { username: 'ana' } } }
    for (const id of ['web', 'api']) {
      routes[`${api}/v10/projects/${id}/env`] = { envs: names.map((key) => ({ id: key, key, type: 'encrypted', target: ['production'] })) }
      for (const key of names) routes[`${api}/v1/projects/${id}/env/${key}`] = { key, type: 'encrypted', decrypted: true, value: key === 'SESSION_KEY' ? `of-${id}` : 'both' }
    }
    const r = await copyFromHost(vault, newId, app, h!, { fetch: fake(routes) })
    assert.deepEqual(r, { saved: ['SAME_KEY'], differ: [{ name: 'SESSION_KEY', projects: ['web', 'api'] }] })
    assert.deepEqual(hostKeys(vault.data, app)[0]!.extra, ['ONE_HIDDEN', 'SESSION_KEY'], 'it still says that these are only there')
  } finally {
    await s.stop()
  }
})

test('the command line shows releases, and reads accounts only when it may and when it is time', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    await addDemoData(vault)
    await addDemoLive(vault)
    const run = async (args: string[], scopes: Parameters<typeof createToken>[2]) => cli(args, { VIBEHANGAR_URL: s.url, VIBEHANGAR_TOKEN: await createToken(vault, 'CLI', scopes, null) })
    const todo = await run(['todo'], { write: false, secrets: 'none' })
    assert.equal(todo.code, 1, 'something is critical')
    assert.match(todo.out, /^NOW\n {2}[^\n]+\n {4}[^\n]+\n[\s\S]*\nSOON\n {2}invoicefox\.example expires in \d+ days\n[\s\S]*\nOPEN TASKS\n {2}Renew the domain or turn on auto-renew \(Invoice Fox\), due \S+, high priority\n/)
    const live = await run(['live'], { write: false, secrets: 'none' })
    assert.match(live.out, /Invoice Fox +FAILED +2 +5 +1/, live.err)
    const sync = await run(['sync'], { write: true, secrets: 'use' })
    assert.equal(sync.out.match(/read recently, skipped/g)?.length, 8, sync.err)
    const income = await run(['income'], { write: false, secrets: 'none' })
    assert.match(income.out, /^Tidewatch +\$774\/mo {2}86 paying, 2 late, 3 leaving, 11 on trial, costs \$[\d.]+\n[\s\S]*\nSubscriptions +\$1,116\/mo[\s\S]*\nStripe\n[\s\S]* in +\$156\.00 left {2}so far\n?$/, income.err)
    const report = await run(['call', 'income_report'], { write: false, secrets: 'none' })
    assert.equal(JSON.parse(report.out).byApp[0].perMonth, '$774.00', report.err)
    for (const scopes of [{ write: false, secrets: 'use' }, { write: true, secrets: 'none' }] as const) {
      const r = await run(['sync', 'github', '--now'], scopes)
      assert.notEqual(r.code, 0)
      assert.match(r.out + r.err, /may not refresh accounts/)
    }
  } finally {
    await s.stop()
  }
})
