import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, type Revision } from '../shared/api.ts'
import { createToken, createVault, passwordProof, unlock, unlockWithRecovery } from '../shared/auth.ts'
import { makeBackup } from '../shared/backup.ts'
import { Box, randomBytes, toB64, utf8, type Bytes } from '../shared/crypto.ts'
import type { Rec, Secret } from '../shared/model.ts'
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
    // Whoever signed in with the recovery key does not know it yet.
    assert.match(await why(changeLocks(await unlockWithRecovery(s.url, x.recoveryKey), 'wrong')), /Choose a new password first/)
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

test('a variable with many earlier values does not stop a change of the keys, and neither does a token that fills them in', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'old password')
    const id = await vault.create(key('STRIPE'), 'value number 0 of it')
    for (let i = 1; i <= 12; i++) await vault.commit([{ id, put: key('STRIPE'), secret: `value number ${i} of it` }])
    const agent = await Vault.fromToken(s.url, await createToken(vault, 'Agent', { write: true, secrets: 'none' }, null))
    // What such a token writes does not have to come from this code.
    const odd = new Box(agent.keys.meta)
    const put = async (item: string, x: object) => ({ op: 'put', id: item, baseRev: agent.get(item)?.rev ?? 0, meta: await odd.seal(JSON.stringify(x).replaceAll('"big"', '1e20'), `meta/${item}`) })
    await agent.api.json('POST', '/batch', { ops: [
      await put('odd', { ...key('ODD'), was: Array.from({ length: 2000 }, (_, i) => `made-up-print-${i}`) }),
      await put('settings', { kind: 'settings', currency: 'EUR', rates: {}, keysBefore: 5, more: Array(500).fill('big') }),
    ] })
    await vault.sync()
    const before = await vault.memory()
    const other = { ...vault.keys }
    await changeLocks(vault, 'old password')
    assert.notDeepEqual(vault.keys, other)
    const again = await unlock(s.url, 'old password')
    assert.equal((await again.readSecrets([id])).get(id), 'value number 12 of it')
    await again.lookBack(before)
    assert.deepEqual([again.otherKeys, again.data.settings.keysBefore?.length], [false, 1])
  } finally {
    await s.stop()
  }
})

test('a page that closes right after the change, and one that saves during it', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'old password')
    await vault.create(key('STRIPE'), 'the first value')
    await vault.commit([{ id: 'settings', put: { ...vault.data.settings, currency: 'EUR' } }])
    const memory = await vault.memory()
    // Something that this page does by itself, such as reading an account again, comes in the middle.
    const json = vault.api.json.bind(vault.api)
    let during: Promise<unknown> | undefined
    vault.api.json = (async (...a: Parameters<typeof json>) => {
      if (a[1] === '/rekey/finish') during = vault.create(key('LATE'), 'saved in the middle')
      return json(...a)
    }) as typeof json
    await changeLocks(vault, 'old password')
    await during
    const second = await unlock(s.url, 'old password')
    const late = second.data.secrets.find((x) => x.key === 'LATE')!
    assert.equal((await second.readSecrets([late.id])).get(late.id), 'saved in the middle')

    let closed = false
    const other = second.api.json.bind(second.api)
    second.api.json = (async (...a: Parameters<typeof other>) => {
      if (closed) throw new ApiError(0, 'The page is gone.')
      const r = await other(...a)
      closed = a[1] === '/rekey/finish'
      return r
    }) as typeof other
    await changeLocks(second, 'old password')
    const third = await unlock(s.url, 'old password')
    await third.lookBack(memory)
    assert.deepEqual([third.otherKeys, third.isOlder, third.data.settings.currency], [false, false, 'EUR'])
  } finally {
    await s.stop()
  }
})

test('no odd item keeps a vault from getting new keys, and none comes out different', async () => {
  const s = await startServer()
  try {
    const { vault: v } = await createVault(s.url, 'test-code', 'pw')
    const marked = await v.create(key('CERT'), '\uFEFFa value with a mark at the start')
    const plain = await v.create(key('PLAIN'), 'made up value 123')
    assert.equal((await v.readSecrets([marked])).get(marked), '\uFEFFa value with a mark at the start')
    // What a stolen token could leave behind to stop the one thing that helps against stolen tokens.
    const a = await Vault.fromToken(s.url, await createToken(v, 'AI', { write: true, secrets: 'none' }, null))
    const box = new Box(a.keys.meta)
    const put = (id: string, baseRev: number, meta: string) => a.api.json('POST', '/batch', { ops: [{ op: 'put', id, baseRev, meta }] })
    const noText = new Uint8Array([...utf8('{"kind":"note","x":"'), ...new Uint8Array(300).fill(0xff), ...utf8('"}')])
    await put('notext0000000001', 0, await box.sealRaw(noText, 'meta/notext0000000001'))
    await put('nojson0000000001', 0, await box.seal('{"kind":"secret","was":["', 'meta/nojson0000000001'))
    const { id: _, rev, updatedAt: __, hasSecret: ___, ...rest } = a.get<Rec<Secret>>(plain)!
    await put(plain, rev, await box.seal(JSON.stringify({ ...rest, was: [']', 'x'], sealedAt: Date.now() + 5 }), `meta/${plain}`))
    for (const gone of [false, true]) {
      await v.sync()
      if (gone) await v.commit([{ remove: 'notext0000000001', rev: 1 }])
      await changeLocks(v, 'pw')
      const again = await unlock(s.url, 'pw')
      const values = await again.readSecrets([marked, plain])
      assert.deepEqual([values.get(marked), values.get(plain)], ['\uFEFFa value with a mark at the start', 'made up value 123'])
      assert.deepEqual(again.data.secrets.map((x) => x.key).sort(), ['CERT', 'PLAIN'])
      assert.ok(again.unreadable.has('nojson0000000001'), 'what nobody could read before is as it was')
    }
  } finally {
    await s.stop()
  }
})

test('a file that is uploaded just before the change of the keys is still there afterwards', async () => {
  const s = await startServer()
  const real = globalThis.fetch
  try {
    const { vault: v } = await createVault(s.url, 'test-code', 'pw')
    await v.create(key('FIRST'), 'made up value 1')
    // The server has it, and the answer takes until the change of the keys is on its way.
    let answer = () => {}
    const late = new Promise<void>((r) => (answer = r))
    let arrived = () => {}
    const there = new Promise<void>((r) => (arrived = r))
    globalThis.fetch = (async (url: string, o?: RequestInit) => {
      const r = await real(url, o)
      if (o?.method === 'PUT' && /\/files\//.test(String(url)) && !String(url).includes('rekey')) arrived(), await late
      return r
    }) as typeof fetch
    const upload = v.uploadFile({ appId: 'a', name: 'upload.jks' }, file)
    await there
    await changeLocks(v, 'pw', answer)
    assert.deepEqual(await v.downloadFile(await upload), file)
    assert.deepEqual(await (await unlock(s.url, 'pw')).downloadFile(await upload), file)
  } finally {
    globalThis.fetch = real
    await s.stop()
  }
})
