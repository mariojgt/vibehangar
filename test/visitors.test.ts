import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { createVault } from '../shared/auth.ts'
import { CONNECTOR_HOSTS, googleKey, readAccount } from '../shared/connectors.ts'
import { newId } from '../shared/crypto.ts'
import { addConnection, allVisits, appLive, change, liveRows, refresh, replaceToken, wentQuiet } from '../shared/live.ts'
import { toData, type Connection, type Live, type Rec } from '../shared/model.ts'
import { findIssues } from '../shared/report.ts'
import { startServer } from './helpers.ts'

/** The answers look like the examples in the documentation of Google and Microsoft. */
const NOW = Date.parse('2027-03-10T12:00:00Z')
const pair = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
const ROBOT = 'vibehangar@my-project.iam.gserviceaccount.com'
const FILE = JSON.stringify({ type: 'service_account', project_id: 'my-project', private_key_id: 'kid1', private_key: pair.privateKey, client_email: ROBOT, client_id: '1', token_uri: 'https://evil.example/token' })
type Ask = { url: string; init: RequestInit; body: string }
const world = (answer: (a: Ask) => unknown, asked: Ask[] = []): typeof fetch => (async (url: string, init: RequestInit = {}) => {
  assert.ok(CONNECTOR_HOSTS.some((h) => url === h || url.startsWith(`${h}/`) || url.startsWith(`${h}?`)), `${url} may be asked from the web page`)
  const a = { url, init, body: String(init.body ?? '') }
  asked.push(a)
  const r = answer(a)
  return r instanceof Response ? r : r === undefined ? new Response('{}', { status: 404 }) : Response.json(r)
}) as typeof fetch

const day = (back: number) => new Date(NOW - back * 86400000).toISOString().slice(0, 10)
const rows = (list: [string, number][]) => list.map(([d, n]) => ({ dimensionValues: [{ value: d.replaceAll('-', '') }], metricValues: [{ value: String(n) }] }))
const google = (more: Record<string, unknown> = {}) => (a: Ask): unknown => {
  const { url } = a
  for (const [k, v] of Object.entries(more)) if (url.includes(k)) return v instanceof Response ? v.clone() : v
  if (url === 'https://oauth2.googleapis.com/token') {
    const form = new URLSearchParams(a.body)
    const [head, claims, sign] = form.get('assertion')!.split('.') as [string, string, string]
    const read = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString()) as Record<string, unknown>
    assert.deepEqual([form.get('grant_type'), read(head)], ['urn:ietf:params:oauth:grant-type:jwt-bearer', { alg: 'RS256', typ: 'JWT', kid: 'kid1' }])
    assert.deepEqual(read(claims), { iss: ROBOT, scope: 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: NOW / 1000, exp: NOW / 1000 + 3600 })
    assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), createPublicKey(pair.publicKey), Buffer.from(sign, 'base64url')), 'signed with the key of the file')
    return { access_token: 'pass-for-an-hour', expires_in: 3600, token_type: 'Bearer' }
  }
  assert.equal(new Headers(a.init.headers).get('authorization'), 'Bearer pass-for-an-hour')
  if (url.includes('/accountSummaries')) return url.includes('pageToken=two') ? { accountSummaries: [{ displayName: 'Client', propertySummaries: [{ property: 'properties/222', displayName: 'Fox' }] }] }
    : { accountSummaries: [{ account: 'accounts/1', displayName: 'Ana', propertySummaries: [{ property: 'properties/111', displayName: 'Tide', propertyType: 'PROPERTY_TYPE_ORDINARY' }] }, { displayName: 'Empty' }], nextPageToken: 'two' }
  if (url.includes('/properties/111/dataStreams')) return { dataStreams: [{ type: 'WEB_DATA_STREAM', webStreamData: { measurementId: 'G-1A2B3C4D5E', defaultUri: 'https://www.tidewatch.example' } }, { type: 'IOS_APP_DATA_STREAM', iosAppStreamData: { bundleId: 'x.y' } }] }
  if (url.includes('/properties/222/dataStreams')) return {}
  if (url.endsWith('/properties/111:batchRunReports')) return { reports: [
    { rows: rows([[day(3), 4], [day(1), 12], [day(28), 2]]), metadata: { timeZone: 'America/Los_Angeles' } },
    { rows: [{ dimensionValues: [{ value: 'now' }], metricValues: [{ value: '15' }, { value: '21' }, { value: '80' }] }, { dimensionValues: [{ value: 'before' }], metricValues: [{ value: '30' }, { value: '40' }, { value: '90' }] }] },
  ] }
  if (url.endsWith('/properties/222:batchRunReports')) return { reports: [{ metadata: { timeZone: 'nowhere/at-all' } }, {}] }
  if (url.endsWith('/webmasters/v3/sites')) return { siteEntry: [{ siteUrl: 'sc-domain:tidewatch.example', permissionLevel: 'siteOwner' }, { siteUrl: 'https://www.tidewatch.example/', permissionLevel: 'siteOwner' }, { siteUrl: 'https://blog.fox.example/', permissionLevel: 'siteRestrictedUser' }, { siteUrl: 'https://not-mine.example/', permissionLevel: 'siteUnverifiedUser' }] }
  if (url.includes('sc-domain%3Atidewatch.example/searchAnalytics/query')) return { rows: [{ keys: [day(4)], clicks: 3, impressions: 100, ctr: 0.03, position: 4 }, { keys: [day(3)], clicks: 1, impressions: 300, position: 8 }, { keys: [day(40)], clicks: 9, impressions: 50, position: 2 }] }
  if (url.includes('/searchAnalytics/query')) return {}
  return undefined
}

