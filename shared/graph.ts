import type { App, Data, Rec, Service } from './model.ts'
import { environmentsOf, variablesOf } from './lookup.ts'
import { CATEGORY_LABEL } from './model.ts'
import { PROVIDER } from './providers.ts'
import { relatedTo, together } from './related.ts'
import { sayTypes } from './apptypes.ts'
import { costReport, money } from './report.ts'
import { plural } from './text.ts'

export type NodeType = 'app' | 'domain' | 'repo' | 'environment' | 'service' | 'files'
export interface GraphNode {
  id: string
  type: NodeType
  title: string
  subtitle: string
  /** Short facts shown on the card, e.g. "12 keys" or "$20/mo". */
  badges: string[]
  provider?: string
  recordId?: string
  x: number
  y: number
}
export interface GraphEdge {
  id: string
  from: string
  to: string
  label?: string
  /** Drawn by hand in the builder, so it can be removed there. */
  custom?: boolean
  dashed?: boolean
}
export interface Graph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** Column headings, left out once boxes were moved by hand. */
  columns?: { x: number; label: string }[]
  /** Box size when it is not the normal one. Small boxes show only an icon and a name. */
  size?: { w: number; h: number }
}

export const NODE_W = 228
export const NODE_H = 84
const GAP_X = 110
const GAP_Y = 18

const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

function place(columns: Omit<GraphNode, 'x' | 'y'>[][], saved?: App['layout'], gapX = GAP_X): GraphNode[] {
  const cols = columns.filter((c) => c.length)
  const tallest = Math.max(1, ...cols.map((c) => c.length))
  return cols.flatMap((col, i) => {
    const offset = ((tallest - col.length) * (NODE_H + GAP_Y)) / 2
    return col.map((n, j) => ({
      ...n,
      x: saved?.[n.id]?.x ?? i * (NODE_W + gapX),
      y: saved?.[n.id]?.y ?? offset + j * (NODE_H + GAP_Y),
    }))
  })
}

const headings = (columns: [label: string, count: number][], gapX = GAP_X) =>
  columns.filter(([, n]) => n).map(([label], i) => ({ label, x: i * (NODE_W + gapX) }))

/** A repository goes by its address, so that it keeps its place and its connections when another one is removed. Until version 0.7.89 it went by its number. */
const repoId = (r: { url: string }) => `repo:${r.url}`
const byAddress = (app: App, id: string): string => {
  const r = /^repo:\d+$/.test(id) ? app.repos?.[Number(id.slice(5))] : undefined
  return r ? repoId(r) : id
}
/** What was drawn by hand, each only once. */
export function drawn(app: App): NonNullable<App['connections']> {
  const all = (app.connections ?? []).map((c) => ({ ...c, from: byAddress(app, c.from), to: byAddress(app, c.to) }))
  return all.filter((c, i) => all.findIndex((x) => x.from === c.from && x.to === c.to) === i)
}

