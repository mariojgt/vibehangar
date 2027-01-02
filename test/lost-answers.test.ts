import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { ApiError } from '../shared/api.ts'
import { createVault, unlock } from '../shared/auth.ts'
import { saveScan, type Scan } from '../shared/import.ts'
import type { App, Leak, Service, Task } from '../shared/model.ts'
import type { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let v: Vault
before(async () => {
  s = await startServer()
  v = (await createVault(s.url, 'test-code', 'pw')).vault
})
after(() => s.stop())

/** The server saves what is sent, and then the connection breaks. `offline` lasts until the returned function is called. */
function breakOff(vault: Vault, { offline = false, arrives = true, status = 0 } = {}): () => void {
  const real = vault.api.json.bind(vault.api)
  let broken = false
  vault.api.json = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    if (path !== '/batch') {
      if (broken && offline) throw new ApiError(0, 'Could not reach Vibehangar.')
      return real<T>(method, path, body)
    }
    if (arrives) await real<T>(method, path, body)
    broken = true
    throw new ApiError(status, 'Could not reach Vibehangar.')
  }
  return () => void (vault.api.json = real)
}
const scan = (o: Partial<Scan> = {}): Scan => ({
  dir: '/shop', name: 'shop', stack: [], envs: [{ file: '.env', name: 'local', type: 'local', pairs: [{ key: 'PORT_A', value: '1' }], changed: 1 }], providers: [], domains: [], files: [], missing: [], left: [], unseen: [], said: [], needs: { at: 1, keys: [], files: [], phones: {} } as unknown as Scan['needs'], ...o,
})

test('a change that arrived counts as saved, although its answer got lost', async () => {
  for (const status of [0, 502]) {
    const mend = breakOff(v, { status })
    const id = await v.create({ kind: 'task', appId: 'a', title: `Once ${status}`, done: false, createdAt: 1 })
    await v.patch<Task>(id, { done: true })
    assert.equal(v.get<Task>(id)!.done, true)
    await v.commit([{ remove: id }])
    mend()
    await v.sync()
    assert.deepEqual([v.get(id), v.unsure], [undefined, false])
  }
})

test('a change that did not arrive is an error, also when the item is there', async () => {
  const id = await v.create({ kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: [] })
  const mend = breakOff(v, { arrives: false })
  await assert.rejects(v.patch<Service>(id, { plan: 'Pro' }), /Could not reach/)
  await assert.rejects(v.create({ kind: 'task', appId: 'a', title: 'Never', done: false, createdAt: 1 }), /Could not reach/)
  await assert.rejects(v.commit([{ remove: id }]), /Could not reach/)
  mend()
  await v.sync()
  assert.deepEqual([v.get<Service>(id)!.plan, v.data.tasks.length], [undefined, 0])
  // What the server refuses was not saved, so nobody needs to look.
  const again = breakOff(v, { arrives: false, status: 400 })
  await v.sync()
  v.unsure = false
  await assert.rejects(v.patch<Service>(id, { plan: 'Pro' }))
  assert.equal(v.unsure, false)
  again()
})

test('saving a scan again after a lost answer does not make a second app', async () => {
  const mend = breakOff(v, { offline: true })
  await assert.rejects(saveScan(v, scan(), {}), /Could not reach/)
  assert.ok(v.unsure, 'the page looks at what is saved before it tries again')
  mend()
  await v.sync()
  await saveScan(v, scan(), {})
  assert.deepEqual([v.data.apps.length, v.data.environments.length, v.data.secrets.map((x) => x.key), v.unsure], [1, 1, ['PORT_A'], false])
  const other = await unlock(s.url, 'pw')
  assert.equal(other.data.apps.length, 1)
})

test('a scan that could not see the repository keeps what was found in it before', async () => {
  const app = v.data.apps[0]!
  const leak = (where: Leak['where']): Leak => ({ where, file: '.env', what: ['PORT_A'] })
  const all = (['browser', 'repo', 'history', 'next', 'code'] as const).map(leak)
  const left = async (unseen: Scan['unseen']) => {
    await v.patch<App>(app.id, { needs: { ...v.get<App>(app.id)!.needs!, leaks: all } })
    await saveScan(v, scan({ unseen }), {})
    return (v.get<App>(app.id)!.needs!.leaks ?? []).map((x) => x.where)
  }
  assert.deepEqual(await left(['git']), ['repo', 'history', 'next'])
  assert.deepEqual(await left(['history']), ['history'])
  assert.deepEqual(await left([]), [])
})
