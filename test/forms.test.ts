import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createVault, unlock } from '../shared/auth.ts'
import { newId } from '../shared/crypto.ts'
import { changedFields, Conflict, saveChanges, saveNew } from '../shared/forms.ts'
import { variables } from '../shared/lookup.ts'
import type { Environment, Secret, Service, Task } from '../shared/model.ts'
import { readVariables, setVariables } from '../shared/ops.ts'
import type { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let form: Vault
let other: Vault
before(async () => {
  s = await startServer()
  form = (await createVault(s.url, 'test-code', 'pw')).vault
  other = await unlock(s.url, 'pw')
})
after(() => s.stop())

test('a form that was open for a while only saves what was changed in it', async () => {
  const id = await form.create({ kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: ['a', 'b'], notes: 'old' })
  const before = structuredClone(form.get<Service>(id)!)
  await other.sync()
  await other.patch<Service>(id, { notes: 'from an AI tool', plan: 'Pro', appIds: ['a', 'b', 'c'] })
  // The form's page has not heard of it yet.
  await saveChanges(form, id, before, { ...before, account: 'ana', appIds: ['b', 'd'] })
  const now = form.get<Service>(id)!
  assert.deepEqual([now.notes, now.plan, now.account, now.appIds], ['from an AI tool', 'Pro', 'ana', ['b', 'c', 'd']])

  const again = { ...before, notes: 'typed here' }
  await assert.rejects(saveChanges(form, id, before, again), (e) => e instanceof Conflict && /something else changed: notes\./.test(e.message))
  assert.equal(form.get<Service>(id)!.notes, 'from an AI tool')
  await saveChanges(form, id, before, again, { accept: ['notes'] })
  assert.equal(form.get<Service>(id)!.notes, 'typed here')

  await other.sync()
  await other.commit([{ remove: id }])
  await form.sync()
  await assert.rejects(saveChanges(form, id, before, { ...before, name: 'x' }), /was deleted somewhere else/)
})

test('a key that was replaced meanwhile is not put back by an open form', async () => {
  const id = await form.create({ kind: 'secret', appId: 'a', environmentId: 'e', key: 'STRIPE_SECRET_KEY', order: 1, changedAt: 1 }, 'the first value')
  const before = structuredClone(form.get<Secret>(id)!)
  await other.sync()
  await other.commit([{ id, put: { ...other.get<Secret>(id)!, changedAt: 5 }, secret: 'the replaced value' }])
  const value = { before: 'the first value', after: 'the first value' }
  await saveChanges(form, id, before, { ...before, note: 'Payments' }, { value })
  const read = async () => (await form.readSecrets([id])).get(id)
  assert.equal(await read(), 'the replaced value')
  const now = form.get<Secret>(id)!
  assert.deepEqual([now.note, now.changedAt, now.fp], ['Payments', 5, other.get<Secret>(id)!.fp])

  value.after = 'typed here'
  await assert.rejects(saveChanges(form, id, before, before, { value }), /something else changed: value/)
  assert.equal(await read(), 'the replaced value')
  await saveChanges(form, id, before, before, { value, accept: ['value'] })
  assert.equal(await read(), 'typed here')
  assert.ok(form.get<Secret>(id)!.changedAt > 5)
})

test('trying again after the answer got lost does not add an item twice', async () => {
  const id = newId()
  const task: Task = { kind: 'task', appId: 'a', title: 'Once', done: false, createdAt: 1 }
  const real = form.api.json.bind(form.api)
  form.api.json = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    if (path === '/batch') await real<T>(method, path, body)
    throw new TypeError('fetch failed')
  }
  await assert.rejects(saveNew(form, id, task), /fetch failed/)
  form.api.json = real
  await saveNew(form, id, { ...task, title: 'Once, and corrected' })
  assert.deepEqual(form.data.tasks.map((t) => t.title), ['Once, and corrected'])
})

test('nothing that only looks different counts as a change', () => {
  const app = { kind: 'app', id: 'x', rev: 1, name: 'A', slug: 'a', status: 'live', stack: ['x'] } as const
  const none = (after: object) => assert.deepEqual(changedFields({ ...app }, { ...app, ...after }, { ...app, rev: 9, notes: 'n' }), { fields: {}, clash: [] })
  none({ rev: 3, links: [], notes: '', phones: undefined, description: null })
  const { fields, clash } = changedFields({ ...app }, { ...app, name: 'B', slug: 'b', phones: { ios: { id: 'b' } } }, { ...app, name: 'C', slug: 'c' })
  assert.deepEqual([Object.keys(fields), clash], [['name', 'slug', 'phones'], ['name']])
})

test('an empty variable is known to be empty, and gets or loses a value like any other', async () => {
  const appId = await form.create({ kind: 'app', name: 'E', slug: 'e', status: 'live' })
  const env = form.get<Environment>(await form.create({ kind: 'environment', appId, name: 'production', type: 'production' }))!
  const set = (value: string) => setVariables(form, env, [{ key: 'MAIL_KEY', value }], { newId })
  const now = async () => [variables(form.data, env.id)[0]!.hasSecret, (await readVariables(form, env.id))[0]!.value]
  assert.deepEqual((await set('')).added, ['MAIL_KEY'])
  assert.deepEqual(await now(), [false, ''])
  assert.deepEqual((await set('')).unchanged, ['MAIL_KEY'])
  assert.deepEqual((await set('a value of some length')).changed, ['MAIL_KEY'])
  assert.deepEqual(await now(), [true, 'a value of some length'])
  assert.deepEqual((await set('')).changed, ['MAIL_KEY'])
  assert.deepEqual([...(await now()), variables(form.data, env.id)[0]!.fp], [false, '', undefined])
  await other.sync()
  assert.equal(variables(other.data, env.id)[0]!.hasSecret, false)
})

test('a variable remembers which values it had, without saving them anywhere else', async () => {
  const appId = await form.create({ kind: 'app', name: 'W', slug: 'w', status: 'live' })
  const env = form.get<Environment>(await form.create({ kind: 'environment', appId, name: 'production', type: 'production' }))!
  const now = () => variables(form.data, env.id)[0]!
  const value = (n: number) => `a value with the number ${n}`
  for (let n = 0; n < 13; n++) await setVariables(form, env, [{ key: 'K', value: value(n) }], { newId })
  // A note, and a form that was opened before, leave the list alone.
  await form.patch<Secret>(now().id, { note: 'Hello', was: [] })
  const has = (n: number) => form.hasValue(value(n), now().id)
  assert.deepEqual([now().was!.length, await has(12), await has(11), await has(3), await has(1), await has(99)], [10, true, true, true, false, false])
  assert.ok(now().was!.every((x) => /^[\w-]{16}$/.test(x)))
  assert.equal(await form.hasValue('short', now().id), false)
  await setVariables(form, env, [{ key: 'K', value: '3000' }], { newId })
  await setVariables(form, env, [{ key: 'K', value: '' }], { newId })
  await setVariables(form, env, [{ key: 'K', value: value(20) }], { newId })
  assert.deepEqual([now().was!.length, now().was![0], await form.hasValue('short', now().id), await has(12)], [10, '', true, true])
  assert.deepEqual([await form.hasValue('short', now().id, true), await form.hasValue(value(12), now().id, true)], [false, true], 'an earlier short value is not known to be this one')
})
