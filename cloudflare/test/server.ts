import { join } from 'node:path'
import { createTestHarness } from 'wrangler'
import type { Signups } from '../../server/registry.ts'

/** The real thing on this computer: Cloudflare's own runtime with our wrangler.jsonc. Nothing is sent to Cloudflare. */

export const ADMIN_KEY = 'an-admin-key-only-for-tests'
const root = join(import.meta.dirname, '..')

export async function startCloud(vars: Record<string, string> = {}) {
  const server = createTestHarness({ root, workers: [{ configPath: './wrangler.jsonc', prebuiltWorkerDir: './dist/worker', vars, secrets: { ADMIN_KEY } }] })
  const url = (await server.listen()).url.origin
  const worker = server.getWorker()
  const sql = async (object: 'VaultObject' | 'RegistryObject', name: string, query: string, ...args: (string | number)[]) =>
    (await worker.getDurableObjectStorage(object, { name })).exec(query, ...args)
  return {
    url, worker, sql,
    /** Cloudflare does this by itself ten seconds after the last request. */
    sleep: (name: string) => worker.evictDurableObject('VaultObject', { name }),
    sleepList: () => worker.evictDurableObject('RegistryObject', { name: 'registry' }),
    stop: () => server.close(),
  }
}

let n = 0
/** Stands in for startServer in test/helpers.ts: one empty vault with the setup code "test-code". */
export async function startVault() {
  const cloud = await startCloud({ SIGNUPS: 'open' })
  const res = await fetch(`${cloud.url}/api/vaults`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `test-${++n}` }) })
  if (!res.ok) throw new Error(await res.text())
  const name = ((await res.json()) as { path: string }).path.split('/')[2]!
  await cloud.sql('VaultObject', name, "UPDATE about SET setup_code = 'test-code'")
  const all = async (query: string, ...args: (string | number)[]) =>
    ((await cloud.sql('VaultObject', name, query, ...args)) as Record<string, unknown>[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof ArrayBuffer ? new Uint8Array(v) : v])))
  return { url: `${cloud.url}/v/${name}`, db: { all, run: all }, stop: cloud.stop }
}

export interface SharedOptions {
  signups?: Signups
  /** Address of the stand-in for Resend. Turns on accounts. */
  mail?: string
  mailsPerDay?: number
}
/** Stands in for startShared in test/helpers.ts. `sql` runs in the list of vaults. */
export async function startShared({ signups = 'invite', mail, mailsPerDay = 95 }: SharedOptions = {}) {
  const cloud = await startCloud({ SIGNUPS: signups, ...(mail && { RESEND_API_KEY: 're_only_for_tests', MAIL_FROM: 'Vibehangar <hello@hangar.test>', RESEND_URL: mail, MAILS_PER_DAY: String(mailsPerDay) }) })
  const invite = async () => {
    const res = await fetch(`${cloud.url}/api/invites`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_KEY}` }, body: '{}' })
    return ((await res.json()) as { code: string }).code
  }
  return { url: cloud.url.replace('127.0.0.1', 'localhost'), invite, sql: (query: string) => cloud.sql('RegistryObject', 'registry', query), stop: cloud.stop }
}
