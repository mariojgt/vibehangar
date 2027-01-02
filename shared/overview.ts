import { costs } from './costs.ts'
import { liveEvents, liveRows } from './live.ts'
import type { App, Data, Rec } from './model.ts'
import { backupIssue, daysUntil, findIssues, money, since, type Area, type Issue } from './report.ts'
import { plural } from './text.ts'

/** Is everything all right, and if not, what is it about? One lamp for each part, and one for each app. */

export const AREAS: Record<Area, { name: string; link: string }> = {
  releases: { name: 'Releases', link: 'releases' },
  security: { name: 'Security', link: 'security' },
  keys: { name: 'Keys', link: 'needs' },
  domains: { name: 'Domains', link: 'domains' },
  costs: { name: 'Money', link: 'costs' },
  backup: { name: 'Backup', link: 'settings' },
}
/** `off` is not good news: nothing is known about it yet. */
export type Light = 'urgent' | 'look' | 'good' | 'off'
export interface Lamp {
  area: Area
  light: Light
  /** What it says: what is wrong, or why all is well. */
  text: string
  /** How many are urgent or worth a look. Notes do not count. */
  n: number
}
export interface Overview {
  /** The most urgent first. */
  issues: Issue[]
  urgent: number
  look: number
  lamps: Lamp[]
  apps: { app: Rec<App>; light: Exclude<Light, 'off'>; /** How many things to look at. */ n: number; text: string }[]
}

const found = new WeakMap<Data, { at: number; issues: Issue[] }>()
/** The same list for a minute, because several parts of a page ask for it. Days pass while nothing in the vault changes, so not for longer. */
function issuesOf(d: Data, now: number): Issue[] {
  const kept = found.get(d)
  if (kept && Math.abs(now - kept.at) < 60000) return kept.issues
  const issues = findIssues(d, now)
  found.set(d, { at: now, issues })
  return issues
}

/** Why a part is all right, or that nobody can tell. */
function calm(d: Data, area: Area, now: number, backup: number | null | undefined): [Light, string] {
  if (area === 'releases') {
    if (!liveRows(d).length) return ['off', 'No account connected']
    const last = liveEvents(d).find((e) => e.type === 'deploy' && e.state === 'ok' && !e.preview)
    return ['good', last ? `Last one ${since(last.at, now)}` : 'Nothing is broken']
  }
  if (area === 'security') {
    const watched = liveRows(d).some((r) => r.alerts)
    const read = d.apps.some((a) => a.needs)
    return watched || read ? ['good', watched ? 'Nothing found' : 'No key in the open'] : ['off', 'Nobody has looked yet']
  }
  if (area === 'keys') return d.secrets.length ? ['good', `${plural(d.secrets.length, 'key')} saved`] : ['off', 'None saved yet']
  if (area === 'domains') {
    const next = Math.min(...d.domains.flatMap((x) => { const n = daysUntil(x.expiresOn, now); return n !== null && n >= 0 ? [n] : [] }))
    return d.domains.length ? ['good', Number.isFinite(next) ? `Next date in ${plural(next, 'day')}` : `${d.domains.length} saved`] : ['off', 'None saved yet']
  }
  if (area === 'costs') {
    const c = costs(d)
    return c.rows.length ? ['good', `${money(c.total / 100, c.currency)} a month`] : ['off', 'No prices saved yet']
  }
  return backup ? ['good', `Last one ${since(backup, now)}`] : ['off', backup === null ? 'Not made yet' : 'Looking it up']
}

export function overview(d: Data, backup?: number | null, now = Date.now()): Overview {
  const mine = backupIssue(d, backup, now)
  const list = issuesOf(d, now)
  const urgent = list.filter((i) => i.level === 'critical').length
  // A missing backup is the first thing after what cannot wait.
  const issues = mine ? [...list.slice(0, urgent), mine, ...list.slice(urgent)] : list
  const lamps = (Object.keys(AREAS) as Area[]).map((area): Lamp => {
    const here = issues.filter((i) => i.area === area && i.level !== 'info')
    const bad = here.filter((i) => i.level === 'critical').length
    if (!here.length) {
      const [light, text] = calm(d, area, now, backup)
      return { area, light, text, n: 0 }
    }
    return { area, light: bad ? 'urgent' : 'look', n: here.length, text: bad ? (bad < here.length ? `${bad} urgent, ${here.length - bad} more` : `${bad} urgent`) : `${here.length} to look at` }
  })
  const rank = { urgent: 0, look: 1, good: 2 }
  const apps = d.apps.filter((a) => a.status !== 'archived').map((app) => {
    const own = issues.filter((i) => i.appId === app.id && i.level !== 'info')
    const light = own.some((i) => i.level === 'critical') ? 'urgent' as const : own.length ? 'look' as const : 'good' as const
    // The title often starts with the name, which is written next to it already.
    const first = own[0]?.title.replace(`${app.name}: `, '')
    return { app, light, n: own.length, text: first ? `${first}${own.length > 1 ? ` and ${own.length - 1} more` : ''}` : 'Nothing to do' }
  }).sort((a, b) => rank[a.light] - rank[b.light] || a.app.name.localeCompare(b.app.name))
  return { issues, urgent, look: issues.filter((i) => i.level === 'warning').length, lamps, apps }
}

/** The first things to do with a new vault. Done ones stay in the list, so that somebody sees how far they are. */
export interface Step {
  id: 'apps' | 'keys' | 'account' | 'costs' | 'ai' | 'backup'
  title: string
  text: string
  link: string
  done: boolean
}
export function firstSteps(d: Data, o: { ai: boolean; backup: boolean }): Step[] {
  return [
    { id: 'apps', title: 'Add your apps', text: 'Scan the folder your projects are in, or add them by hand.', link: 'scan', done: d.apps.length > 0 },
    { id: 'keys', title: 'Save their keys', text: 'Paste a .env file. Each key finds its service by itself.', link: 'keys', done: d.secrets.length > 0 },
    { id: 'account', title: 'Connect an account', text: 'GitHub, Vercel and others tell you what was released and what broke.', link: 'accounts', done: d.connections.length > 0 },
    { id: 'costs', title: 'Write down what you pay', text: 'Add a price to a service, and see what each app costs.', link: 'services', done: costs(d).rows.length > 0 },
    { id: 'ai', title: 'Connect your AI tool', text: 'It keeps this up to date while you work.', link: 'connect', done: o.ai },
    { id: 'backup', title: 'Make a backup', text: 'One file with everything, encrypted.', link: 'settings', done: o.backup },
  ]
}
