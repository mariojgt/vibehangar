import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signAws } from '../shared/aws.ts'
import { CONNECTOR_HOSTS, readAccount, type LiveResult } from '../shared/connectors.ts'
import { createVault } from '../shared/auth.ts'
import { newId } from '../shared/crypto.ts'
import { addConnection, appFor, isDue, refresh } from '../shared/live.ts'
import type { App, Connection, Live, Rec } from '../shared/model.ts'
import { providerForPackage } from '../shared/providers.ts'
import { startServer } from './helpers.ts'

const NOW = Date.parse('2027-03-10T12:00:00Z')
const HOUR = 3600000
const secret = JSON.stringify({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 's3cr3t-part' })
const CE = 'https://ce.us-east-1.amazonaws.com/'
const NEW = 'https://amplifygen3.eu-west-2.api.aws'
const OLD = 'https://amplify.eu-central-1.amazonaws.com'
const at = (hoursAgo: number) => (NOW - hoursAgo * HOUR) / 1000
const costs = (service = 'AWS Amplify') => ({ ResultsByTime: [{ TimePeriod: { Start: '2027-02-01' }, Groups: [{ Keys: [service], Metrics: { UnblendedCost: { Amount: '20' } } }] }] })
const no = (status: number, type = 'AccessDeniedException') => new Response(JSON.stringify({ __type: type }), { status })

type Seen = { url: string; auth: string }
/** AWS with these answers. Every other region knows the key and has no apps. */
function amazon(routes: Record<string, unknown>, seen: Seen[] = []): typeof fetch {
  return (async (url: string, init: RequestInit = {}) => {
    assert.ok(CONNECTOR_HOSTS.some((h) => url.startsWith(`${h}/`)), `${url} may be asked from the web page`)
    seen.push({ url, auth: new Headers(init.headers).get('authorization') ?? '' })
    const hit = Object.keys(routes).find((k) => url === k || url.startsWith(`${k}?`))
    if (!hit) return /\/apps\?/.test(url) ? Response.json({ apps: [], Apps: [] }) : no(404, 'ResourceNotFoundException')
    const r = routes[hit]
    if (r instanceof Error) throw r
    return r instanceof Response ? r.clone() : Response.json(r)
  }) as typeof fetch
}

