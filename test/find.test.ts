import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findHelp, HELP } from '../shared/help.ts'
import { anchor } from '../shared/legal.ts'
import { find, findable, findApps, findNew, marks, typos, wordsOf } from '../shared/find.ts'
import type { Data } from '../shared/model.ts'

const rec = (x: object) => ({ rev: 1, updatedAt: 1, hasSecret: true, ...x })
const d = {
  apps: [rec({ id: 'a1', kind: 'app', name: 'Tidewatch', slug: 'tidewatch', status: 'live', stack: ['Next.js'], repos: [{ url: 'https://github.com/example/tidewatch' }], localPath: '/code/tidewatch', needs: { tags: [{ provider: 'microsoft-clarity', id: 'abc1def2gh', from: 'app/layout.tsx' }] } }), rec({ id: 'a2', kind: 'app', name: 'Invoice Fox', slug: 'invoice-fox', status: 'live', repos: [] })],
  environments: [rec({ id: 'e1', kind: 'environment', appId: 'a1', name: 'production', type: 'production', url: 'https://tidewatch.example', envFile: '.env.production' }), rec({ id: 'e2', kind: 'environment', appId: 'a1', name: 'local', type: 'local' }), rec({ id: 'e3', kind: 'environment', appId: 'a2', name: 'production', type: 'production' })],
  services: [rec({ id: 's1', kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: ['a1', 'a2'], account: 'ana@example.com', dashboardUrl: 'https://dashboard.stripe.com' }), rec({ id: 's2', kind: 'service', name: 'Old server', provider: 'hetzner', category: 'hosting', appIds: [] })],
  secrets: [
    rec({ id: 'k1', kind: 'secret', appId: 'a1', environmentId: 'e1', key: 'STRIPE_SECRET_KEY', serviceId: 's1', order: 0, changedAt: 1 }), rec({ id: 'k2', kind: 'secret', appId: 'a1', environmentId: 'e2', key: 'STRIPE_SECRET_KEY', serviceId: 's1', order: 0, changedAt: 1 }),
    rec({ id: 'k3', kind: 'secret', appId: 'a2', environmentId: 'e3', key: 'PAYMENTS_TOKEN', serviceId: 's1', order: 0, changedAt: 1 }), rec({ id: 'k4', kind: 'secret', appId: 'a1', environmentId: 'e1', key: 'DATABASE_URL', order: 1, changedAt: 1 }),
  ],
  files: [rec({ id: 'f1', kind: 'file', appId: 'a1', name: 'upload-key.jks', purpose: 'Play Store upload key', path: 'android/app/upload-key.jks', size: 1 })],
  domains: [rec({ id: 'd1', kind: 'domain', name: 'tidewatch.example', appIds: ['a1'], registrar: 'Porkbun', dnsProvider: 'Cloudflare' })],
  tasks: [rec({ id: 't1', kind: 'task', appId: 'a1', title: 'Renew the certificate', done: false, createdAt: 1 }), rec({ id: 't2', kind: 'task', appId: 'a1', title: 'Renew old things', done: true, createdAt: 1 })],
  connections: [rec({ id: 'c1', kind: 'connection', provider: 'github', name: 'My GitHub', projects: {} })],
  live: [], computers: [], settings: { kind: 'settings', currency: 'USD' },
} as unknown as Data
const all = findable(d)
const titles = (q: string) => find(all, q).map((f) => f.title)

test('a question is answered with the thing itself first, and says where it is', () => {
  assert.deepEqual(titles('stripe').slice(0, 2), ['Stripe', 'STRIPE_SECRET_KEY'])
  const key = find(all, 'where is my stripe key?')
  assert.deepEqual(key.map((f) => f.title).sort(), ['PAYMENTS_TOKEN', 'STRIPE_SECRET_KEY'], 'one line for all environments, and a key that only the service gives away')
  const s = key.find((f) => f.title === 'STRIPE_SECRET_KEY')!
  assert.deepEqual([s.where, s.path, s.environments], ['In Tidewatch: local, production', '/code/tidewatch/.env', ['local', 'production']])
  const stripe = find(all, 'which apps use Stripe')[0]!
  assert.deepEqual([stripe.title, stripe.where, stripe.apps.length], ['Stripe', 'Login ana@example.com, used by Tidewatch, Invoice Fox', 2])
  assert.equal(find(all, '.env tidewatch production')[0]!.path, '/code/tidewatch/.env.production')
  assert.equal(titles('keystore')[0] ?? titles('upload key')[0], 'upload-key.jks')
  assert.deepEqual(titles('porkbun'), ['tidewatch.example'])
  assert.equal(titles('ana@example.com')[0], 'Stripe')
  assert.deepEqual(titles('renew'), ['Renew the certificate'])
  assert.equal(titles('github').includes('My GitHub'), true)
  const tag = find(all, 'abc1def2gh')[0]!
  assert.deepEqual([tag.title, tag.where, tag.path], ['abc1def2gh', 'Microsoft Clarity, in app/layout.tsx of Tidewatch', '/code/tidewatch/app/layout.tsx'])
})

