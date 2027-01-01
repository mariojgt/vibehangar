import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, type Revision } from '../shared/api.ts'
import { createToken, createVault, passwordProof, unlock, unlockWithRecovery } from '../shared/auth.ts'
import { makeBackup } from '../shared/backup.ts'
import { Box, randomBytes, toB64, type Bytes } from '../shared/crypto.ts'
import { changeLocks } from '../shared/rekey.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const key = (name: string) => ({ kind: 'secret', appId: 'a', environmentId: 'e', key: name, order: 1, changedAt: 1 }) as const
const file = new Uint8Array(3e5).map((_, i) => i % 251) as Bytes

/** A vault with something of everything: values, history, a file, things in the trash and a token. */
async function filled(url: string) {
  const { vault, recoveryKey } = await createVault(url, 'test-code', 'old password')
  const app = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', notes: 'x'.repeat(5000) } as never)
  const id = await vault.create(key('STRIPE'), 'first value of it')
  await vault.commit([{ id, put: key('STRIPE'), secret: 'second value of it' }])
  const same = await vault.create(key('STRIPE_COPY'), 'second value of it')
  const gone = await vault.create(key('GONE'), 'value in the trash')
  await vault.commit([{ remove: gone }])
  const upload = await vault.uploadFile({ appId: 'a', name: 'upload.jks' }, file)
  const token = await createToken(vault, 'Agent', { write: true, secrets: 'use' }, null)
  return { vault, recoveryKey, app, id, same, gone, upload, token }
}
type Filled = Awaited<ReturnType<typeof filled>>

async function intact(v: Vault, x: Filled) {
  assert.deepEqual([...(await v.readSecrets([x.id, x.same])).values()], ['second value of it', 'second value of it'])
  assert.deepEqual(await v.downloadFile(x.upload), file)
  assert.equal((v.get(x.app) as unknown as { name: string }).name, 'Shop')
  assert.equal(v.data.secrets.length, 2)
  const [a, b] = v.data.secrets
  assert.ok(a!.fp && a!.fp === b!.fp, 'equal values are still recognised')
}
const why = (p: Promise<unknown>) => p.then(() => 'worked', (e: Error) => e.message)

test('a vault gets new keys: everything is still there, and nothing old opens it', async () => {
  const s = await startServer()
  try {
    const x = await filled(s.url)
    const other = await unlock(s.url, 'old password')
    const old = { ...x.vault.keys }
    const seen: number[] = []
    const recovery = await changeLocks(x.vault, 'old password', (p) => seen.push(p))
    assert.equal(seen.at(-1), 1)
    await intact(x.vault, x)
    const again = await unlock(s.url, 'old password')
    await intact(again, x)
    await intact(await unlockWithRecovery(s.url, recovery), x)

    // History and trash came along.
    const [before] = await again.api.json<Revision[]>('GET', `/revisions?id=${x.id}`)
    await again.api.json('POST', '/revisions/restore', { items: [{ id: x.id, rev: before!.rev }] })
    assert.equal((await again.readSecrets([x.id])).get(x.id), 'first value of it')
    const [trash] = await again.api.json<Revision[]>('GET', '/revisions')
    assert.equal(((await again.openRevision(trash!)) as { key: string }).key, 'GONE')
    await again.api.json('POST', '/revisions/restore', { items: [{ id: x.gone, rev: trash!.rev }] })
    assert.equal((await again.readSecrets([x.gone])).get(x.gone), 'value in the trash')

    // The old ways in are closed.
    assert.notEqual(recovery, x.recoveryKey)
    assert.match(await why(unlockWithRecovery(s.url, x.recoveryKey)), /recovery key is not right/)
    assert.match(await why(Vault.fromToken(s.url, x.token)), /not valid/)
    assert.match(await why(other.sync()), /Locked/)
    const [row] = await s.db.all<{ meta: string; secret: string }>('SELECT meta, secret FROM records WHERE id = ?', x.same)
    assert.ok(row)
    assert.match(await why(new Box(old.meta).open(row.meta, `meta/${x.same}`)), /Could not decrypt/)
    assert.match(await why(new Box(old.secret!).open(row.secret, `secret/${x.same}`)), /Could not decrypt/)
    assert.deepEqual(await s.db.all('SELECT id FROM rekey_rows UNION ALL SELECT session FROM rekey'), [])

    // And it can be done again, and backed up.
    await changeLocks(again, 'old password')
    await intactAfterRestore(again, x)
    assert.ok((await makeBackup(again.api)).join('').includes(x.upload))
  } finally {
    await s.stop()
  }
})
async function intactAfterRestore(v: Vault, x: Filled) {
  assert.equal((await v.readSecrets([x.id])).get(x.id), 'first value of it')
  assert.deepEqual(await v.downloadFile(x.upload), file)
}