const fresh = {
  [`${NEW}/apps`]: { Apps: [{ AppName: 'tide', UpdatedAt: at(1), SourceConfig: { GitHubSource: { RepositoryUrl: 'https://github.com/ana/tide' } } }] },
  [`${NEW}/apps/tide`]: { AppName: 'tide', Backend: { Status: 'ACTIVE', DatabaseUsage: { MonthlyBackendCapacityUnitHours: 12.34 } } },
  [`${NEW}/apps/tide/environments`]: { Environments: [{ EnvironmentName: 'preview', Type: 'PREVIEW' }, { EnvironmentName: 'production', Type: 'PRODUCTION' }] },
  [`${NEW}/apps/tide/environments/production/aliases`]: { Aliases: [{ AliasName: 'main', Url: 'https://tide.amplify.app' }] },
  [`${NEW}/apps/tide/domains`]: { DomainAssociations: [
    { DomainName: 'tide.example', DomainStatus: 'ACTIVE', Routing: { alias: { AliasArn: 'a' } } }, { DomainName: 'www.tide.example', DomainStatus: 'ACTIVE', Routing: { redirect: { TargetUrl: 'https://tide.example' } } },
    { DomainName: 'soon.example', DomainStatus: 'PENDING_DNS_VALIDATION', Routing: { alias: { AliasArn: 'a' } } },
  ] },
  [`${NEW}/apps/tide/deployments`]: { Deployments: [
    { EnvironmentName: 'preview', Status: 'SUCCEEDED', CreatedAt: at(1), EndedAt: at(0.9), DomainName: 'preview-ab--tide.amplify.app', SourceConfig: { GitSource: { GitRef: 'new-map', CommitMessage: 'Try a new map' } } },
    { EnvironmentName: 'production', Status: 'FAILED', CreatedAt: new Date(NOW - 2 * HOUR).toISOString(), DomainName: 'x.amplify.app', SourceConfig: { GitSource: { GitRef: 'main', CommitMessage: 'Faster tides\n\nMore text' } } },
    { EnvironmentName: 'production', Status: 'SUCCEEDED', CreatedAt: at(30), SourceConfig: { ManualUploadSource: { SourceType: 'SOURCE_CODE' } } },
  ] },
  [`${NEW}/apps/tide/environments/production/environment-variables`]: { EnvironmentVariables: [{ Key: 'MAP_KEY', Type: 'SENSITIVE' }, { Key: 'SITE_NAME', Type: 'PLAINTEXT', Value: 'value-that-must-go' }, { Key: 'AMPLIFY_SOMETHING', Type: 'PLAINTEXT', Value: '1' }] },
  [`${NEW}/apps/tide/environments/preview/environment-variables`]: { EnvironmentVariables: [{ Key: 'SITE_NAME', Type: 'PLAINTEXT', Value: 'value-that-must-go' }] },
}
const hosting = {
  [`${OLD}/apps`]: { apps: [{ appId: 'd1', name: 'blog', repository: 'https://github.com/ana/blog', updateTime: at(5), defaultDomain: 'd1.amplifyapp.com', environmentVariables: { API_URL: 'value-that-must-go', _LIVE_UPDATES: '[]' }, productionBranch: { branchName: 'main' } }] },
  [`${OLD}/apps/d1/branches`]: { branches: [{ branchName: 'feat/new', stage: 'DEVELOPMENT', updateTime: at(6), environmentVariables: { ONLY_HERE: 'value-that-must-go' } }, { branchName: 'main', stage: 'PRODUCTION', framework: 'Next.js - SSR', environmentVariables: { DB_URL: 'value-that-must-go' } }] },
  [`${OLD}/apps/d1/domains`]: { domainAssociations: [{ domainName: 'blog.example', domainStatus: 'AVAILABLE', subDomains: [{ subDomainSetting: { prefix: 'www', branchName: 'main' } }, { subDomainSetting: { prefix: '', branchName: 'main' } }, { subDomainSetting: { prefix: 'dev', branchName: 'feat/new' } }] }] },
  [`${OLD}/apps/d1/branches/main/jobs`]: { jobSummaries: [{ status: 'SUCCEED', commitMessage: 'New post', startTime: at(5.1), endTime: at(5) }, { status: 'FAILED', commitMessage: 'Broken', endTime: at(9) }] },
  [`${OLD}/apps/d1/branches/feat%2Fnew/jobs`]: { jobSummaries: [{ status: 'RUNNING', startTime: at(0.1) }] },
}

test('the new AWS Amplify: releases, address, names of variables and hours of the database', async () => {
  const seen: Seen[] = []
  const r = await readAccount('aws', secret, { now: NOW, fetch: amazon({ [CE]: costs(), ...fresh }, seen) })
  const p = r.projects[0]!
  assert.deepEqual([p.id, p.name, p.repo, p.url, p.domains], ['amplifygen3/eu-west-2/tide', 'tide', 'https://github.com/ana/tide', 'https://tide.example', ['tide.example']])
  assert.equal(p.description, 'AWS Amplify with a database, which used 12.3 hours this month')
  // The preview is newer, but what people see is the production.
  assert.deepEqual([p.deploy!.state, p.deploy!.title, p.deploy!.branch, p.deploy!.at], ['failed', 'Faster tides', 'main', NOW - 2 * HOUR])
  assert.deepEqual(r.events.map((e) => [e.state, e.title, !!e.preview]), [['ok', 'Try a new map', true], ['failed', 'Faster tides', false], ['ok', 'tide', false]])
  assert.deepEqual(p.keys, [{ name: 'MAP_KEY', at: ['production'], hidden: true }, { name: 'SITE_NAME', at: ['production', 'preview'] }])
  assert.ok(!JSON.stringify(r).includes('value-that-must-go'))
  assert.deepEqual(r.notes, [])
  // Each region has its own signature, and the secret half stays here.
  assert.ok(seen.find((x) => x.url.startsWith(NEW))!.auth.includes('/eu-west-2/amplifygen3/aws4_request'))
  assert.ok(seen.every((x) => x.auth && !x.auth.includes('s3cr3t-part')))
})

