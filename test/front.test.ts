import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createFront, patience } from '../server/front.ts'
import { createToken, createVault, unlock } from '../shared/auth.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const listen = async (t: TestContext, handler: RequestListener) => {
  const server = createServer(handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => (server.closeAllConnections(), server.close()))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
/** A page of our own in front of a vault somewhere else. */
async function front(t: TestContext, vault: string) {
  const dir = mkdtempSync(join(tmpdir(), 'vh-front-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>Mine</title></head></html>')
  writeFileSync(join(dir, 'assets/app.js'), 'mine')
  const f = createFront({ vault, webDir: dir })
  return { url: (await listen(t, (q, s) => void f.handler(q, s))) + f.home, f }
}

test('the page comes from this computer, and the vault from the other server', async (t) => {
  const s = await startServer()
  t.after(s.stop)
  const { vault } = await createVault(s.url, 'test-code', 'pw')
  const id = await vault.create({ kind: 'secret', appId: 'a', environmentId: 'e', key: 'KEY', order: 0, changedAt: 1 }, 'the value of it')
  const { url, f } = await front(t, `${s.url}/`)
  assert.equal(f.at, s.url)

  const v = await unlock(url, 'pw')
  assert.equal((await v.readSecrets([id])).get(id), 'the value of it')
  const big = new Uint8Array(3e6).map((_, i) => i % 251)
  assert.deepEqual(await v.downloadFile(await v.uploadFile({ appId: 'a', name: 'x.jks' }, big)), big)
  assert.equal((await Vault.fromToken(url, await createToken(v, 'AI', { write: false, secrets: 'none' }, null))).data.secrets.length, 1)
  await assert.rejects(unlock(url, 'not it'), /Wrong password/)

  const page = await fetch(`${url}/`)
  assert.match(await page.text(), new RegExp(`<title>Mine</title>`))
  assert.match(page.headers.get('content-security-policy')!, /connect-src 'self'/)
  assert.ok((await (await fetch(`${url}/`)).text()).includes(`<meta name="vibehangar-server" content="${new URL(s.url).origin}" />`))
  assert.equal(await (await fetch(`${url}/assets/app.js`)).text(), 'mine')
  // The short address leads to the vault.
  assert.equal(new URL((await fetch(new URL('/', url))).url).pathname, new URL(`${s.url}/`).pathname)
  assert.equal((await fetch(new URL('/api/health', url))).status, 200)
})

test('nothing that the other server sends can run as a page, or lead somewhere else', async (t) => {
  const asked: string[] = []
  const other = await listen(t, (q, r) => {
    asked.push(`${q.method} ${q.url} ${q.headers.cookie ?? ''}${q.headers.authorization ?? ''}`)
    if (q.url!.includes('away')) return void r.writeHead(302, { Location: 'https://example.com/' }).end()
    r.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src *", 'Set-Cookie': 'a=b' }).end('<script>alert(1)</script>')
  })
  const { url } = await front(t, `${other}/v/shop`)
  const r = await fetch(`${url}/api/records?since=5`, { headers: { Cookie: 'mine=1', Authorization: 'Bearer x' } })
  assert.deepEqual([r.headers.get('content-type'), r.headers.get('set-cookie'), r.headers.get('x-content-type-options')], ['application/octet-stream', null, 'nosniff'])
  assert.match(r.headers.get('content-security-policy')!, /default-src 'none'/)
  assert.equal((await fetch(`${url}/api/away`)).status, 502)
  assert.match(await (await fetch(`${url}/`)).text(), /Mine/)
  assert.match(await (await fetch(`${url}/assets/app.js`)).text(), /mine/)
  assert.equal((await fetch(`${url}/assets/other.js`)).status, 404)
  assert.deepEqual(asked, ['GET /v/shop/api/records?since=5 Bearer x', 'GET /v/shop/api/away '], 'only questions for the vault go there')
})

test('a vault is only reached with encryption, and a server that is away is named', async (t) => {
  for (const vault of ['http://vibehangar.com/v/x', 'vibehangar.com/v/x', 'ftp://a', 'http://localhost.example.com', '']) assert.throws(() => createFront({ vault, webDir: '.' }), /VAULT must be the address of your vault/, vault)
  const gone = await listen(t, () => {})
  const { url } = await front(t, gone.replace(/\d+$/, '9'))
  const r = await fetch(`${url}/api/status`)
  assert.equal(r.status, 502)
  assert.match(((await r.json()) as { error: string }).error, /127\.0\.0\.1:9 does not answer/)
})

test('it only answers to names of this computer, so no website can use it by letting its own name point here', async (t) => {
  let asked = 0
  const other = await listen(t, (_, r) => void (asked++, r.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')))
  const f = createFront({ vault: `${other}/v/u-nobody-knows`, webDir: '/none', publicUrl: 'https://vault.ana.example/' })
  const port = Number(new URL(await listen(t, (q, s) => void f.handler(q, s))).port)
  const ask = (Host: string, path = '/') => new Promise<[number, string]>((done, no) => request({ host: '127.0.0.1', port, path, headers: { Host } }, (r) => (r.resume(), done([r.statusCode!, String(r.headers.location)]))).on('error', no).end())
  for (const name of ['localhost', `localhost:${port}`, '127.0.0.1:7420', '192.168.1.20', '[::1]:7420', 'nas:7420', 'ana-mac.local', 'vault.ana.example']) assert.deepEqual(await ask(name), [302, '/v/u-nobody-knows/'], name)
  for (const name of ['evil.example', `evil.example:${port}`, 'localhost.evil.example', '127.0.0.1.evil.example', 'ana.example', 'x y']) for (const path of ['/', '/v/u-nobody-knows/api/status']) assert.deepEqual(await ask(name, path), [421, 'undefined'], name)
  assert.equal(asked, 0)
  assert.equal((await ask('evil.example', '/api/health'))[0], 200)
})

test('a page for another server is not taken for the one that the browser has, and large files get more time', async (t) => {
  const [a, b] = [await front(t, 'https://one.example/'), await front(t, 'https://two.example/')]
  const tag = (await fetch(`${a.url}/`)).headers.get('etag')!
  const again = (url: string) => fetch(`${url}/`, { headers: { 'If-None-Match': tag } })
  assert.equal((await again(a.url)).status, 304)
  const r = await again(b.url)
  assert.equal(r.status, 200)
  assert.match(await r.text(), /content="https:\/\/two\.example"/)
  assert.ok(patience(0) === 120000 && patience(32 * 1024 * 1024 + 1) > 400000)
})
