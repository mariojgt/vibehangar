import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVault, unlock } from '../shared/auth.ts'
import { newId } from '../shared/crypto.ts'
import { saveNew } from '../shared/forms.ts'
import { variables } from '../shared/lookup.ts'
import type { App, Environment, Rec } from '../shared/model.ts'
import { deleteApp, readVariables, setVariables } from '../shared/ops.ts'
import { replaceValue } from '../shared/replace.ts'
import type { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const PASSWORD = 'correct horse battery'
async function two(run: (a: Vault, b: Vault, env: Rec<Environment>) => Promise<void>) {
  const s = await startServer()
  try {
    const { vault: a } = await createVault(s.url, 'test-code', PASSWORD)
    const appId = await a.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [] } as unknown as App)
    const env = await a.create({ kind: 'environment', appId, name: 'production', type: 'production' } as Environment)
    await setVariables(a, a.get<Environment>(env)!, [{ key: 'API_KEY', value: 'the-first-value' }], { newId })
    await run(a, await unlock(s.url, PASSWORD), a.get<Environment>(env)!)
  } finally {
    await s.stop()
  }
}
const values = async (v: Vault, env: Rec<Environment>) => (await v.sync(), Object.fromEntries((await readVariables(v, env.id)).map((x) => [x.key, x.value])))

test('a change that was made from an older copy does not go over a newer one', () => two(async (a, b, env) => {
  const old = variables(a.data, env.id)[0]!
  await setVariables(b, env, [{ key: 'API_KEY', value: 'from-device-b', note: 'B was here' }], { newId })
  await a.sync()
  // The copy is from before, although this device knows the newer one by now.
  await assert.rejects(a.commit([{ id: old.id, put: { ...old, note: 'from A' } }]), /changed this at the same time/)
  await assert.rejects(a.commit([{ remove: old.id, rev: old.rev }]), /changed this at the same time/)
  await assert.rejects(replaceValue(a, [old], 'from-device-a'), /got another value in the meantime/)
  assert.deepEqual(await values(a, env), { API_KEY: 'from-device-b' })
}))

test('a value that changes while another one is being saved is not lost', () => two(async (a, b, env) => {
  // Reading the values notices the change and gets the newer copy, in the middle of working out what to save.
  const read = a.readSecrets.bind(a)
  a.readSecrets = async (ids) => {
    a.readSecrets = read
    await setVariables(b, env, [{ key: 'API_KEY', value: 'from-device-b' }], { newId })
    return read(ids)
  }
  await assert.rejects(replaceValue(a, [variables(a.data, env.id)[0]!], 'from-device-a'), /changed this at the same time/)
  assert.deepEqual(await values(a, env), { API_KEY: 'from-device-b' })
}))

test('the same name added on two devices is one variable, and nothing is left of a deleted app', () => two(async (a, b, env) => {
  await setVariables(b, env, [{ key: 'NEW_KEY', value: 'from-device-b' }], { newId })
  const r = await setVariables(a, env, [{ key: 'NEW_KEY', value: 'from-device-a' }], { newId, keep: () => true })
  assert.deepEqual([r.kept, r.added], [['NEW_KEY'], []])
  assert.equal(variables(a.data, env.id).length, 2)

  await setVariables(b, env, [{ key: 'LATE_KEY', value: 'x' }], { newId })
  await deleteApp(a, env.appId)
  assert.deepEqual([a.data.secrets.length, a.data.environments.length], [0, 0])
  await assert.rejects(setVariables(b, env, [{ key: 'LATER', value: 'x' }], { newId }), /production was deleted in the meantime/)
}))

test('what was saved counts as saved, also when the answer after it gets lost', () => two(async (a, b, env) => {
  const json = a.api.json.bind(a.api)
  const lost = () => {
    a.api.json = (async (method: string, path: string, body?: unknown) => {
      if (!path.startsWith('/records')) return json(method, path, body)
      throw new Error('Could not reach Vibehangar.')
    }) as typeof a.api.json
  }
  lost()
  const id = newId()
  await saveNew(a, id, { kind: 'app', name: 'Notes', slug: 'notes', status: 'live', repos: [] } as unknown as App)
  await a.patch<App>(id, { name: 'Better notes' })
  await a.patch<App>(id, { summary: 'Works without an answer' } as Partial<App>)
  const key = variables(a.data, env.id)[0]!
  await a.commit([{ id: key.id, put: key, secret: 'a-newer-value' }])
  assert.equal((await a.readSecrets([key.id])).get(key.id), 'a-newer-value')
  await a.commit([{ remove: key.id }])
  assert.equal(a.data.apps.find((x) => x.id === id)!.name, 'Better notes')
  assert.equal(variables(a.data, env.id).length, 0)

  a.api.json = json
  await Promise.all([a.sync(), b.sync()])
  for (const v of [a, b]) assert.deepEqual([v.data.apps.map((x) => x.name).sort(), v.data.secrets.length, v.isOlder], [['Better notes', 'Shop'], 0, false])
  await a.patch<App>(id, { name: 'Third name' })
  // What did not arrive is still an error.
  a.api.json = (async () => { throw new Error('Could not reach Vibehangar.') }) as typeof a.api.json
  await assert.rejects(a.patch<App>(id, { name: 'Fourth' }), /Could not reach/)
  a.api.json = json
  assert.equal(a.get<App>(id)!.name, 'Third name')
}))
