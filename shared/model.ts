/** Everything in this file is stored encrypted. The server cannot tell an app from a domain. */

export type AppStatus = 'idea' | 'building' | 'live' | 'paused' | 'archived'
export const APP_STATUSES: AppStatus[] = ['idea', 'building', 'live', 'paused', 'archived']

export type EnvType = 'local' | 'staging' | 'production' | 'other'
export const ENV_TYPES: EnvType[] = ['local', 'staging', 'production', 'other']

export const CATEGORIES = [
  'hosting', 'database', 'storage', 'auth', 'payments', 'email', 'ai', 'domain', 'store',
  'monitoring', 'analytics', 'messaging', 'media', 'code', 'other',
] as const
export type Category = (typeof CATEGORIES)[number]
export const CATEGORY_LABEL: Record<Category, string> = {
  hosting: 'Hosting', database: 'Database', storage: 'Storage', auth: 'Auth and security', payments: 'Payments',
  email: 'Email', ai: 'AI', domain: 'Domains and DNS', store: 'App stores', monitoring: 'Monitoring',
  analytics: 'Analytics', messaging: 'Messaging', media: 'Media', code: 'Code', other: 'Other',
}

/** `usage` is a monthly estimate for pay-as-you-go services. */
export type Interval = 'month' | 'year' | 'usage' | 'once'
export const INTERVALS: Interval[] = ['month', 'year', 'usage', 'once']
export interface Cost {
  amount: number
  currency: string
  interval: Interval
}

export interface App {
  kind: 'app'
  name: string
  slug: string
  color?: string
  status: AppStatus
  description?: string
  stack?: string[]
  repos?: { url: string; label?: string }[]
  localPath?: string
  links?: { label: string; url: string }[]
  /** Markdown: how to get this app running from zero. */
  setup?: string
  notes?: string
  /** Diagram: hand-placed node positions, and connections drawn by the user. */
  layout?: Record<string, { x: number; y: number }>
  connections?: { from: string; to: string; label?: string }[]
}
export interface Environment {
  kind: 'environment'
  appId: string
  name: string
  type: EnvType
  url?: string
  /** The service this environment runs on. */
  hostId?: string
  region?: string
  deploy?: string
  /** Path of the .env file relative to the app folder. */
  envFile?: string
  notes?: string
}
export interface Service {
  kind: 'service'
  name: string
  provider: string
  category: Category
  appIds: string[]
  purpose?: string
  /** The login used for this service, e.g. an email address. Never a password. */
  account?: string
  dashboardUrl?: string
  plan?: string
  cost?: Cost | null
  renewsOn?: string
  setup?: string
  notes?: string
}
export interface Domain {
  kind: 'domain'
  name: string
  appIds: string[]
  environmentId?: string
  registrar?: string
  dnsProvider?: string
  account?: string
  expiresOn?: string
  autoRenew?: boolean
  cost?: Cost | null
  notes?: string
}
/** One variable of an environment. The value is in the separate secret slot. */
export interface Secret {
  kind: 'secret'
  appId: string
  environmentId: string
  key: string
  serviceId?: string
  note?: string
  order: number
  fp?: string
  changedAt: number
}
/** Signing keys, service accounts, certificates. Content is an encrypted blob. */
export interface FileEntry {
  kind: 'file'
  appId: string
  name: string
  purpose?: string
  size: number
  mime?: string
  /** Where the file belongs in the project, relative to the app folder. */
  path?: string
  notes?: string
}
export interface Task {
  kind: 'task'
  appId: string
  title: string
  done: boolean
  priority?: 'low' | 'normal' | 'high'
  due?: string
  notes?: string
  createdAt: number
}
export interface Settings {
  kind: 'settings'
  currency: string
  /** How much one unit of each currency is worth in `currency`. */
  rates: Record<string, number>
  lastBackupAt?: number
}

export type Entity = App | Environment | Service | Domain | Secret | FileEntry | Task | Settings
export type Kind = Entity['kind']
export type Rec<T extends Entity = Entity> = T & { id: string; rev: number; updatedAt: number; hasSecret: boolean }

export const SETTINGS_ID = 'settings'
export const DEFAULT_SETTINGS: Settings = { kind: 'settings', currency: 'USD', rates: {} }

/** A snapshot grouped by kind, which every view and report works from. */
export interface Data {
  apps: Rec<App>[]
  environments: Rec<Environment>[]
  services: Rec<Service>[]
  domains: Rec<Domain>[]
  secrets: Rec<Secret>[]
  files: Rec<FileEntry>[]
  tasks: Rec<Task>[]
  settings: Settings
}

const envRank: Record<EnvType, number> = { production: 0, staging: 1, local: 2, other: 3 }

export function toData(records: Iterable<Rec>): Data {
  const d: Data = {
    apps: [], environments: [], services: [], domains: [], secrets: [], files: [], tasks: [], settings: DEFAULT_SETTINGS,
  }
  for (const r of records) {
    if (r.kind === 'app') d.apps.push(r)
    else if (r.kind === 'environment') d.environments.push(r)
    else if (r.kind === 'service') d.services.push(r)
    else if (r.kind === 'domain') d.domains.push(r)
    else if (r.kind === 'secret') d.secrets.push(r)
    else if (r.kind === 'file') d.files.push(r)
    else if (r.kind === 'task') d.tasks.push(r)
    else if (r.kind === 'settings') d.settings = { ...DEFAULT_SETTINGS, ...r }
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  d.apps.sort(byName)
  d.services.sort(byName)
  d.domains.sort(byName)
  d.files.sort(byName)
  d.environments.sort((a, b) => envRank[a.type] - envRank[b.type] || byName(a, b))
  d.secrets.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
  d.tasks.sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt)
  return d
}

export function slugify(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'
}

/** Only these schemes may become links: a stored `javascript:` URL must never be clickable. */
export function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[^/]+:\d+/.test(url) ? url : `https://${url}`)
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : undefined
  } catch {
    return undefined
  }
}

/** Turns git remotes such as git@github.com:me/app.git into a clean web URL, dropping credentials. */
export function repoUrl(remote: string): string {
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(remote.trim())
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`
  return remote.trim().replace(/^(https?:\/\/)[^@/]*@/, '$1').replace(/(\.git)?\/?$/, '')
}