test('new keys that do not arrive completely change nothing', async () => {
  const s = await startServer()
  try {
    const x = await filled(s.url)
    const { api } = x.vault
    const json = api.json.bind(api)
    const breakAt = (route: RegExp, how: 'before' | 'after') => {
      api.json = (async (method: string, path: string, body?: unknown) => {
        if (!route.test(`${method} ${path}`)) return json(method, path, body)
        if (how === 'after') await json(method, path, body)
        throw new ApiError(0, 'Could not reach Vibehangar.')
      }) as typeof api.json
    }
    for (const route of [/POST \/rekey\/records/, /GET \/rekey\/revisions/, /POST \/rekey\/finish/]) {
      breakAt(route, 'before')
      assert.match(await why(changeLocks(x.vault, 'old password')), /connection broke|Could not reach/)
      api.json = json as typeof api.json
      await intact(await unlock(s.url, 'old password'), x)
      await intact(await Vault.fromToken(s.url, x.token), x)
      await x.vault.create({ kind: 'task', appId: 'a', title: 'still works', done: false, createdAt: 1 })
    }

    // Only the answer to the last step got lost: the new recovery key must still come out.
    breakAt(/POST \/rekey\/finish/, 'after')
    const recovery = await changeLocks(x.vault, 'old password')
    api.json = json as typeof api.json
    await intact(await unlockWithRecovery(s.url, recovery), x)
  } finally {
    await s.stop()
  }
})

test('the server insists on every piece, the right password and the same session', async () => {
  const s = await startServer()
  try {
    const x = await filled(s.url)
    const { api } = x.vault
    const proof = await passwordProof(x.vault, 'old password')
    assert.match(await why(changeLocks(x.vault, 'wrong')), /password is not right/)
    // After signing in with the recovery key other things need no password. This does, because the new keys are locked with it.
    assert.match(await why(changeLocks(await unlockWithRecovery(s.url, x.recoveryKey), 'wrong')), /password is not right/)
    const ai = await Vault.fromToken(s.url, x.token)
    assert.match(await why(ai.api.json('POST', '/rekey/start', { currentAuth: proof })), /Only you can do this/)

    type Row = { id: string; rev: number; meta: string; secret: string | null }
    const box = `v1.${toB64(randomBytes(60))}`
    const keys = { passwordKeys: { meta: box, secret: box }, recoveryKeys: { meta: box, secret: box }, recoveryAuth: toB64(randomBytes(32)) }
    assert.match(await why(api.json('POST', '/rekey/finish', keys)), /Start again/)
    await api.json('POST', '/rekey/start', { currentAuth: proof })

    // Meanwhile nobody else can change anything, but reading works.
    assert.match(await why(ai.create(key('NEW'), 'x')), /getting new keys right now/)
    assert.match(await why(x.vault.create(key('NEW'), 'x')), /getting new keys right now/)
    assert.match(await why(api.json('POST', '/password', {})), /getting new keys right now/)
    assert.equal((await ai.readSecrets([x.id])).size, 1)
    const second = await unlock(s.url, 'old password')
    assert.match(await why(second.api.json('GET', '/rekey/records')), /Start again/)

    const rows = await api.json<Row[]>('GET', '/rekey/records')
    assert.match(await why(api.json('POST', '/rekey/records', { rows: [{ ...rows[0], id: 'madeup' }] })), /does not belong/)
    assert.match(await why(api.json('POST', '/rekey/records', { rows: [{ ...rows.find((r) => r.secret), secret: null }] })), /does not belong/)
    assert.match(await why(api.putBytes('/rekey/files/madeup', randomBytes(100))), /does not belong/)
    await api.json('POST', '/rekey/records', { rows })
    assert.match(await why(api.json('POST', '/rekey/finish', keys)), /Not everything arrived/, 'the history and the file are missing')

    // A browser that went away does not keep the vault closed.
    await s.db.run('UPDATE rekey SET at = ?', Date.now() - 11 * 60000)
    await ai.create(key('LATER'), 'x')
    assert.match(await why(api.json('GET', '/rekey/records')), /Start again/)
    await unlock(s.url, 'old password')
  } finally {
    await s.stop()
  }
})
