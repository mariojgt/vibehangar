import type { Vault } from '../shared/vault.ts'

/** A database here, or one on Cloudflare that answers later. */
export interface Sql {
  all<T>(sql: string, ...args: (string | number)[]): T[] | Promise<T[]>
  run(sql: string, ...args: (string | number)[]): unknown
}

/** Half a year of made-up activity, so the demo dashboard has something to show. Always the same for the same day. */
export async function addDemoHistory(db: Sql, vault: Vault, now = Date.now()): Promise<void> {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
  const ids = [...vault.records.keys()].filter((id) => id !== 'settings' && !id.startsWith('live'))
  const secrets = vault.data.secrets.map((s) => s.id)
  const rows: [at: number, actor: string, action: string, ids: string[]][] = []
  for (let day = 181; day >= 1; day--) {
    const date = new Date(now - day * 86400000)
    const weekend = date.getDay() === 0 || date.getDay() === 6
    if (random() < (weekend ? 0.75 : 0.35)) continue
    const at = () => date.setHours(9 + Math.floor(random() * 11), Math.floor(random() * 60), 0, 0)
    rows.push([at(), 'You', 'login', []])
    for (let n = Math.floor(random() * (day < 40 ? 6 : 4)); n >= 0; n--) {
      const actor = random() < 0.6 ? pick(['Claude Code', 'Claude Code', 'Cursor']) : 'You'
      const kind = random()
      if (kind < 0.3) rows.push([at(), actor, 'secret.read', Array.from({ length: 1 + Math.floor(random() * 5) }, () => pick(secrets))])
      else rows.push([at(), actor, kind < 0.55 ? 'record.created' : 'record.updated', Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(ids))])
    }
  }
  rows.sort((a, b) => a[0] - b[0])
  // The log is read newest first by id, so what is in it now has to come after the made-up part.
  const own = await db.all<{ at: number; actor: string; action: string; record_ids: string }>('SELECT at, actor, action, record_ids FROM audit ORDER BY id')
  const log = [...rows.map(([at, actor, action, list]) => [at, actor, action, JSON.stringify([...new Set(list)])]), ...own.map((r) => [r.at, r.actor, r.action, r.record_ids])]
  await db.run('DELETE FROM audit')
  await db.run('INSERT INTO audit (at, actor, action, record_ids) SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3 FROM json_each(?) ORDER BY key', JSON.stringify(log))
}