/** One app: what points at it, where it runs, and what it depends on. */
export function appGraph(d: Data, app: Rec<App>): Graph {
  const envs = environmentsOf(d, app.id)
  const services = d.services.filter((s) => s.appIds.includes(app.id))
  const domains = d.domains.filter((x) => x.appIds.includes(app.id))
  const secrets = variablesOf(d, app.id)
  const files = d.files.filter((f) => f.appId === app.id)
  const edges: GraphEdge[] = []
  const link = (from: string, to: string, extra: Partial<GraphEdge> = {}) => {
    if (!edges.some((e) => e.from === from && e.to === to)) edges.push({ id: `${from}>${to}`, from, to, ...extra })
  }

  type N = Omit<GraphNode, 'x' | 'y'>
  const left: N[] = domains.map((x) => ({
    id: x.id, recordId: x.id, type: 'domain', title: x.name,
    subtitle: [x.registrar, x.dnsProvider && x.dnsProvider !== x.registrar ? `DNS: ${x.dnsProvider}` : ''].filter(Boolean).join(', ') || 'Domain',
    badges: [x.expiresOn ? `Expires ${x.expiresOn}` : ''].filter(Boolean),
  }))
  const repos = [...new Map((app.repos ?? []).map((r) => [r.url, r])).values()]
  for (const r of repos)
    left.push({
      id: repoId(r), type: 'repo', title: r.label || host(r.url).split('/').slice(-1)[0] || 'Repository',
      subtitle: host(r.url), badges: [], provider: r.url.includes('gitlab') ? 'gitlab' : r.url.includes('bitbucket') ? 'bitbucket' : 'github',
    })

  const middle: N[] = envs.map((e) => {
    const n = secrets.filter((s) => s.environmentId === e.id).length
    return {
      id: e.id, recordId: e.id, type: 'environment', title: e.name,
      subtitle: e.url ? host(e.url) : (e.envFile ?? e.type),
      badges: [n ? plural(n, 'variable') : '', e.region ?? ''].filter(Boolean),
      provider: d.services.find((s) => s.id === e.hostId)?.provider,
    }
  })
  const hub = `app:${app.id}`
  if (!middle.length)
    middle.push({ id: hub, recordId: app.id, type: 'app', title: app.name, subtitle: (app.stack ?? []).join(', ') || app.status, badges: [] })
  const main = (envs.find((e) => e.type === 'production') ?? envs[0])?.id ?? hub

  const order = Object.keys(CATEGORY_LABEL)
  const right: N[] = [...services]
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
    .map((s) => {
      const n = new Set(secrets.filter((x) => x.serviceId === s.id).map((x) => x.key)).size
      const unit = s.cost?.interval === 'year' ? '/yr' : s.cost?.interval === 'once' ? ' once' : '/mo'
      return {
        id: s.id, recordId: s.id, type: 'service', title: s.name, provider: s.provider,
        subtitle: s.purpose || CATEGORY_LABEL[s.category],
        badges: [s.cost?.amount ? `${money(s.cost.amount, s.cost.currency)}${unit}` : '', n ? plural(n, 'key') : ''].filter(Boolean),
      }
    })
  const others = relatedTo(d, app)
  for (const a of others) right.push({ id: `app:${a.id}`, recordId: a.id, type: 'app', title: a.name, subtitle: sayTypes(a) || a.description || a.status, badges: [] })
  if (files.length)
    right.push({ id: `files:${app.id}`, type: 'files', title: 'Keys and files', subtitle: files.map((f) => f.name).slice(0, 2).join(', '), badges: [plural(files.length, 'file')] })

  for (const x of domains) link(x.id, x.environmentId && envs.some((e) => e.id === x.environmentId) ? x.environmentId : main)
  for (const r of repos) link(repoId(r), main, { label: 'deploys to' })
  for (const s of services) {
    const users = envs.filter((e) => e.hostId === s.id || secrets.some((x) => x.environmentId === e.id && x.serviceId === s.id))
    for (const e of users) link(e.id, s.id, e.hostId === s.id ? { label: 'runs on' } : {})
    if (!users.length) link(main, s.id, { dashed: true })
  }
  for (const a of others) link(main, `app:${a.id}`, { label: 'works with' })
  if (files.length) link(main, `files:${app.id}`, { dashed: true })

  const layout = app.layout && Object.fromEntries(Object.entries(app.layout).map(([id, at]) => [byAddress(app, id), at]))
  const nodes = place([left, middle, right], layout)
  const ids = new Set(nodes.map((n) => n.id))
  for (const c of drawn(app)) {
    if (!ids.has(c.from) || !ids.has(c.to)) continue
    // A dashed line is only a guess, so a drawn one takes its place.
    const guess = edges.findIndex((e) => e.dashed && e.from === c.from && e.to === c.to)
    if (guess >= 0) edges.splice(guess, 1)
    link(c.from, c.to, { label: c.label, custom: true })
  }
  const columns = app.layout ? undefined : headings([['Domains and code', left.length], ['Environments', middle.length], [others.length ? 'Services and related apps' : 'Services', right.length]])
  return { nodes, edges, columns }
}