test('small typing mistakes are forgiven, when nothing fits exactly', () => {
  assert.equal(titles('strpie')[0], 'Stripe')
  assert.equal(titles('tidewach')[0], 'Tidewatch')
  assert.equal(titles('databse url')[0], 'DATABASE_URL')
  assert.equal(titles('invocie')[0], 'Invoice Fox')
  assert.deepEqual(titles('zzzzzz'), [])
  assert.deepEqual([typos('stripe', 'strpie', 2), typos('abc', 'abc', 1), typos('abc', 'xyz', 1), typos('kitten', 'sitting', 3)], [1, 0, 9, 3])
  assert.deepEqual(wordsOf('Where is the API key for this?'), ['api', 'key'])
  assert.deepEqual(wordsOf('where is it'), ['where', 'is', 'it'], 'a question of only such words is taken as it is')
})

test('people do not have to know how it is written, or what it is called exactly', () => {
  assert.equal(titles('invoicefox')[0], 'Invoice Fox')
  assert.equal(titles('stripe-secret')[0], 'STRIPE_SECRET_KEY')
  assert.equal(titles('db url tidewatch')[0], 'DATABASE_URL')
  assert.ok(titles('stripe password').includes('STRIPE_SECRET_KEY'))
  assert.equal(titles('Tídewatch')[0], 'Tidewatch')
  // One word too many is no reason to find nothing. A word that only names a kind of thing finds nothing on its own.
  assert.equal(titles('tidewatch stripe secret nonsense')[0], 'STRIPE_SECRET_KEY')
  assert.deepEqual(titles('nonsense key'), [])
})

test('what was typed is marked where it is, and nothing gets lost', () => {
  const show = (text: string, q: string) => marks(text, q).map((m) => (m.hit ? `[${m.text}]` : m.text)).join('')
  assert.equal(show('STRIPE_SECRET_KEY', 'where is my stripe key?'), '[STRIPE]_SECRET_[KEY]')
  assert.equal(show('Café at home', 'cafe'), '[Café] at home')
  assert.equal(show('Tidewatch', 'strpie'), 'Tidewatch')
  assert.equal(show('Stripe', ''), 'Stripe')
  for (const text of ['İstanbul ß 👩‍💻 Ångström', '']) assert.equal(marks(text, 'ang stanbul').map((m) => m.text).join(''), text)
})

test('an app is found by its name, and by what it uses', () => {
  const names = (q: string) => findApps(d, q).map((a) => a.name)
  assert.deepEqual(names(''), ['Tidewatch', 'Invoice Fox'])
  assert.deepEqual(names('invocie'), ['Invoice Fox'])
  assert.deepEqual(names('stripe').sort(), ['Invoice Fox', 'Tidewatch'])
  assert.deepEqual(names('tidewatch.example'), ['Tidewatch'])
  assert.deepEqual(names('zzzzzz'), [])
})

test('a service that is not in the vault is offered', () => {
  assert.deepEqual(findNew('supabase', d).map((p) => p.id), ['supabase'])
  assert.deepEqual(findNew('supabsae', d).map((p) => p.id), ['supabase'])
  assert.deepEqual(findNew('where is my supabase key', d).map((p) => p.id), ['supabase'])
  assert.deepEqual(findNew('stripe', d), [])
  assert.deepEqual(findNew('x', d), [])
})

test('finding is quick in a big vault', () => {
  const many = { ...d, secrets: Array.from({ length: 5000 }, (_, i) => rec({ id: `m${i}`, kind: 'secret', appId: i % 2 ? 'a1' : 'a2', environmentId: i % 2 ? 'e1' : 'e3', key: `SERVICE_${i}_KEY`, order: i, changedAt: 1 })) } as unknown as Data
  const list = findable(many)
  const start = performance.now()
  for (const q of ['service 42', 'stripe', 'srevice 4999', 'zzzzzz']) find(list, q)
  assert.ok(performance.now() - start < 5000)
})

test('help is found by what people type, and every answer is there for its link', () => {
  const first = (q: string) => findHelp(q)[0]?.title
  assert.equal(first('forgot password'), 'You forgot your master password')
  assert.equal(first('BACKUP'), 'Make a backup')
  assert.equal(first('claude'), 'Connect an AI tool')
  assert.equal(first('git keys'), 'Keep keys out of Git')
  assert.deepEqual([findHelp('zzz'), findHelp(''), findHelp('a an')], [[], [], []])
  const ids = HELP.sections.map(([t]) => anchor(t))
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/)
})
