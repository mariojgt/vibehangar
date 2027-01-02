import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Api, type SessionInfo } from '../shared/api.ts'
import { makeBackup } from '../shared/backup.ts'
import { parseToken, splitSecret } from '../shared/crypto.ts'
import { dayOf } from '../shared/report.ts'
import { ownFile } from './config.ts'
import { expand, writePrivate } from './files.ts'

/**
 * Backups by a program instead of by hand. The token for it opens nothing: it can only fetch the encrypted file that the
 * owner can also download under Settings. It is kept apart from the sign-in of the AI tools.
 */
interface Settings {
  url: string
  token: string
  folder: string
}
const settingsFile = () => ownFile('backup.json')
const NAME = /^vibehangar-backup-(\d{4}-\d{2})-\d{2}\.json$/
const KEEP_DAYS = 14
const KEEP_MONTHS = 12

/** Everything but the newest two weeks of backups, and the newest of each of the last twelve months. */
export function tooOld(names: string[]): string[] {
  const all = names.filter((n) => NAME.test(n)).sort().reverse()
  const keep = new Set(all.slice(0, KEEP_DAYS))
  const months = new Set<string>()
  for (const n of all) {
    const month = NAME.exec(n)![1]!
    if (months.has(month) || months.size === KEEP_MONTHS) continue
    months.add(month)
    keep.add(n)
  }
  return all.filter((n) => !keep.has(n))
}

async function open(url: string, token: string): Promise<Api> {
  const { id, secret } = parseToken(token)
  const api = new Api(url, `t.${id}.${(await splitSecret(secret, 'token')).auth}`)
  const me = await api.json<SessionInfo>('GET', '/session')
  if (!me.scopes.backup) throw new Error('That token is for AI tools. Create one for backups in Vibehangar, under Settings.')
  return api
}

export async function setUpBackup(url: string, token: string, folder: string): Promise<string> {
  await open(url, token)
  const to = expand(folder)
  mkdirSync(to, { recursive: true, mode: 0o700 })
  const file = settingsFile()
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
  writePrivate(file, JSON.stringify({ url, token, folder: to } satisfies Settings, null, 2) + '\n')
  return to
}

const countOf = (path: string): number => {
  try {
    return (JSON.parse(readFileSync(path, 'utf8')) as { records: unknown[] }).records.length
  } catch {
    return 0
  }
}

export async function runBackup(): Promise<{ path: string; bytes: number; items: number; removed: number; warning?: string }> {
  if (!existsSync(settingsFile())) throw new Error('Backups are not set up yet. In Vibehangar, open Settings and choose "Back up every day".')
  const s = JSON.parse(readFileSync(settingsFile(), 'utf8')) as Settings
  const text = (await makeBackup(await open(s.url, s.token))).join('')
  const items = (JSON.parse(text) as { records: unknown[] }).records.length

  mkdirSync(s.folder, { recursive: true, mode: 0o700 })
  const before = readdirSync(s.folder).filter((n) => NAME.test(n)).sort()
  const had = before.length ? countOf(join(s.folder, before.at(-1)!)) : 0
  // Written next to it first, so a full disk or a lost connection never costs the backup that was there.
  const shrunk = items < had / 2
  const name = `vibehangar-backup-${dayOf(Date.now())}.json`
  const path = join(s.folder, shrunk && before.includes(name) ? name.replace('.json', `-${items}-items.json`) : name)
  writePrivate(`${path}.part`, text)
  renameSync(`${path}.part`, path)
  const old = shrunk ? [] : tooOld(readdirSync(s.folder))
  for (const n of old) rmSync(join(s.folder, n))
  return {
    path, bytes: text.length, items, removed: old.length,
    warning: shrunk ? `This backup has ${items} items and the one before had ${had}. If you did not delete them, look in the trash of your vault. No older backup was removed.` : undefined,
  }
}
