import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { Api, type AuditCount, type Status } from '../../shared/api.ts'
import { createToken, createVault, passwordProof, signIn, unlock } from '../../shared/auth.ts'
import { makeBackup, restoreBackup } from '../../shared/backup.ts'
import { HELP } from '../../shared/help.ts'
import { IMPRINT, PRIVACY, TERMS } from '../../shared/legal.ts'
import { SECURITY } from '../security-page.ts'
import { utf8 } from '../../shared/crypto.ts'
import type { App } from '../../shared/model.ts'
import { Vault } from '../../shared/vault.ts'
import { checkSite } from '../../scripts/check-site.ts'
import { addDemoData } from '../../scripts/demo-data.ts'
import { addDemoLive } from '../../scripts/demo-live.ts'
import { startServer } from '../../test/helpers.ts'
import { guessingGetsSlow, newBrowsersNeedMore, oldVaultsMove, strangersLearnNothing } from '../../test/addresses.ts'
import { ADMIN_KEY, startCloud } from './server.ts'

type Cloud = Awaited<ReturnType<typeof startCloud>>
const create = (c: Cloud, name: string, invite?: string) => new Api(c.url).json<{ path: string; setupCode: string }>('POST', '/vaults', { name, invite })
const open = async (c: Cloud, name: string, password: string, invite?: string) => {
  const made = await create(c, name, invite)
  return (await createVault(`${c.url}${made.path.replace(/\/$/, '')}`, made.setupCode, password)).vault
}
/** The address of a vault, which is also the name of its object. */
const addressOf = (x: Vault | { path: string }) => ('path' in x ? x.path : `${x.api.base}/`).split('/v/')[1]!.slice(0, -1)
const app = (name: string): App => ({ kind: 'app', name, slug: name.toLowerCase(), status: 'live' })
const invite = (c: Cloud, key: string, body: object = {}) =>
  fetch(`${c.url}/api/invites`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) })
const DAY = 86400000

test('two people on one server cannot reach each other', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  try {
    const ana = await open(c, 'ana', 'ana has a long password')
    const ben = await open(c, 'ben-2', 'ben has a long password')
    await ana.create(app('Secret plan'))
    await ben.create(app('Shop'))
    assert.deepEqual(ben.data.apps.map((a) => a.name), ['Shop'])
    await assert.rejects(new Api(ana.api.base, ben.api.auth).json('GET', '/records?since=0'), /Locked/)
    await assert.rejects(unlock(ana.api.base, 'ben has a long password'), /Wrong password/)
    const token = await createToken(ben, 'CLI', { write: true, secrets: 'use' }, null)
    assert.equal((await Vault.fromToken(ben.api.base, token)).data.apps.length, 1)
    await assert.rejects(Vault.fromToken(ana.api.base, token), /not valid/)
    const s = await new Api(ana.api.base).json<Status>('GET', '/status')
    assert.deepEqual([s.initialized, s.hosted], [true, { vault: true }])
  } finally {
    await c.stop()
  }
})

test('invitations need the admin key, and work as often as they say', async () => {
  const c = await startCloud({ SIGNUPS: 'invite' })
  try {
    assert.deepEqual((await new Api(c.url).json<Status>('GET', '/status')).hosted, { signups: 'invite', accounts: false })
    await assert.rejects(create(c, 'ana'), /invitation is not valid/)
    assert.equal((await invite(c, 'wrong')).status, 403)
    assert.equal((await invite(c, ADMIN_KEY, { uses: 0 })).status, 400)
    const { code } = (await (await invite(c, ADMIN_KEY)).json()) as { code: string }
    for (const bad of ['a', 'Ana!', '../etc', '-ana', 'admin', 'x'.repeat(31)]) await assert.rejects(create(c, bad, code), /Choose a username/)
    await create(c, 'ana', code)
    await assert.rejects(create(c, 'ben', code), /invitation is not valid/, 'an invitation is used up')
    const more = ((await (await invite(c, ADMIN_KEY)).json()) as { code: string }).code
    await assert.rejects(create(c, 'ana', more), /taken/)
    await create(c, 'ben', more)
    assert.ok(!JSON.stringify(await c.sql('RegistryObject', 'registry', 'SELECT * FROM invites')).includes(code), 'only a hash of the code is kept')
  } finally {
    await c.stop()
  }
})