test('Amplify Hosting: the production branch counts, and the others are previews', async () => {
  const r = await readAccount('aws', secret, { now: NOW, fetch: amazon({ [CE]: costs(), ...hosting }) })
  const p = r.projects[0]!
  assert.deepEqual([p.id, p.name, p.url, p.domains, p.stack], ['amplify/eu-central-1/d1', 'blog', 'https://blog.example', ['www.blog.example', 'blog.example'], 'Next.js - SSR'])
  assert.deepEqual([p.deploy!.state, p.deploy!.title, p.deploy!.at], ['ok', 'New post', NOW - 5 * HOUR])
  assert.deepEqual(r.events.map((e) => [e.state, e.branch, !!e.preview]), [['running', 'feat/new', true], ['ok', 'main', false], ['failed', 'main', false]])
  assert.deepEqual(p.keys, [{ name: 'API_URL', at: ['production', 'preview'] }, { name: 'DB_URL', at: ['production'] }, { name: 'ONLY_HERE', at: ['preview'] }])
  assert.ok(!JSON.stringify(r).includes('value-that-must-go'))

  // Without an own domain the address is the one AWS gives to the branch. Gen 2 keeps its secrets somewhere else, so nothing is said about keys.
  const gen2 = { ...hosting, [`${OLD}/apps/d1/domains`]: { domainAssociations: [] }, [`${OLD}/apps/d1/branches`]: { branches: [{ branchName: 'main', stage: 'PRODUCTION', backend: { stackArn: 'arn' } }] } }
  const q = (await readAccount('aws', secret, { now: NOW, fetch: amazon({ [CE]: costs(), ...gen2 }) })).projects[0]!
  assert.deepEqual([q.url, q.keys], ['https://main.d1.amplifyapp.com', undefined])
})

test('AWS: costs are read once a day, releases each time', async () => {
  const seen: Seen[] = []
  const fetch = amazon({ [CE]: costs(), ...fresh }, seen)
  const paid = () => seen.filter((x) => x.url === CE).length
  const first = await readAccount('aws', secret, { now: NOW, fetch })
  const before: Live = { kind: 'live', connectionId: 'c', at: NOW, ...first }
  const second = await readAccount('aws', secret, { now: NOW + 6 * HOUR, before, fetch })
  assert.deepEqual([paid(), second.costs, second.costsAt, second.projects.length], [1, first.costs, NOW, 1])
  await readAccount('aws', secret, { now: NOW + 25 * HOUR, before: { ...before, ...second, at: NOW + 24 * HOUR }, fetch })
  assert.equal(paid(), 2, 'the time of the costs counts, and not that of the last refresh')
  // Saved by an older version, which read both at once.
  await readAccount('aws', secret, { now: NOW + 6 * HOUR, before: { ...before, costsAt: undefined }, fetch })
  assert.equal(paid(), 2)
})

test('AWS: a key may know only the costs, only Amplify, or nothing', async () => {
  const closed = Object.fromEntries(CONNECTOR_HOSTS.filter((h) => h.includes('amplify')).map((h) => [`${h}/apps`, no(403)]))
  const read = (routes: Record<string, unknown>, before?: LiveResult) => readAccount('aws', secret, { now: NOW, fetch: amazon(routes), ...(before && { before: { kind: 'live', connectionId: 'c', at: NOW - HOUR, ...before } as Live }) })
  const noAmplify = await read({ [CE]: costs('AWS Lambda'), ...closed })
  assert.deepEqual([noAmplify.costs.length, noAmplify.notes], [1, []], 'somebody without Amplify is not asked for its permission')
  assert.match((await read({ [CE]: costs(), ...closed })).notes.join(), /apps on AWS Amplify could not be read/)
  const noCosts = await read({ [CE]: no(403), ...fresh })
  assert.deepEqual([noCosts.projects.length, noCosts.costs], [1, []])
  assert.match(noCosts.notes.join(), /^Costs could not be read/)
  await assert.rejects(read({ [CE]: no(403), ...closed }), /ce:GetCostAndUsage/)

  // A dead key is noticed on a day when the costs are not asked for.
  const dead = Object.fromEntries(Object.keys(closed).map((k) => [k, no(403, 'UnrecognizedClientException')]))
  await assert.rejects(read(dead, { ...noAmplify, costsAt: NOW - HOUR }), /did not accept this access key/)
  // Regions that are switched off say the same about a good key.
  const some = { ...dead, [`${NEW}/apps`]: fresh[`${NEW}/apps`] }
  assert.equal((await read(some, { ...noAmplify, costsAt: NOW - HOUR })).projects.length, 1)
})

