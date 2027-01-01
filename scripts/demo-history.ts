import type { Db } from '../server/db.ts'
import type { Vault } from '../shared/vault.ts'

/** Half a year of made-up activity, so the demo dashboard has something to show. Always the same for the same day. */
export function addDemoHistory(db: Db, vault: Vault, now = Date.now()): void {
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
  db.tx(() => {
    // The log is read newest first by id, so what is in it now has to come after the made-up part.
    const own = db.all<{ at: number; actor: string; action: string; record_ids: string }>('SELECT at, actor, action, record_ids FROM audit ORDER BY id')
    db.run('DELETE FROM audit')
    for (const [at, actor, action, list] of rows) db.run('INSERT INTO audit (at, actor, action, record_ids) VALUES (?, ?, ?, ?)', at, actor, action, JSON.stringify([...new Set(list)]))
    for (const r of own) db.run('INSERT INTO audit (at, actor, action, record_ids) VALUES (?, ?, ?, ?)', r.at, r.actor, r.action, r.record_ids)
  })
}