test('Google says how many people came, and how often a site was clicked in its search', async () => {
  const asked: Ask[] = []
  const r = await readAccount('google-analytics', FILE, { now: NOW, fetch: world(google(), asked) })
  assert.equal(r.account, ROBOT)
  assert.deepEqual(r.notes, [])
  assert.deepEqual(r.projects.map((p) => [p.id, p.name, p.part]), [['properties/111', 'Tide', true], ['properties/222', 'Fox', true], ['sc-domain:tidewatch.example', 'tidewatch.example', true], ['https://blog.fox.example/', 'blog.fox.example', true]])
  const [tide, fox, search, blog] = r.projects
  assert.deepEqual([tide!.tags, tide!.domains, tide!.url], [['G-1A2B3C4D5E'], ['www.tidewatch.example'], 'https://www.tidewatch.example'])
  const { days, ...totals } = tide!.visits!
  assert.deepEqual(totals, { until: day(1), span: 28, people: 15, before: 30, visits: 21, views: 80 })
  assert.deepEqual([days!.length, days![27], days![26], days![25], days![0]], [28, 12, 0, 4, 2], 'a day without anybody is 0')
  assert.deepEqual([fox!.visits!.people, fox!.visits!.days!.every((n) => n === 0)], [0, true], 'a site that nobody visited')
  const s = search!.search!
  assert.deepEqual({ ...s, days: s.days.slice(-3) }, { until: day(3), span: 28, clicks: 4, before: 9, shown: 400, place: 7, days: [0, 3, 1] })
  assert.deepEqual([blog!.search!.clicks, 'place' in blog!.search!], [0, false])
  assert.ok(asked.every((a) => !a.url.includes('evil') && !a.body.includes('PRIVATE') && !a.url.includes('PRIVATE')), 'the key is never sent, and an address in the file is never used')
  // Yesterday is a day earlier where it is still yesterday.
  const late = await readAccount('google-analytics', FILE, { now: Date.parse('2027-03-10T12:00:00Z'), fetch: world(google({ ':batchRunReports': { reports: [{ metadata: { timeZone: 'Pacific/Kiritimati' } }, {}] } })) })
  assert.equal(late.projects[0]!.visits!.until, '2027-03-10')
})

test('one half of Google that does not answer is a note, and no answer at all says what to do', async () => {
  const off = new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Google Analytics Admin API has not been used in project 123 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] } }), { status: 403 })
  const half = await readAccount('google-analytics', FILE, { now: NOW, fetch: world(google({ accountSummaries: off })) })
  assert.equal(half.projects.length, 2)
  assert.deepEqual(half.notes, ['The Google Analytics Admin API is not turned on in Google Cloud, in the project that this key belongs to. Turn it on, and wait a few minutes.'])
  await assert.rejects(readAccount('google-analytics', FILE, { now: NOW, fetch: world(google({ accountSummaries: off, '/sites': off })) }), /Admin API is not turned on/)
  const nothing = await readAccount('google-analytics', FILE, { now: NOW, fetch: world(google({ accountSummaries: {}, '/sites': {} })) })
  assert.match(nothing.notes[0]!, /Add vibehangar@my-project\.iam\.gserviceaccount\.com as a viewer/)
  await assert.rejects(readAccount('google-analytics', FILE, { now: NOW, fetch: world(google({ '/token': new Response('{"error":"invalid_grant","error_description":"Invalid JWT Signature."}', { status: 400 }) })) }), /did not accept this key/)
  for (const bad of ['{}', 'AIzaNotAFile', JSON.stringify({ client_email: 'me@gmail.com', private_key: pair.privateKey }), JSON.stringify({ client_email: ROBOT, private_key: 'x' })]) {
    assert.equal(googleKey(bad), undefined)
    await assert.rejects(readAccount('google-analytics', bad, { fetch: world(() => assert.fail('nothing is asked')) }), /not the key file/)
  }
  await assert.rejects(readAccount('google-analytics', JSON.stringify({ client_email: ROBOT, private_key: pair.privateKey.replace(/\n[^-]{60,}\n/, '\nAAAA\n') }), { fetch: world(() => assert.fail('nothing is asked')) }), /cannot be read/)
  assert.deepEqual(Object.keys(googleKey(FILE)!).sort(), ['client_email', 'private_key', 'private_key_id'], 'the rest of the file is not kept')
})