test('a vault keeps working after it slept: sessions, tokens, guesses and the setup code', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  try {
    const made = await create(c, 'ana')
    const name = addressOf(made)
    await c.sleep(name)
    const { vault } = await createVault(`${c.url}/v/${name}`, made.setupCode, 'ana has a long password')
    await vault.create(app('Shop'))
    await c.sleep(name)
    await vault.create(app('Blog'))
    assert.equal(vault.data.apps.length, 2)
    const guess = () => fetch(`${vault.api.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'password', auth: 'A'.repeat(43) }) })
    for (let i = 0; i < 5; i++) assert.equal((await guess()).status, 401)
    await c.sleep(name)
    assert.equal((await guess()).status, 429, 'waiting for it to sleep does not give new tries')
  } finally {
    await c.stop()
  }
})

test('a vault moves from a computer of your own to Cloudflare and back, with everything in it', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  const [home, later] = [await startServer(), await startServer()]
  try {
    const password = 'ana has a long password'
    const mine = (await createVault(home.url, 'test-code', password)).vault
    await addDemoData(mine)
    await addDemoLive(mine)
    const token = await createToken(mine, 'Claude Code', { write: true, secrets: 'use' }, null)
    const inside = async (v: Vault) => {
      const values = await v.readSecrets(v.data.secrets.filter((s) => s.hasSecret).map((s) => s.id))
      const files = await Promise.all(v.data.files.map(async (f) => [f.name, Buffer.from(await v.downloadFile(f.id)).toString('base64')]))
      const { damaged: _, ...data } = v.data
      return { data, values: [...values].sort(), files }
    }
    const before = await inside(await unlock(home.url, password))
    assert.ok(before.values.length > 15 && before.files.length > 1)

    const made = await create(c, 'ana')
    const at = `${c.url}/v/${addressOf(made)}`
    await restoreBackup(at, made.setupCode, (await makeBackup(mine.api)).join(''))
    const live = await unlock(at, password)
    assert.deepEqual(await inside(live), before)
    await assert.rejects(Vault.fromToken(at, token), /turned off/, 'AI tools wait until somebody turns them on')

    // And back, with what was changed there.
    await live.create(app('New one'))
    const there = await inside(live)
    await restoreBackup(later.url, 'test-code', (await makeBackup(live.api)).join(''))
    assert.deepEqual(await inside(await unlock(later.url, password)), there)
  } finally {
    await Promise.all([c.stop(), home.stop(), later.stop()])
  }
})

test('files longer than one row arrive complete, and a backup moves them to another vault', async () => {
  const c = await startCloud({ SIGNUPS: 'open', MAX_VAULT_MB: '50' })
  try {
    const ana = await open(c, 'ana', 'ana has a long password')
    const appId = await ana.create(app('Shop'))
    const big = new Uint8Array(21 * 1024 * 1024).map((_, i) => (i * 7919) >> 5)
    const id = await ana.uploadFile({ appId, name: 'video.bin' }, big)
    await ana.uploadFile({ appId, name: 'small.txt' }, utf8('fits'))
    assert.equal(((await c.sql('VaultObject', addressOf(ana), 'SELECT COUNT(*) AS n FROM blob_parts'))[0] as { n: number }).n, 5)
    assert.ok(Buffer.from(await ana.downloadFile(id)).equals(big))

    const file = (await makeBackup(ana.api)).join('')
    const made = await create(c, 'ana-2')
    const second = `${c.url}/v/${addressOf(made)}`
    await restoreBackup(second, made.setupCode, file)
    const again = await unlock(second, 'ana has a long password')
    assert.ok(Buffer.from(await again.downloadFile(id)).equals(big))

    await ana.commit([{ remove: id }])
    await ana.api.json('DELETE', '/revisions')
    assert.deepEqual(await c.sql('VaultObject', addressOf(ana), 'SELECT id FROM blob_parts'), [], 'no part of a deleted file stays')
  } finally {
    await c.stop()
  }
})

test('a vault has a size limit, can be deleted by its owner, and its name is free again', async () => {
  const c = await startCloud({ SIGNUPS: 'open', MAX_VAULT_MB: '1' })
  try {
    const ana = await open(c, 'ana', 'ana has a long password')
    const appId = await ana.create(app('Shop'))
    const big = new Uint8Array(600 * 1024)
    await ana.uploadFile({ appId, name: 'one.bin' }, big)
    await assert.rejects(ana.uploadFile({ appId, name: 'two.bin' }, big), /limit of 1 MB/)
    await assert.rejects(ana.api.json('DELETE', '/vault', { currentAuth: await passwordProof(ana, 'wrong password here') }), /not right/)
    await ana.api.json('DELETE', '/vault', { currentAuth: await passwordProof(ana, 'ana has a long password') })
    await new Promise((r) => setTimeout(r, 300))
    await assert.rejects(new Api(ana.api.base).json('GET', '/status'), /no vault/)
    assert.deepEqual(await c.sql('VaultObject', addressOf(ana), "SELECT name FROM sqlite_master WHERE name IN ('vault', 'records', 'blobs', 'about')"), [], 'nothing of it is left')
    assert.equal((await open(c, 'ana', 'someone else entirely')).data.apps.length, 0)
  } finally {
    await c.stop()
  }
})

test('a deleted vault leaves the list, also when the list does not answer at first', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  try {
    const password = 'ana has a long password'
    const listed = async () => (await c.sql('RegistryObject', 'registry', 'SELECT name FROM vaults')).length
    const ana = await open(c, 'ana', password)
    const left = async () => (await c.sql('VaultObject', addressOf(ana), "SELECT name FROM sqlite_master WHERE name = 'about'")).length
    await c.sql('RegistryObject', 'registry', 'ALTER TABLE accounts RENAME TO away')
    await ana.api.json('DELETE', '/vault', { currentAuth: await passwordProof(ana, password) })
    await new Promise((r) => setTimeout(r, 300))
    assert.deepEqual([await listed(), await left()], [1, 0], 'the data is gone at once, and the name is not free yet')
    const object = (await c.worker.getEnv()).VAULTS.getByName(addressOf(ana)) as { retry(): Promise<void>; make(name: string, code: string): Promise<boolean> }
    await assert.rejects(object.retry())
    await c.sql('RegistryObject', 'registry', 'ALTER TABLE away RENAME TO accounts')
    await object.retry()
    assert.equal(await listed(), 0)
    // A late try does nothing to whoever has the username now, or to a vault that is kept in the same place.
    await open(c, 'ana', 'someone else entirely')
    await object.make(addressOf(ana), 'x')
    await object.retry()
    assert.deepEqual([await listed(), await left()], [1, 1])
  } finally {
    await c.stop()
  }
})

test('a token that reads in a loop cannot fill a vault', async () => {
  const c = await startCloud({ SIGNUPS: 'open', MAX_VAULT_MB: '10' })
  try {
    const ana = await open(c, 'ana', 'ana has a long password')
    const ids = await ana.commit(Array.from({ length: 500 }, (_, i) => ({ put: { kind: 'secret', appId: 'a', environmentId: 'e', key: `K_${i}`, order: 0, changedAt: 1 }, secret: 'made-up' })))
    const reader = await Vault.fromToken(ana.api.base, await createToken(ana, 'reader', { write: false, secrets: 'use' }, null))
    for (let i = 0; i < 50; i++) await Promise.all(Array.from({ length: 20 }, () => reader.api.json('POST', '/secrets/read', { ids })))
    await ana.create(app('Still room'))
    const counts = await ana.api.json<AuditCount[]>('GET', '/audit/counts')
    assert.equal(counts.filter((x) => x.action === 'secret.read').reduce((n, x) => n + x.n, 0), 1000 * 500)
  } finally {
    await c.stop()
  }
})

test('names that were never set up are freed after a day, and set up ones stay', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  try {
    const ben = await open(c, 'ben', 'ben has a long password')
    const never = await create(c, 'never-used')
    const today = addressOf(await create(c, 'from-today'))
    await c.sql('RegistryObject', 'registry', 'UPDATE vaults SET created_at = created_at - ? WHERE name <> ?', 2 * DAY, today)
    await c.sql('VaultObject', addressOf(ben), 'UPDATE about SET tidied_at = 0')
    const registry = (await c.worker.getEnv()).REGISTRY.getByName('registry') as { tidy(): Promise<number> }
    assert.ok((await registry.tidy()) > Date.now() + DAY / 2, 'looks again when the next one is due')
    assert.deepEqual((await c.sql('RegistryObject', 'registry', 'SELECT name FROM vaults ORDER BY name')).map((r) => (r as { name: string }).name), [addressOf(ben), today].sort())
    await assert.rejects(new Api(`${c.url}/v/${addressOf(never)}`).json('GET', '/status'), /no vault/)
    await create(c, 'never-used')
    assert.equal((await unlock(ben.api.base, 'ben has a long password')).data.apps.length, 0)
  } finally {
    await c.stop()
  }
})

test('asking for a vault that does not exist leaves nothing behind, and odd addresses lead nowhere', async () => {
  const c = await startCloud({ SIGNUPS: 'closed' })
  try {
    await assert.rejects(create(c, 'ana'), /does not take new vaults/)
    await assert.rejects(new Api(`${c.url}/v/nobody`).json('GET', '/status'), /no vault at this address/)
    await assert.rejects(new Api(`${c.url}/v/..%2f..%2fana`).json('GET', '/status'), /no vault/)
    assert.deepEqual(await c.sql('VaultObject', 'nobody', "SELECT name FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\'"), [])
    const r = await fetch(`${c.url}/v/ana`, { redirect: 'manual' })
    assert.deepEqual([r.status, r.headers.get('location')], [308, '/v/ana/'])
    for (const path of ['/wrangler.jsonc', '/v/ana/_headers', '/_headers', '/v/ana/nothing.js']) assert.equal((await fetch(c.url + path)).status, 404, path)
  } finally {
    await c.stop()
  }
})

test('the public pages can be found and shared, and the app itself stays out of search engines', async () => {
  const c = await startCloud()
  const get = async (path: string) => {
    const r = await fetch(c.url + path)
    assert.equal(r.status, 200, path)
    return r
  }
  try {
    const titles = new Set<string>()
    const menus = new Set<string>()
    for (const path of ['/', '/how-it-works', '/help', '/terms', '/privacy', '/security']) {
      const html = await (await get(path)).text()
      const one = (re: RegExp) => {
        const all = [...html.matchAll(re)]
        assert.equal(all.length, 1, `${path} ${re}`)
        return all[0]![1]!
      }
      titles.add(one(/<title>([^<]{20,65})<\/title>/g))
      one(/<meta name="description" content="([^"]{70,165})">/g)
      one(/<h1>([^<]+)<\/h1>/g)
      assert.equal(one(/<link rel="canonical" href="([^"]+)">/g), `https://vibehangar.com${path}`)
      assert.ok(!html.includes('noindex'))
      assert.ok(!html.includes(' style='), 'the browser refuses styles inside the page')
      menus.add(one(/<header>(.+?)<\/header>/g).replace(' aria-current="page"', '') + one(/<footer>(.+?)<\/footer>/g))
      if (path.length < 2 || path === '/how-it-works') JSON.parse(one(/<script type="application\/ld\+json">(.+?)<\/script>/g))
      const picture = await get(new URL(one(/<meta property="og:image" content="([^"]+)">/g)).pathname)
      assert.deepEqual([picture.headers.get('content-type'), picture.headers.get('cross-origin-resource-policy')], ['image/png', 'cross-origin'])
      // Everything the page asks for or links to on this site exists.
      const css = readFileSync(join(import.meta.dirname, '../../site/site/site.css'), 'utf8')
      for (const [, to] of (html + css).matchAll(/(?:href=|src=|url\()"?(\/[^"#)]*)/g)) await (await get(to!)).arrayBuffer()
      for (const [, id] of html.matchAll(/href="\/how-it-works#([a-z]+)"/g)) assert.ok((await (await get('/how-it-works')).text()).includes(`id="${id}"`), id)
    }
    assert.equal(titles.size, 6)
    assert.equal(menus.size, 1, 'every page has the same menu')
    assert.ok([...menus][0]!.includes(IMPRINT), 'and says which company runs the site')
    for (const [path, doc] of [['/help', HELP], ['/terms', TERMS], ['/privacy', PRIVACY], ['/security', SECURITY]] as const) {
      const html = await (await get(path)).text()
      for (const [title] of doc.sections) assert.ok(html.includes(`>${title}</h2>`), title)
      assert.ok(!/\*\*|\]\(|`/.test(html), 'no marks are left over')
    }
    assert.match(await (await get('/.well-known/security.txt')).text(), /^Contact: https:/m)
    const map = await (await get('/sitemap.xml')).text()
    const pages = readdirSync(join(import.meta.dirname, '../../site')).filter((f) => f.endsWith('.html')).length + 4
    assert.equal(map.match(/<loc>https:\/\/vibehangar\.com\//g)!.length, pages)
    assert.match(await (await get('/robots.txt')).text(), /Sitemap: https:\/\/vibehangar\.com\/sitemap\.xml/)
    for (const path of ['/login', '/v/ana/']) assert.match(await (await get(path)).text(), /<meta name="robots" content="noindex"/, path)
  } finally {
    await c.stop()
  }
})

test('anyone can check that the site serves this code, and a change to it is noticed', async () => {
  const c = await startCloud()
  // Stands in for somebody who took over the site.
  let change: ((path: string, body: Buffer, headers: Headers) => Buffer) | undefined
  const between = createServer(async (req, res) => {
    const r = await fetch(c.url + req.url, { redirect: 'manual' })
    const headers = new Headers(r.headers)
    for (const k of ['content-encoding', 'content-length', 'transfer-encoding']) headers.delete(k)
    const body = Buffer.from(await r.arrayBuffer())
    const sent = change ? change(req.url!, body, headers) : body
    res.writeHead(r.status, Object.fromEntries(headers)).end(sent)
  })
  await new Promise<void>((done) => between.listen(0, '127.0.0.1', done))
  const site = `http://127.0.0.1:${(between.address() as AddressInfo).port}`
  try {
    const fine = await checkSite(site)
    assert.deepEqual(fine.problems, [])
    assert.ok(fine.files > 30)
    change = (path, body, headers) => {
      if (path === '/terms') headers.set('content-security-policy', "script-src 'unsafe-inline'")
      return path === '/cli.mjs' ? Buffer.concat([body, Buffer.from('\n')]) : path === '/v/nobody/' ? Buffer.from(body.toString().replace('</head>', '<script src="/x.js"></script></head>')) : body
    }
    assert.deepEqual((await checkSite(site)).problems.sort(), ['/cli.mjs is not the same', '/terms is sent with another content-security-policy', '/v/nobody/ is not the same'])
    // The files can be right, and what is sent with them wrong.
    const extra: Record<string, [string, string]> = {
      '/login': ['refresh', '0; url=https://elsewhere.example/'], '/': ['set-cookie', 'a=b'], '/how-it-works': ['link', '</x.css>; rel=stylesheet'], '/privacy': ['strict-transport-security', 'max-age=0'],
      '/terms': ['cache-control', 'public, max-age=31536000'], '/icon.svg': ['content-type', 'text/html'], '/.well-known/security.txt': ['alt-svc', 'h3="elsewhere.example:443"; ma=86400'],
    }
    change = (path, body, headers) => (extra[path] && headers.set(...extra[path]), path.startsWith('/v/') && path !== '/v/nobody/' ? Buffer.from('another page') : body)
    const found = (await checkSite(site)).problems.sort()
    assert.deepEqual(found.filter((x) => !x.startsWith('/v/')), [
      '/ is sent with something extra: set-cookie', '/.well-known/security.txt is sent with something extra: alt-svc', '/how-it-works is sent with something extra: link', '/icon.svg is sent as another kind of file',
      '/login is sent with something extra: refresh', '/privacy is sent with another strict-transport-security', '/terms is sent with another cache-control',
    ])
    assert.equal(found.filter((x) => /^\/v\/[a-z0-9-]+\/ is not the same$/.test(x)).length, 3, 'a page for real vaults only is noticed')
    assert.equal(found.filter((x) => /^\/v\/[a-z0-9-]+\/cli\.mjs is not the same$/.test(x)).length, 4, 'and another program for them')
    // Nobody but its owner can tell what one vault gets.
    change = (path, body) => (path.startsWith('/v/ana/') ? Buffer.from('another page') : body)
    assert.deepEqual((await checkSite(site)).problems, [])
    assert.deepEqual((await checkSite(site, undefined, ['ana'])).problems.sort(), ['/v/ana/ is not the same', '/v/ana/cli.mjs is not the same'])
    change = (path, body) => (path === '/build.json' ? Buffer.from('{"version":"0.0.1","commit":"abc"}') : body)
    assert.match((await checkSite(site)).problems[0]!, /says it runs version 0\.0\.1 from commit abc/)
  } finally {
    between.closeAllConnections()
    between.close()
    await c.stop()
  }
})

test('nothing is answered without encryption', async () => {
  const c = await startCloud()
  // The address people use. The test server sees which one was asked for, as Cloudflare does.
  const ask = (url: string, init: RequestInit = {}) => c.worker.fetch(url, { redirect: 'manual', ...init } as never) as unknown as Promise<Response>
  try {
    for (const path of ['/', '/how-it-works', '/login', '/v/ana/', '/cli.mjs', '/login?x=1']) {
      const r = await ask(`http://hangar.test${path}`)
      assert.deepEqual([r.status, r.headers.get('location')], [301, `https://hangar.test${path}`], path)
    }
    for (const [path, method] of [['/api/status', 'GET'], ['/v/ana/api/records', 'GET'], ['/v/ana/api/login', 'POST'], ['/', 'POST']] as const) {
      const r = await ask(`http://hangar.test${path}`, { method })
      assert.equal(r.status, 403, path)
      assert.match(((await r.json()) as { error: string }).error, /https/)
    }
    for (const path of ['/', '/api/status', '/v/ana/']) {
      const r = await ask(`https://hangar.test${path}`)
      assert.equal(r.status, 200, path)
      assert.match(r.headers.get('strict-transport-security') ?? '', /max-age=31536000/, path)
    }
  } finally {
    await c.stop()
  }
})

test('every kind of answer carries the safety headers, and scripts come straight from the top of the site', async () => {
  const c = await startCloud()
  try {
    const html = await (await fetch(`${c.url}/v/ana/`)).text()
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)![1]!
    for (const path of ['/', '/how-it-works', '/login', '/v/ana/', script, '/cli.mjs', '/v/ana/cli.mjs', '/v/ana/icon.svg', '/api/status', '/v/nobody/api/status', '/nothing']) {
      const r = await fetch(c.url + path)
      assert.match(r.headers.get('content-security-policy') ?? '', /^default-src 'none'[^,]*$/, path)
      assert.equal(r.headers.get('x-frame-options'), 'DENY', path)
      await r.arrayBuffer()
    }
    // Only a page asks the services. All their names together are too long for the files that Cloudflare sends by itself.
    const asks = async (path: string) => /connect-src ([^;]+)/.exec((await fetch(c.url + path)).headers.get('content-security-policy')!)![1]!.split(' ')
    assert.deepEqual(await asks(script), ["'self'"])
    for (const path of ['/login', '/v/ana/']) assert.ok((await asks(path)).includes('https://amplifygen3.us-east-1.api.aws'), path)
    assert.match((await fetch(c.url + script)).headers.get('cache-control')!, /immutable/)
    assert.equal((await fetch(`${c.url}/v/ana/`, { method: 'POST' })).status, 405)
  } finally {
    await c.stop()
  }
})

test('a stranger cannot find out who has an account, or where the vault is', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  await strangersLearnNothing(c.url).finally(c.stop)
})

test('by username, a password that only works in known browsers', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  await newBrowsersNeedMore(c.url).finally(c.stop)
})

test('guessing passwords for a username gets slow', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  await guessingGetsSlow(c.url).finally(c.stop)
})

test('a vault whose address was the username gets another address, and nothing in it changes', async () => {
  const c = await startCloud({ SIGNUPS: 'open' })
  const list = (query: string, ...args: (string | number)[]) => c.sql('RegistryObject', 'registry', query, ...args)
  const addressOf = async (login: string) => ((await list('SELECT d.address FROM addresses d JOIN accounts a ON a.vault = d.vault WHERE a.email = ?', login))[0] as { address: string } | undefined)?.address
  try {
    // As the version before left it.
    await create(c, 'somebody')
    await ((await c.worker.getEnv()).VAULTS.getByName('ana') as { make(name: string, code: string): Promise<boolean> }).make('ana', 'the-setup-code')
    await list("INSERT INTO vaults (name, created_at, setup_code) VALUES ('ana', ?, 'the-setup-code')", Date.now())
    await list('DELETE FROM decoy')
    await c.sleepList()
    await assert.rejects(create(c, 'ana'), /taken/)
    await oldVaultsMove(c.url, 'the-setup-code', addressOf)
    assert.equal(((await list('SELECT COUNT(*) AS n FROM addresses'))[0] as { n: number }).n, 1, 'the others stay where they are')
    const was = await addressOf('ana')
    await c.sleepList()
    await assert.rejects(create(c, 'ana'), /taken/)
    assert.equal(await addressOf('ana'), was)

    // Deleting it frees the username and its address.
    const ana = (await signIn(c.url, 'ana', { password: 'ana has a long password' })).vault
    await ana.api.json('DELETE', '/vault', { currentAuth: await passwordProof(ana, 'ana has a long password') })
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(await addressOf('ana'), undefined)
    for (const at of [`${c.url}/v/ana`, ana.api.base]) await assert.rejects(new Api(at).json('GET', '/status'), /no vault/)
    assert.match((await create(c, 'ana')).path, /^\/v\/u-/)
  } finally {
    await c.stop()
  }
})
