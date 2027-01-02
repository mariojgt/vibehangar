import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Revision } from '../shared/api.ts'
import { createVault, unlock, unlockWithRecovery } from '../shared/auth.ts'
import type { Domain, Environment, Secret, Service } from '../shared/model.ts'
import { deleteApp, deleteRecord, restoreDeleted } from '../shared/ops.ts'
import type { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let v: Vault
before(async () => {
  s = await startServer()
  v = (await createVault(s.url, 'test-code', 'pw')).vault
})
after(() => s.stop())

/** An app with two environments, a shared service, a domain, and a variable that was deleted before all else. */
async function shop() {
  const app = await v.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
  const other = await v.create({ kind: 'app', name: 'Blog', slug: 'blog', status: 'live' })
  const service = await v.create({ kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: [app, other] })
  const env = await v.create({ kind: 'environment', appId: app, name: 'production', type: 'production', hostId: service })
  const second = await v.create({ kind: 'environment', appId: app, name: 'local', type: 'local' })
  const domain = await v.create({ kind: 'domain', name: 'shop.example', appIds: [app], environmentId: env })
  const key = (name: string, environmentId = env) => v.create({ kind: 'secret', appId: app, environmentId, key: name, serviceId: service, order: 0, changedAt: 1 }, `value of ${name}`)
  const [live, old, local] = [await key('LIVE'), await key('OLD'), await key('LOCAL', second)]
  await deleteRecord(v, old)
  // Two steps of a person are never in the same moment.
  await new Promise((r) => setTimeout(r, 300))
  return { app, other, service, env, second, domain, live, old, local }
}

test('an app comes back with what it had when it was deleted, and with its links', async () => {
  const x = await shop()
  await deleteApp(v, x.app)
  assert.deepEqual(v.get<Service>(x.service)!.appIds, [x.other])
  // Changed since then, which has to stay.
  await v.patch<Service>(x.service, { plan: 'Pro' })
  assert.equal(await restoreDeleted(v, x.app), 5)
  assert.ok([x.app, x.env, x.second, x.live, x.local].every((id) => v.get(id)))
  assert.equal(v.get(x.old), undefined, 'deleted earlier, so it stays in the trash')
  assert.deepEqual([v.get<Service>(x.service)!.appIds.toSorted(), v.get<Service>(x.service)!.plan], [[x.app, x.other].toSorted(), 'Pro'])
  assert.deepEqual(v.get<Domain>(x.domain)!.appIds, [x.app])
  assert.equal((await v.readSecrets([x.live])).get(x.live), 'value of LIVE')
})

test('a variable brings back the environment and app it was in, but not their other variables', async () => {
  const x = await shop()
  await deleteApp(v, x.app)
  assert.equal(await restoreDeleted(v, x.live), 3)
  assert.ok(v.get(x.app) && v.get(x.env) && v.get(x.live))
  assert.ok(!v.get(x.local) && !v.get(x.second))
  assert.deepEqual(v.get<Service>(x.service)!.appIds.toSorted(), [x.app, x.other].toSorted())
  assert.equal(await restoreDeleted(v, x.local), 2)
})

test('an environment and a service find their links again', async () => {
  const x = await shop()
  await deleteRecord(v, x.env)
  assert.equal(v.get<Domain>(x.domain)!.environmentId, undefined)
  await restoreDeleted(v, x.env)
  assert.equal(v.get<Domain>(x.domain)!.environmentId, x.env)
  await deleteRecord(v, x.service)
  assert.deepEqual([v.get<Secret>(x.live)!.serviceId, v.get<Environment>(x.env)!.hostId], [undefined, undefined])
  assert.equal(await restoreDeleted(v, x.service), 1)
  assert.deepEqual([v.get<Secret>(x.live)!.serviceId, v.get<Environment>(x.env)!.hostId], [x.service, x.service])
  await assert.rejects(restoreDeleted(v, 'nothing'), /no longer in the trash/)
  assert.ok((await v.api.json<Revision[]>('GET', '/revisions')).length)
})

test('a vault whose first answer got lost still shows a recovery key that works', async () => {
  const b = await startServer()
  const real = globalThis.fetch
  try {
    let dropped = 0
    globalThis.fetch = async (...a) => {
      const res = await real(...a)
      if (!String(a[0]).endsWith('/setup') || dropped++) return res
      throw new TypeError('connection lost')
    }
    const { vault, recoveryKey } = await createVault(b.url, 'test-code', 'my words')
    await vault.create({ kind: 'app', name: 'Kept', slug: 'kept', status: 'live' })
    assert.equal((await unlockWithRecovery(b.url, recoveryKey)).data.apps[0]!.name, 'Kept')
    assert.equal((await unlock(b.url, 'my words')).data.apps.length, 1)
    // A second try has another recovery key, which opens nothing, so it must not be shown as if it did.
    await assert.rejects(createVault(b.url, 'test-code', 'my words'), /already created/)
    await assert.rejects(createVault(b.url, 'test-code', 'other words'), /already set up/)
  } finally {
    globalThis.fetch = real
    await b.stop()
  }
})