const traffic = (n: number, row: object = {}) => ({ metricName: 'Traffic', information: [{ totalSessionCount: String(n), totalBotSessionCount: '7', distantUserCount: '60', PagesPerSessionPercentage: 1.09, ...row }] })
const clarity = (host: string) => ({ url }: Ask): unknown => (url.includes('dimension1=URL')
  ? [{ metricName: 'Traffic', information: [{ totalSessionCount: '3', Url: 'http://localhost:3000/' }, { totalSessionCount: '40', Url: `https://${host}/private/person-7?x=1` }, { totalSessionCount: '30', Url: `https://${host}/` }, { totalSessionCount: '9', Url: `https://docs.${host}/` }, { totalSessionCount: '1', Url: null }] }]
  : [traffic(86), { metricName: 'RageClickCount', information: [{ sessionsCount: '86', sessionsWithMetricPercentage: 1.16 }] }, { metricName: 'Script Error Count', information: [{ sessionsWithMetricPercentage: '12.5' }] }, { metricName: 'DeadClickCount', information: [] }])

test('Microsoft Clarity says how many visits there were and in how many something went wrong', async () => {
  const asked: Ask[] = []
  const r = await readAccount('microsoft-clarity', 'a-made-up-token-for-clarity', { now: NOW, fetch: world(clarity('fox.example'), asked) })
  assert.deepEqual([r.account, r.projects[0]!.name, r.projects[0]!.domains, r.projects[0]!.part], ['fox.example', 'fox.example', ['fox.example', 'docs.fox.example'], true])
  assert.deepEqual(JSON.parse(JSON.stringify(r.projects[0]!.visits)), { until: day(0), span: 3, people: 60, visits: 86, bots: 7, rage: 1.2, broken: 12.5 })
  assert.ok(!JSON.stringify(r).includes('person-7'), 'addresses of pages are not kept')
  assert.equal(asked.length, 2)
  assert.equal(new Headers(asked[0]!.init.headers).get('authorization'), 'Bearer a-made-up-token-for-clarity')
  // Whose site it is was known already, so one question of the ten is enough.
  const before = { projects: r.projects } as Live
  asked.length = 0
  await readAccount('microsoft-clarity', 'a-made-up-token-for-clarity', { now: NOW, before, fetch: world(clarity('fox.example'), asked) })
  assert.equal(asked.length, 1)
  const quiet = await readAccount('microsoft-clarity', 'a-made-up-token-for-clarity', { now: NOW, fetch: world(() => []) })
  assert.deepEqual([quiet.account, quiet.projects[0]!.visits!.visits, quiet.notes.length], ['', 0, 1])
  for (const [status, text] of [[429, /10 questions a day/], [403, /did not accept this token/], [401, /did not accept this token/]] as const)
    await assert.rejects(readAccount('microsoft-clarity', 'a-made-up-token-for-clarity', { fetch: world(() => new Response('', { status })) }), text)
})

