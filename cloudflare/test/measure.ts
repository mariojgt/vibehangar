/** Not a test: measures what one person costs on Cloudflare. Run: node cloudflare/test/measure.ts, after cloudflare/test/run.ts built the worker. */
import { execSync } from 'node:child_process'
import { createToken, createVault, unlock } from '../../shared/auth.ts'
import { makeBackup } from '../../shared/backup.ts'
import type { Entity } from '../../shared/model.ts'
import { Vault } from '../../shared/vault.ts'
import { startCloud } from './server.ts'

const c = await startCloud({ SIGNUPS: 'open', MAX_VAULT_MB: '200' })
const made = (await (await fetch(`${c.url}/api/vaults`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"big"}' })).json()) as { path: string; setupCode: string }
const base = c.url + made.path.slice(0, -1)
const { vault } = await createVault(base, made.setupCode, 'a long enough password')

let requests = 0
const real = globalThis.fetch
globalThis.fetch = (...a) => (requests++, real(...a))
/** Processor time of Cloudflare's runtime, started by this process. */
const cpu = () =>
  execSync('ps -Ao ppid,pid,time,command').toString().split('\n').filter((l) => l.includes('workerd') && l.trim().startsWith(`${process.pid} `))
    .reduce((n, l) => n + l.trim().split(/\s+/)[2]!.split(':').reduce((t, x) => t * 60 + Number(x), 0) * 1000, 0)
const size = async () => ((await c.sql('VaultObject', made.path.split('/')[2]!, 'SELECT COUNT(*) AS n, SUM(LENGTH(meta) + COALESCE(LENGTH(secret), 0)) AS b FROM records'))[0] as { n: number; b: number })
async function measure(what: string, times: number, run: () => Promise<unknown>) {
  await run()
  requests = 0
  const before = cpu()
  const start = performance.now()
  for (let i = 0; i < times; i++) await run()
  const ms = cpu() - before
  console.log(`${what.padEnd(46)} ${(requests / times).toFixed(1).padStart(6)} requests ${(ms / times).toFixed(2).padStart(8)} ms processor ${(ms / requests).toFixed(2).padStart(8)} ms each ${((performance.now() - start) / times).toFixed(0).padStart(6)} ms wait`)
}

const appId = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
for (const total of [300, 3000]) {
  const have = (await size()).n
  for (let i = have; i < total; i += 250)
    await vault.commit(Array.from({ length: Math.min(250, total - i) }, (_, n) => ({ put: { kind: 'secret', appId, environmentId: 'e', key: `KEY_${i + n}`, order: i + n, changedAt: 1 } as Entity, secret: `value-${i + n}-${'x'.repeat(40)}` })))
  const s = await size()
  console.log(`\n${s.n} items, ${(s.b / 1e6).toFixed(2)} MB`)
  const token = await createToken(vault, `t${total}`, { write: true, secrets: 'use' }, null)
  await measure('look for changes (every 4 s, 20 s when idle)', 300, () => vault.sync())
  await measure('open the vault', 10, () => Vault.fromToken(base, token))
  await measure('save one item', 100, () => vault.patch(appId, { notes: String(Math.random()) }))
  await measure('read 500 values', 20, () => vault.readSecrets(vault.data.secrets.slice(0, 500).map((x) => x.id)))
  await measure('save 250 items', 5, () => vault.commit(vault.data.secrets.slice(0, 250).map((x) => ({ id: x.id, put: x as Entity }))))
  await measure('make a backup', 5, () => makeBackup(vault.api))
}
const five = new Uint8Array(5e6)
await measure('upload and download a 5 MB file', 4, async () => vault.downloadFile(await vault.uploadFile({ appId, name: 'a.bin' }, five)))
const thirty = new Uint8Array(29e6)
await measure('upload and download a 29 MB file', 1, async () => vault.downloadFile(await vault.uploadFile({ appId, name: 'b.bin' }, thirty)))
await measure('sign in with a password', 5, () => unlock(base, 'a long enough password'))
await c.stop()
