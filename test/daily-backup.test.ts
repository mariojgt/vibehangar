import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { tooOld } from '../cli/backup.ts'
import { Api } from '../shared/api.ts'
import { createBackupToken, createVault, unlock } from '../shared/auth.ts'
import { restoreBackup } from '../shared/backup.ts'
import { parseToken, splitSecret } from '../shared/crypto.ts'
import { backupIssue, dayOf } from '../shared/report.ts'
import { Vault } from '../shared/vault.ts'
import { cli, startServer, STRIPE } from './helpers.ts'

const apiWith = async (url: string, token: string) => {
  const { id, secret } = parseToken(token)
  return new Api(url, `t.${id}.${(await splitSecret(secret, 'token')).auth}`)
}

test('a program makes backups with a token that opens nothing', async (t) => {
  const server = await startServer()
  const other = await startServer()
  const home = mkdtempSync(join(tmpdir(), 'backup-'))
  t.after(async () => (rmSync(home, { recursive: true }), await server.stop(), await other.stop()))
  const { vault } = await createVault(server.url, 'test-code', 'pw')
  const app = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
  const env = await vault.create({ kind: 'environment', appId: app, name: 'production', type: 'production' })
  const key = await vault.create({ kind: 'secret', appId: app, environmentId: env, key: 'STRIPE_SECRET_KEY', order: 0, changedAt: 1 }, STRIPE)
  const file = await vault.uploadFile({ appId: app, name: 'upload.jks', purpose: 'Signing' }, new TextEncoder().encode('KEYSTORE'))
  assert.deepEqual(await vault.api.json('GET', '/backup/last'), { at: null })
  const token = await createBackupToken(vault, 'Daily backup')

  // It can do this one thing, and the server holds no keys for it.
  const api = await apiWith(server.url, token)
  for (const [method, path] of [['GET', '/records?since=0'], ['POST', '/records'], ['GET', '/audit'], ['GET', '/tokens'], ['POST', '/tokens'], ['GET', `/files/${file}`], ['POST', '/secrets'], ['POST', '/rekey'], ['GET', '/revisions'], ['DELETE', '/vault']] as const)
    await assert.rejects(api.json(method, path, method === 'GET' ? undefined : {}), /can only download backups/, path)
  await assert.rejects(Vault.fromToken(server.url, token), /only make backups/)
  await assert.rejects(api.json('POST', '/backup', {}), /can only download/)
  await assert.rejects(vault.api.json('POST', '/tokens', { id: 'a'.repeat(20), name: 'x', scopes: { write: true, secrets: 'none', backup: true }, auth: 'a'.repeat(43), keys: null, expiresAt: null }), /can do nothing else/)

  // Backups go on when AI access is off.
  await vault.api.json('POST', '/ai', { on: false, until: null })
  const use = { VIBEHANGAR_HOME: join(home, 'own') }
  const folder = join(home, 'saved')
  const first = await cli(['backup', 'login', server.url, folder], use, token)
  assert.equal(first.code, 0, first.err)
  assert.match(first.out, /The first backup is in .*3?.* items/)
  assert.match(first.out, /0 12 \* \* \* ".*" ".*" backup/)
  const name = `vibehangar-backup-${dayOf(Date.now())}.json`
  assert.deepEqual(readdirSync(folder), [name])
  if (process.platform !== 'win32') assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600)
  const text = readFileSync(join(folder, name), 'utf8')
  for (const hidden of [STRIPE, 'Shop', token, 'KEYSTORE']) assert.ok(!text.includes(hidden), hidden)

  // The file brings everything back on another server.
  await restoreBackup(other.url, 'test-code', text)
  const back = await unlock(other.url, 'pw')
  assert.equal((await back.readSecrets([key])).get(key), STRIPE)
  assert.equal(new TextDecoder().decode(await back.downloadFile(file)), 'KEYSTORE')
  // The token came along turned off, like every other. Once the owner turns it on, it makes backups there.
  const there = await apiWith(other.url, token)
  await assert.rejects(there.json('GET', '/backup'), /is turned off/)
  await back.api.json('POST', `/tokens/${parseToken(token).id}`, { paused: false })
  // A stolen one cannot fill the log.
  for (let i = 0; i < 5; i++) await there.json('GET', '/backup')
  await back.sync()
  assert.equal((await back.api.json<{ action: string }[]>('GET', '/audit')).filter((x) => x.action === 'backup.downloaded').length, 1)

  // A vault that was emptied does not push out the good backup.
  for (const n of ['2020-01-01', '2020-01-02']) writeFileSync(join(folder, `vibehangar-backup-${n}.json`), '{}')
  await vault.commit([key, file, env].map((id) => ({ remove: id })))
  const less = await cli(['backup'], use)
  assert.match(less.err, /has 1 items and the one before had 4/)
  assert.deepEqual(readdirSync(folder).sort(), ['vibehangar-backup-2020-01-01.json', 'vibehangar-backup-2020-01-02.json', name.replace('.json', '-1-items.json'), name].sort())
  assert.ok(((await vault.api.json('GET', '/backup/last')) as { at: number }).at > Date.now() - 60000)

  await vault.api.json('DELETE', `/tokens/${parseToken(token).id}`)
  const gone = await cli(['backup'], use)
  assert.equal(gone.code, 1)
  assert.match(gone.err, /not valid/)
  assert.match((await cli(['backup'], { VIBEHANGAR_HOME: join(home, 'none') })).err, /not set up yet/)
})

test('two weeks of backups stay, and one of each month for a year', () => {
  const names: string[] = []
  for (let day = new Date('2025-06-01T12:00:00Z'); day < new Date('2027-01-03'); day = new Date(+day + 86400000)) names.push(`vibehangar-backup-${day.toISOString().slice(0, 10)}.json`)
  const gone = new Set(tooOld([...names, 'notes.json', 'vibehangar-backup-2020-01-01-3-items.json', 'vibehangar-backup-2026.json']))
  const kept = names.filter((n) => !gone.has(n)).map((n) => n.slice(18, 28))
  assert.deepEqual(kept.slice(0, 11), ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-20'])
  assert.equal(kept.length, 24)
  assert.ok([...gone].every((n) => names.includes(n)), 'files with another name are never touched')
})

test('a vault with keys and no fresh backup is pointed out', () => {
  const d = { secrets: [1, 2, 3], files: [] } as never
  const now = Date.now()
  assert.match(backupIssue(d, null, now)!.title, /no backup yet/)
  assert.match(backupIssue(d, now - 40 * 86400000, now)!.title, /made 5 weeks ago/)
  assert.equal(backupIssue(d, now - 86400000, now), undefined)
  assert.equal(backupIssue(d, undefined, now), undefined)
  assert.equal(backupIssue({ secrets: [], files: [] } as never, null, now), undefined)
})