test('the numbers find their app by the id in the code or by address, and say when something is wrong', async () => {
  const s = await startServer()
  try {
    const { vault: v } = await createVault(s.url, 'test-code', 'pw')
    const needs = { at: 1, tools: [], local: [], keys: [], optional: [], commands: [], files: [], phones: {}, tags: [{ provider: 'google-analytics', id: 'G-1A2B3C4D5E', from: 'index.html' }] }
    const tide = await v.create({ kind: 'app', name: 'High Water', slug: 'high-water', status: 'live', needs })
    const fox = await v.create({ kind: 'app', name: 'Fox', slug: 'invoices', status: 'live' })
    await v.create({ kind: 'environment', appId: tide, name: 'production', type: 'production', url: 'https://tidewatch.example' })
    await v.create({ kind: 'environment', appId: fox, name: 'production', type: 'production', url: 'https://fox.example' })
    const first = await readAccount('google-analytics', FILE, { now: NOW, fetch: world(google()) })
    const g = await addConnection(v, newId, { provider: 'google-analytics', secret: FILE, first, now: NOW })
    const both = { now: NOW, fetch: world(clarity('fox.example')) }
    const c = await addConnection(v, newId, { provider: 'microsoft-clarity', secret: 'a-made-up-token-for-clarity', first: await readAccount('microsoft-clarity', 'a-made-up-token-for-clarity', both), now: NOW })
    assert.deepEqual(liveRows(v.data).map((r) => [r.id, r.app?.name]), [['properties/111', 'High Water'], ['properties/222', undefined], ['sc-domain:tidewatch.example', 'High Water'], ['https://blog.fox.example/', undefined], ['project', 'Fox']])
    const seen = allVisits(v.data)
    assert.deepEqual([seen.get(tide)!.google!.people, seen.get(tide)!.search!.clicks, seen.get(tide)!.clarity, seen.get(fox)!.clarity!.visits], [15, 4, undefined, 86])
    assert.equal(appLive(v.data, tide).rows.length, 0, 'what counts visitors is no release')
    assert.ok(findIssues(v.data, NOW).some((i) => i.title === 'Fox: a script failed in 12.5% of the visits' && i.link === 'apps/invoices/visitors'))

    // Two apps with the same id, as after copying a page: then the address decides.
    await v.create({ kind: 'app', name: 'Copy', slug: 'copy', status: 'live', needs })
    assert.equal(liveRows(v.data)[0]!.app?.name, 'High Water')

    // A second site without visitors has no name yet, and another token may be of another site.
    const other = await addConnection(v, newId, { provider: 'microsoft-clarity', secret: 'another-made-up-clarity-token', first: await readAccount('microsoft-clarity', 'another-made-up-clarity-token', { now: NOW, fetch: world(() => []) }), now: NOW })
    assert.equal(v.get<Connection>(other)!.name, 'Microsoft Clarity 2')
    await replaceToken(v, c, 'a-made-up-token-of-tidewatch')
    await refresh(v, c, { now: NOW, fetch: world(clarity('tidewatch.example')) })
    assert.equal(allVisits(v.data).get(tide)!.clarity!.visits, 86)
    assert.equal(allVisits(v.data).has(fox), false)
    await refresh(v, g, { now: NOW, fetch: world(google({ '/token': new Response('{}', { status: 400 }) })) })
    const l = v.data.live.find((x) => x.connectionId === g)!
    assert.match(l.error!, /did not accept this key/)
    assert.equal(l.projects.length, 4, 'what was known stays')
  } finally {
    await s.stop()
  }
})

test('several sites of one app are added day by day, and a script that got lost is noticed', () => {
  const at = { rev: 1, updatedAt: 1, hasSecret: true }
  const site = (id: string, until: string, days: number[], people: number) => ({ id, name: id, visits: { until, span: 28, people, before: 10, visits: 1, views: 2, days } })
  const of = (projects: object[]) => toData([
    { ...at, id: 'a', kind: 'app', name: 'App', slug: 'app', status: 'live' }, { ...at, id: 'c', kind: 'connection', provider: 'google-analytics', name: 'G', projects: { one: 'a', two: 'a' } },
    { ...at, id: 'l', kind: 'live', connectionId: 'c', at: 1, account: 'x', notes: [], projects, events: [], costs: [], domains: [], alerts: [] },
  ] as unknown as Rec<Live>[])
  const x = allVisits(of([site('one', '2027-03-09', [1, 2, 3], 5), site('two', '2027-03-10', [10, 20, 30], 7)])).get('a')!.google!
  assert.deepEqual([x.until, x.people, x.days.slice(-2)], ['2027-03-09', 12, [12, 23]], 'the same day of both sites is added')
  const days = Array.from({ length: 28 }, () => 9)
  const lost = allVisits(of([site('one', '2027-03-09', [...days.slice(3), 0, 0, 0], 200)])).get('a')!
  assert.equal(wentQuiet(lost), true)
  assert.ok(findIssues(of([site('one', '2027-03-09', [...days.slice(3), 0, 0, 0], 200)]), NOW).some((i) => /counted nobody for 3 days/.test(i.title)))
  for (const ok of [days, [...days.slice(3), 0, 1, 0], [...Array.from({ length: 25 }, () => 1), 0, 0, 0], Array.from({ length: 28 }, () => 0)]) assert.equal(wentQuiet(allVisits(of([site('one', '2027-03-09', ok, 1)])).get('a')!), false)
  assert.deepEqual([change(15, 30), change(33, 30), change(5, 3), change(5)], [-50, 10, undefined, undefined])
})
