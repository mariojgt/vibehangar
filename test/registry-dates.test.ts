import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createToken, createVault } from '../shared/auth.ts'
import type { Domain } from '../shared/model.ts'
import { boughtName, canLookUp, isLent, lookedUp, lookUp, lookUpAll, REGISTRY_HOSTS } from '../shared/registry.ts'
import { Vault } from '../shared/vault.ts'
import { SECURITY_HEADERS } from '../server/http.ts'
import { startServer } from './helpers.ts'

const answer = (name: string, extra: object = {}) => ({
  objectClassName: 'domain', ldhName: name.toUpperCase(), status: ['client transfer prohibited'],
  events: [{ eventAction: 'registration', eventDate: '2020-01-02T03:04:05Z' }, { eventAction: 'expiration', eventDate: '2027-11-06T23:59:00Z' }],
  nameservers: [{ ldhName: 'ANA.NS.CLOUDFLARE.COM' }, { ldhName: 'bob.ns.cloudflare.com' }],
  entities: [{ roles: ['abuse'] }, { roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Porkbun  LLC\n']]] }],
  ...extra,
})
type Asked = { url: string; init: RequestInit }
const registry = (routes: Record<string, unknown>, asked: Asked[] = []) => (async (url: string, init: RequestInit = {}) => {
  asked.push({ url, init })
  const r = routes[url.split('/domain/')[1]!]
  if (r instanceof Error) throw r
  return typeof r === 'number' ? new Response('<html>', { status: r }) : r ? Response.json(r) : Response.json({ errorCode: 404 }, { status: 404 })
}) as typeof fetch

test('the part of an address that somebody bought', () => {
  for (const [host, name] of [
    ['example.com', 'example.com'], ['https://Shop.Example.com/x?y', 'example.com'], ['a.b.example.co.uk', 'example.co.uk'], ['bbc.co.uk', 'bbc.co.uk'], ['nominet.uk', 'nominet.uk'], ['x.example.uk', 'example.uk'],
    ['shop.example.com.pl', 'example.com.pl'], ['example.dev.', 'example.dev'], ['*.example.com', 'example.com'], ['localhost', 'localhost'], ['www.bücher.com', 'xn--bcher-kva.com'], ['', ''],
    ['https://shop.vercel.app/x', 'shop.vercel.app'], ['www.shop.uk.com', 'shop.uk.com'], ['vercel.app', 'vercel.app'],
  ]) assert.equal(boughtName(host!), name, host)
  for (const host of ['shop.vercel.app', 'https://shop.netlify.app/', 'a.pages.dev', 'x.fly.dev', 'me.github.io', 'x.herokuapp.com', 'x.supabase.co', 'x.ngrok-free.app', 'shop.uk.com', 'shop.gb.net', 'shop.us.org']) assert.equal(canLookUp(host), false, host)
  assert.deepEqual(['shop.vercel.app', 'vercel.app', 'myvercel.app', 'shop.dev'].map(isLent), [true, false, false, false])
  assert.deepEqual(['a.com', 'a.dev', 'a.io', 'a.co.uk', 'a.de', 'a.eu', 'localhost', ''].map(canLookUp), [true, true, true, true, false, false, false, false])
})

test('a registry says when a domain ends, who sold it and where its DNS is', async () => {
  const asked: Asked[] = []
  const r = await lookUp('www.shop.dev', { fetch: registry({ 'shop.dev': answer('shop.dev') }, asked) })
  assert.deepEqual(r, { name: 'shop.dev', expiresOn: '2027-11-06', registrar: 'Porkbun LLC', dnsProvider: 'Cloudflare', warning: undefined })
  assert.equal(asked[0]!.url, 'https://pubapi.registry.google/rdap/domain/shop.dev')
  assert.deepEqual([asked[0]!.init.credentials, asked[0]!.init.referrerPolicy], ['omit', 'no-referrer'])
  await lookUp('shop.xyz', { fetch: registry({ 'shop.xyz': answer('shop.xyz') }, asked) })
  assert.equal(asked[1]!.url, 'https://rdap.centralnic.com/xyz/domain/shop.xyz')
  assert.match((await lookUp('a.com', { fetch: registry({ 'a.com': answer('a.com', { status: ['redemption period'] }) }) })).warning!, /about to be deleted/)
  assert.match((await lookUp('a.com', { fetch: registry({ 'a.com': answer('a.com', { status: ['client hold'] }) }) })).warning!, /switched off/)
})

test('what a registry cannot say is said in words, and a strange answer breaks nothing', async () => {
  const ask = (host: string, r?: unknown) => lookUp(host, { fetch: registry({ [boughtName(host)]: r }) })
  await assert.rejects(ask('a.de'), /registry of \.de does not tell/)
  await assert.rejects(ask('shop.uk.com', answer('uk.com')), /registry of \.uk\.com does not tell/)
  await assert.rejects(ask('shop.vercel.app', answer('vercel.app')), /from a hosting service.*does not end/)
  await assert.rejects(ask('a.com'), /does not know a\.com/)
  await assert.rejects(ask('a.com', 429), /wants fewer questions/)
  await assert.rejects(ask('a.com', 500), /did not say when/)
  await assert.rejects(ask('a.com', 200), /did not say when/)
  await assert.rejects(ask('a.com', new TypeError('fetch failed')), /did not answer/)
  for (const odd of [[], { events: 'x' }, { events: [null, 1] }, answer('a.com', { events: [{ eventAction: 'expiration', eventDate: 5 }] })]) await assert.rejects(ask('a.com', odd), /did not say when/)
  const r = await ask('a.com', answer('a.com', { status: 'x', nameservers: [null, {}], entities: [{ roles: ['registrar'], vcardArray: 'x' }] }))
  assert.deepEqual([r.expiresOn, r.registrar, r.dnsProvider, r.warning], ['2027-11-06', undefined, undefined, undefined])
})

test('all domains at once: one question for each, nothing typed by hand is lost, and one save', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const add = (name: string, more: Partial<Domain> = {}) => vault.create({ kind: 'domain', name, appIds: [], ...more } as Domain)
    const shop = await add('shop.dev', { expiresOn: '2026-11-06', registrar: 'My reseller', notes: 'mine' })
    await add('api.shop.dev')
    await add('right.com', { expiresOn: '2027-11-06', registrar: 'x', dnsProvider: 'y' })
    await add('firma.de')
    const asked: Asked[] = []
    const fetch = registry({ 'shop.dev': answer('shop.dev'), 'right.com': answer('right.com') }, asked)
    const r = await lookUpAll(vault, vault.data.domains, { fetch })
    assert.equal(asked.length, 2)
    assert.equal(lookedUp(r), '2 updated, 1 already right, 1 could not be looked up')
    assert.deepEqual(r.failed.map((f) => f.name), ['firma.de'])
    const { expiresOn, registrar, dnsProvider, notes } = vault.get<Domain>(shop)!
    assert.deepEqual([expiresOn, registrar, dnsProvider, notes], ['2027-11-06', 'My reseller', 'Cloudflare', 'mine'])
    assert.equal(lookedUp(await lookUpAll(vault, vault.data.domains, { fetch })), '3 already right, 1 could not be looked up')
    assert.equal(lookedUp(await lookUpAll(vault, [])), 'No domains to look up')
    // A token that only reads changes nothing.
    const reader = await Vault.fromToken(s.url, await createToken(vault, 'Reader', { write: false, secrets: 'none' }, null))
    await assert.rejects(lookUpAll(reader, reader.data.domains, { fetch: registry({ 'shop.dev': answer('shop.dev', { events: [{ eventAction: 'expiration', eventDate: '2029-01-01' }] }) }) }))
  } finally {
    await s.stop()
  }
})

test('the page may reach each registry, and only over https', () => {
  const allowed = /connect-src ([^;]+)/.exec(SECURITY_HEADERS['Content-Security-Policy']!)![1]!.split(' ')
  for (const h of REGISTRY_HOSTS) {
    assert.match(h, /^https:\/\/[a-z0-9.-]+$/)
    assert.ok(allowed.includes(h), h)
  }
})