test('AWS: an app does not go away when its region is out of reach for a moment', async () => {
  const first = await readAccount('aws', secret, { now: NOW, fetch: amazon({ [CE]: costs(), ...fresh, ...hosting }) })
  const before: Live = { kind: 'live', connectionId: 'c', at: NOW, ...first }
  for (const broken of [new Error('offline'), no(503, 'ServiceUnavailableException'), no(429, 'ThrottlingException')]) {
    const r = await readAccount('aws', secret, { now: NOW + HOUR, before, fetch: amazon({ ...fresh, [`${OLD}/apps`]: broken }) })
    assert.deepEqual(r.projects.map((p) => p.name).sort(), ['blog', 'tide'])
    assert.equal(r.events.length, first.events.length)
    assert.match(r.notes.join(), /eu-central-1 did not answer/)
  }
})

test('AWS: more than one page, and a slash in the name of a branch', async () => {
  const pages = ((url: string, init: RequestInit) => {
    const u = new URL(url)
    if (u.origin === OLD && u.pathname === '/apps') return Promise.resolve(Response.json(u.searchParams.get('nextToken') === 'a+b/c=' ? { apps: [{ appId: 'd2', name: 'second' }] } : { apps: [{ appId: 'd1', name: 'first' }], nextToken: 'a+b/c=' }))
    return amazon({ [CE]: costs() })(url, init)
  }) as typeof fetch
  assert.deepEqual((await readAccount('aws', secret, { now: NOW, fetch: pages })).projects.map((p) => p.name).sort(), ['first', 'second'])
  // These two signatures were made with Amazon's own library, botocore.
  const keys = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }
  const sign = async (url: string, region: string, service: string) => (await signAws({ method: 'GET', url, headers: {}, body: '' }, keys, region, service, NOW)).authorization!.split('Signature=')[1]
  assert.equal(await sign('https://amplify.us-east-1.amazonaws.com/apps/d1/branches/a%2Fb/jobs?maxResults=8', 'us-east-1', 'amplify'), 'e84e4776586cabeba7fe105395bbf0f32b0e8c5cb8db604ce8fedb4402fb8c5f')
  assert.equal(await sign('https://amplifygen3.eu-west-2.api.aws/apps?maxResults=50&nextToken=a%2Bb%2Fc%3D', 'eu-west-2', 'amplifygen3'), '033db363280d4e9cc98829bbb6c4098a54b8b288ec408e63d34dfb6586073a92')
})

test('an app on Amplify is found by its repository, and the refresh keeps when the costs were read', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const app = newId()
    await vault.commit([{ id: app, put: { kind: 'app', name: 'Tide watch', slug: 'tide-watch', status: 'live', repos: [{ url: 'https://github.com/ana/tide' }] } as App }])
    const id = await addConnection(vault, newId, { provider: 'aws', secret })
    const seen: Seen[] = []
    const fetch = amazon({ [CE]: costs(), ...fresh }, seen)
    const live = await refresh(vault, id, { now: NOW, fetch })
    const c = vault.data.connections.find((x) => x.id === id) as Rec<Connection>
    assert.equal(appFor(vault.data, c, live.projects[0]!)?.id, app)
    assert.deepEqual([isDue(vault.data, c, NOW + 5 * HOUR), isDue(vault.data, c, NOW + 7 * HOUR)], [false, true])
    await refresh(vault, id, { now: NOW + 7 * HOUR, fetch })
    const again = await vault.sync().then(() => vault.data.live.find((l) => l.connectionId === id)!)
    assert.deepEqual([again.at, again.costsAt, seen.filter((x) => x.url === CE).length], [NOW + 7 * HOUR, NOW, 1])
    // What was just read for the form is not asked for twice.
    const n = seen.length
    await refresh(vault, id, { now: NOW + 30 * HOUR, fetch, first: { ...again, costsAt: NOW + 30 * HOUR } })
    assert.equal(seen.length, n)
  } finally {
    await s.stop()
  }
})

test('the packages of Amplify name it, and not AWS in general', () => {
  for (const x of ['aws-amplify', '@aws-amplify/backend', '@aws-amplifygen3/adapter-nextjs']) assert.equal(providerForPackage(x)?.id, 'aws-amplify')
  assert.equal(providerForPackage('@aws-sdk/client-s3')?.id, 'aws')
})