/** Apps in the middle, services only one app uses on the left, shared services on the right. */
export function portfolioGraph(d: Data, max = Infinity): Graph {
  const report = costReport(d)
  const active = d.apps.filter((a) => a.status !== 'archived')
  const links = (a: Rec<App>) => d.services.filter((s) => s.appIds.includes(a.id)).length
  const top = new Set([...active].sort((a, b) => links(b) - links(a)).slice(0, max))
  const apps = together(d, active.filter((a) => top.has(a)))
  const ids = new Set(apps.map((a) => a.id))
  const rank = new Map(apps.map((a, i) => [a.id, i]))
  const users = (s: Rec<Service>) => s.appIds.filter((id) => ids.has(id))
  // Each service sits near the average height of its apps, which keeps crossing lines down.
  const height = (s: Rec<Service>) => users(s).reduce((n, id) => n + rank.get(id)!, 0) / users(s).length
  const services = d.services
    .filter((s) => users(s).length)
    .sort((a, b) => height(a) - height(b) || a.name.localeCompare(b.name))
  const edges: GraphEdge[] = services.flatMap((s) => users(s).map((id) => ({ id: `${id}>${s.id}`, from: id, to: s.id })))
  for (const [i, a] of apps.entries()) for (const b of relatedTo(d, a)) if (apps.indexOf(b) > i) edges.push({ id: `${a.id}>${b.id}`, from: a.id, to: b.id })
  const card = (s: Rec<Service>) => ({
    id: s.id, recordId: s.id, type: 'service' as const, title: s.name, provider: s.provider,
    subtitle: CATEGORY_LABEL[s.category], badges: [plural(users(s).length, 'app')],
  })
  const own = services.filter((s) => users(s).length === 1).map(card)
  const shared = services.filter((s) => users(s).length > 1).map(card)
  const nodes = place([
    own,
    apps.map((a) => {
      const m = report.byApp.find((x) => x.id === a.id)?.monthly ?? 0
      return {
        id: a.id, recordId: a.id, type: 'app' as const, title: a.name, subtitle: (a.stack ?? []).slice(0, 3).join(', ') || a.status,
        badges: [m ? `${money(Math.round(m * 100) / 100, report.currency)}/mo` : ''].filter(Boolean),
      }
    }),
    shared,
  ], undefined, 190)
  return { nodes, edges, columns: headings([['Used by one app', own.length], ['Apps', apps.length], ['Shared', shared.length]], 190) }
}

/** The busiest apps and what they run on, small enough for the overview. */
export function miniGraph(d: Data, gapX: number, apps = 5, services = 8): Graph {
  const size = { w: 166, h: 46 }
  const g = portfolioGraph(d, apps)
  const column = (type: NodeType, x: number, max: number) => {
    const list = g.nodes.filter((n) => n.type === type)
    const keep = new Set([...list].sort((a, b) => links(b) - links(a)).slice(0, max))
    return list.filter((n) => keep.has(n)).sort((a, b) => level(a) - level(b)).map((n, i, all) => ({ ...n, x, y: (i - (all.length - 1) / 2) * (size.h + 12) }))
  }
  const links = (n: GraphNode) => g.edges.filter((e) => e.from === n.id || e.to === n.id).length
  const order = new Map(g.nodes.filter((n) => n.type === 'app').map((n, i) => [n.id, i]))
  // Services sit near the average height of their apps; apps keep their order.
  const level = (n: GraphNode) => order.get(n.id) ?? g.edges.filter((e) => e.to === n.id).reduce((sum, e, _, all) => sum + order.get(e.from)! / all.length, 0)
  const nodes = [...column('app', 0, apps), ...column('service', size.w + gapX, services)]
  const ids = new Set(nodes.map((n) => n.id))
  return { nodes, edges: g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => ({ ...e })), size }
}

/** Mermaid text, so the same diagram can go in a README or be read by an AI agent. */
export function toMermaid(g: Graph): string {
  const key = new Map(g.nodes.map((n, i) => [n.id, `n${i}`]))
  const esc = (s: string) => s.replace(/"/g, '#quot;').replace(/[<>]/g, '').replace(/\n/g, ' ')
  const shape: Record<NodeType, [string, string]> = {
    app: ['([', '])'], domain: ['([', '])'], repo: ['[[', ']]'], environment: ['[', ']'], service: ['[(', ')]'], files: ['[/', '/]'],
  }
  const lines = ['flowchart LR']
  for (const n of g.nodes) {
    const [a, b] = shape[n.type]
    const provider = n.type === 'service' && n.provider ? PROVIDER.get(n.provider)?.name : undefined
    const text = [n.title, provider && provider !== n.title ? provider : n.subtitle, ...n.badges].filter(Boolean).map(esc).join('<br/>')
    lines.push(`  ${key.get(n.id)}${a}"${text}"${b}`)
  }
  for (const e of g.edges)
    lines.push(`  ${key.get(e.from)} ${e.dashed ? '-.->' : '-->'}${e.label ? `|"${esc(e.label)}"|` : ''} ${key.get(e.to)}`)
  return lines.join('\n') + '\n'
}
