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

/** A phone app as the stores know it. */
export interface Phone {
  /** Package name on Android, bundle ID on iPhone. It can never change after the first release. */
  id?: string
  version?: string
  build?: string
  /** The number in the App Store address. */
  appleId?: string
  /** Where the build looks for the signing key. */
  keystore?: string
}
export type PhoneOs = 'android' | 'ios'
export type Phones = Partial<Record<PhoneOs, Phone>>

/** What a scan of the project folder found that the app needs to run. Names and places, never values. */
export interface Needs {
  at: number
  tools: { id: string; name: string; version?: string; from: string }[]
  /** Databases and the like that have to run next to the app during development. */
  local: { name: string; version?: string; from: string }[]
  /** Variables the code cannot do without. `or` lists other names the code accepts instead. */
  keys: { key: string; from: string; or?: string[] }[]
  /** Variables that have a default in the code. */
  optional: string[]
  commands: { name: string; run: string }[]
  /** Signing keys and similar files that are in the project folder. */
  files: { path: string; purpose: string }[]
  phones: Phones
  /** What this app is called at a host, from the settings file in the project. */
  hosted?: { provider: string; id: string }[]
  ai?: AiSetup
  /** Places where others may see a key. */
  leaks?: Leak[]
  /** Tools that count visitors, and others that the pages load a script from. */
  tags?: Tag[]
}

/** A script in the pages of an app. Its id is no secret, because every visitor gets it. */
export interface Tag {
  /** Id of the provider in providers.ts. */
  provider: string
  id?: string
  from: string
}

/** A key in a place where others may see it. Names and places, never the key. */
export interface Leak {
  /** In the repository, only in its history, written out in the code, copied into the page that visitors get, or about to be committed. */
  where: 'repo' | 'history' | 'code' | 'browser' | 'next'
  file: string
  line?: number
  /** Names of variables, or the kinds of keys. */
  what: string[]
}

/** How AI tools are set up in the project: names and places only. */
export interface AiSetup {
  /** MCP servers, the settings files they are in, and the package or host behind each. */
  servers: { name: string; in: string[]; runs?: string }[]
  /** Instructions that AI tools read, such as CLAUDE.md and AGENTS.md. */
  guides: string[]
  skills: { type: 'skill' | 'agent' | 'command'; name: string; file: string }[]
  /** Files with a key written out in them, and what it is called. Never the key itself. */
  exposed: { file: string; what: string }[]
}

/** Where a project is on one of your computers. Scanning it there keeps this up to date. */
export interface Copy {
  computer: string
  path: string
  /** When it was last scanned. */
  seen: number
  /** Time of the last commit in that copy. */
  worked?: number
}

export type AppType = 'web' | 'android' | 'ios' | 'desktop' | 'server' | 'extension' | 'game' | 'tool'
export const APP_TYPES: AppType[] = ['web', 'android', 'ios', 'desktop', 'server', 'extension', 'game', 'tool']
/** Why another app may belong to this one: its address is in a variable, they share a name, or a file mentions it. `from` is that variable or file. */
export interface Hint { appId: string; how: 'address' | 'name' | 'said'; from: string }
export interface App {
  kind: 'app'
  name: string
  slug: string
  color?: string
  status: AppStatus
  description?: string
  stack?: string[]
  /** What it is, when the user chose that. Otherwise the code says it. */
  types?: AppType[]
  /** Categories that the user made up, such as "Work". */
  labels?: string[]
  /** Ids of apps that belong with this one, such as its backend. */
  related?: string[]
  /** What the last scan found about that, for the user to say yes or no. */
  hints?: Hint[]
  repos?: { url: string; label?: string }[]
  localPath?: string
  copies?: Copy[]
  links?: { label: string; url: string }[]
  /** Markdown: how to get this app running from zero. */
  setup?: string
  notes?: string
  /** Diagram: hand-placed node positions, and connections drawn by the user. */
  layout?: Record<string, { x: number; y: number }>
  connections?: { from: string; to: string; label?: string }[]
  phones?: Phones
  needs?: Needs
  /** Ids of needs the user said do not apply. */
  notNeeded?: string[]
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
  /** Tells equal values apart without showing them. It is made with the key that encrypts the values. */
  fp?: string
  /** The same of the values it had before, so that an old one in a file on a computer is recognised. */
  was?: string[]
  changedAt: number
  /** The last day it works. Read from the value when that says so, otherwise typed. */
  expiresOn?: string
  /** When its service was asked whether it still works, and what the service said. Only counts when it is newer than the value. */
  checkedAt?: number
  works?: boolean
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
  /** The last day it works. */
  expiresOn?: string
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
/** One part of the dashboard. What kinds and sizes there are says shared/widgets.ts. A newer version may save others, and they are kept. */
export interface Widget {
  id: string
  type: string
  size: string
  /** Only what belongs to this app. */
  app?: string
  /** Put together by service, app, type or login. */
  by?: string
  budget?: string
  text?: string
}
/** What somebody wants to spend in a month at most. */
export interface Budget {
  id: string
  /** `all`, or `app`, `type` or `service` together with `key`: the id of it, or the category. */
  of: string
  key?: string
  limit: number
  currency: string
}
export interface Settings {
  kind: 'settings'
  currency: string
  /** How much one unit of each currency is worth in `currency`. */
  rates: Record<string, number>
  lastBackupAt?: number
  /** Version of the terms that was accepted. Since 0.7.8 the server keeps this. */
  terms?: string
  /** A new recovery key was shown, and nobody has said yet that it is saved somewhere. */
  recoveryUnsaved?: boolean
  /** Names of the encryption keys this vault had before. A device that saw it with one of them knows that this copy is newer. */
  keysBefore?: string[]
  /** The dashboard as somebody arranged it. Without it everybody sees the same one, and an empty list is one that was cleared on purpose. */
  dashboard?: Widget[]
  budgets?: Budget[]
}

// ---- accounts at other providers, and what was last read from them

export type LinkProvider = 'github' | 'gitlab' | 'vercel' | 'netlify' | 'cloudflare' | 'supabase' | 'render' | 'fly' | 'digitalocean' | 'aws' | 'sentry' | 'google-analytics' | 'microsoft-clarity' | 'stripe' | 'openai' | 'anthropic' | 'openrouter' | 'elevenlabs' | 'railway' | 'neon'
export const LINK_PROVIDERS: LinkProvider[] = ['github', 'gitlab', 'vercel', 'netlify', 'cloudflare', 'supabase', 'neon', 'render', 'railway', 'fly', 'digitalocean', 'google-analytics', 'microsoft-clarity', 'stripe', 'sentry', 'aws', 'openai', 'anthropic', 'openrouter', 'elevenlabs']
/** A connected account. Its token is in the secret slot, like the value of a variable. */
export interface Connection {
  kind: 'connection'
  provider: LinkProvider
  name: string
  /** A team or organization, when the token can see several. */
  scope?: string
  /** The service whose price this account pays. */
  serviceId?: string
  /** Keep that price equal to the last full month. */
  updatePrice?: boolean
  /** Project id to app id, where the user chose it. null means "not one of my apps". */
  projects: Record<string, string | null>
}
export type RunState = 'ok' | 'failed' | 'running' | 'stopped'
export type AlertLevel = 'critical' | 'high' | 'medium' | 'low'
export const LEVELS: AlertLevel[] = ['critical', 'high', 'medium', 'low']
export interface LiveRun { state: RunState; at: number; title?: string; branch?: string; url?: string }
/** The name of a variable that a host has, and where it uses it. Never its value. */
export interface LiveKey {
  name: string
  at: ('production' | 'preview' | 'local')[]
  /** The host shows the production value to nobody, not even to its owner. */
  hidden?: boolean
}
/** What a tool that counts visitors said about one site. Everybody together, and nothing about one person. */
export interface LiveVisits {
  /** The last day that is counted (YYYY-MM-DD), and how many days the totals are about. */
  until: string
  span: number
  people?: number
  /** People in as many days before that. */
  before?: number
  visits?: number
  views?: number
  /** People on each day, the last one is `until`. */
  days?: number[]
  /** Visits by programs, such as those of search engines. */
  bots?: number
  /** Out of 100 visits, in how many somebody clicked angrily, clicked on something that does nothing, or a script failed. */
  rage?: number
  dead?: number
  broken?: number
}
/** How a site does in Google's search. */
export interface LiveSearch {
  until: string
  span: number
  clicks: number
  before: number
  /** How often it was in a list of results, and on which place on average. */
  shown: number
  place?: number
  days: number[]
}
/** What one product earns from subscriptions right now. */
export interface LiveIncome {
  /** What they bring in each month, before tax and fees. A yearly one counts as a twelfth. */
  monthly: { currency: string; amount: number }[]
  /** How many pay, and how many of those are late or end with the time they paid for. */
  paying: number
  late: number
  ending: number
  trials: number
  /** Some are billed by use or in steps, which `monthly` does not have. */
  more?: boolean
}
/** What went through an account in one month. What goes out is below zero, so that the parts add up to what was left. */
export interface LiveMonth { month: string; currency: string; in: number; refunds: number; disputes: number; fees: number; other: number }
export interface LiveMoney {
  months: LiveMonth[]
  /** The first month that is complete. Older payments are still being read. */
  since?: string
  /** The newest and the oldest entry that were counted, so that each is counted once. No oldest one means that all are. */
  newest?: string
  oldest?: string
  balance: { currency: string; available: number; pending: number }[]
  payout?: { at: number; amount: number; currency: string; failed?: boolean }
  /** Customers who asked their bank for the money back, and what still needs an answer. */
  disputes: { amount: number; currency: string; due?: number; reason?: string }[]
  /** Hosts it sends events to, and whether all of that is turned off. The full address may have a secret in it. */
  hooks: { host: string; off?: boolean }[]
}
export interface LiveProject {
  id: string
  name: string
  url?: string
  adminUrl?: string
  repo?: string
  description?: string
  stack?: string
  private?: boolean
  fork?: boolean
  updatedAt?: number
  /** The host stopped it, such as a free database that nobody used. */
  paused?: boolean
  /** A part of an app, such as its database or server, and no app by itself. */
  part?: boolean
  domains?: string[]
  deploy?: LiveRun
  check?: LiveRun
  pulls?: number
  issues?: number
  alerts?: Record<AlertLevel, number>
  errors?: { open: number; events: number; users: number }
  /** How often it was asked for something in the last days, and how often that failed. */
  traffic?: { requests: number; failed: number; days: number }
  /** Not there when they could not be read, or not all of them. */
  keys?: LiveKey[]
  /** Names of what GitHub Actions can use in this repository. GitHub shows the values to nobody. Not there when they could not be read. */
  secrets?: string[]
  /** Ids of its scripts, which are also in the code of the app it belongs to. */
  tags?: string[]
  visits?: LiveVisits
  search?: LiveSearch
  income?: LiveIncome
}
export interface LiveEvent {
  type: 'deploy' | 'push' | 'error'
  state?: RunState
  at: number
  projectId: string
  title: string
  branch?: string
  url?: string
  preview?: boolean
  count?: number
}
export interface LiveCost {
  /** YYYY-MM */
  month: string
  currency: string
  total: number
  items: { name: string; amount: number }[]
  projects: { id: string; amount: number }[]
}
export interface LiveAlert { projectId: string; level: AlertLevel; package: string; ecosystem: string; title: string; fixedIn?: string; url: string; at: number }
/** Replaced on every refresh, so older versions are not kept. */
export interface Live {
  kind: 'live'
  connectionId: string
  /** When it was last read, and when a refresh last failed. */
  at: number
  error?: string
  failedAt?: number
  account: string
  plan?: string
  notes: string[]
  projects: LiveProject[]
  events: LiveEvent[]
  costs: LiveCost[]
  /** When the costs were last asked for, where each look costs money. */
  costsAt?: number
  domains: { name: string; expiresOn?: string; autoRenew?: boolean; registrar?: string }[]
  alerts: LiveAlert[]
  money?: LiveMoney
}

/** The AI tools of one computer, as their own settings say. A scan of that computer keeps it up to date. */
export interface Computer {
  kind: 'computer'
  name: string
  os?: string
  /** When it was last scanned. */
  at: number
  /** AI tools that are on it, by their id in clients.ts, with the settings file that was read. */
  clients: { id: string; file?: string }[]
  ai: AiSetup
}

/** The picture of an app. Kept apart from the app, so that the picture is not saved again with every change to it. */
export interface Icon {
  kind: 'icon'
  appId: string
  /** The picture itself, as a data address. Empty when the owner wants the letter. */
  image: string
  /** The file in the project that a scan took it from. When that file changes, so does this. Not there when somebody chose the picture. */
  from?: string
}

export type Entity = App | Computer | Icon | Environment | Service | Domain | Secret | FileEntry | Task | Settings | Connection | Live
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
  connections: Rec<Connection>[]
  live: Rec<Live>[]
  computers: Rec<Computer>[]
  icons: Rec<Icon>[]
  settings: Settings
}

const envRank: Record<EnvType, number> = { production: 0, staging: 1, local: 2, other: 3 }

export function toData(records: Iterable<Rec>): Data {
  const d: Data = {
    apps: [], environments: [], services: [], domains: [], secrets: [], files: [], tasks: [], connections: [], live: [], computers: [], icons: [], settings: DEFAULT_SETTINGS,
  }
  for (const r of records) {
    if (r.kind === 'app') d.apps.push(r)
    else if (r.kind === 'environment') d.environments.push(r)
    else if (r.kind === 'service') d.services.push(r)
    else if (r.kind === 'domain') d.domains.push(r)
    else if (r.kind === 'secret') d.secrets.push(r)
    else if (r.kind === 'file') d.files.push(r)
    else if (r.kind === 'task') d.tasks.push(r)
    else if (r.kind === 'connection') d.connections.push(r)
    else if (r.kind === 'live') d.live.push(r)
    else if (r.kind === 'computer') d.computers.push(r)
    else if (r.kind === 'icon') d.icons.push(r)
    else if (r.kind === 'settings') d.settings = { ...DEFAULT_SETTINGS, ...r }
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  d.apps.sort(byName)
  d.services.sort(byName)
  d.domains.sort(byName)
  d.files.sort(byName)
  d.connections.sort(byName)
  d.computers.sort(byName)
  d.environments.sort((a, b) => envRank[a.type] - envRank[b.type] || byName(a, b))
  d.secrets.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
  d.tasks.sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt)
  return d
}

/** Without letters or digits from a to z nothing is left of a name. To compare names, pass '' so that those are not all the same. */
export function slugify(s: string, none = 'app'): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || none
}

/** URL.parse, which phones from before 2024 do not have. */
export function parseUrl(url: string | undefined): URL | undefined {
  try {
    return url ? new URL(url) : undefined
  } catch {
    return undefined
  }
}

/** Only these schemes may become links: a stored `javascript:` URL must never be clickable. */
export function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  const u = parseUrl(/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[^/]+:\d+/.test(url) ? url : `https://${url}`)
  return u && ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : undefined
}

/** Turns git remotes such as git@github.com:me/app.git into a clean web URL, dropping credentials. */
export function repoUrl(remote: string): string {
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(remote.trim())
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`
  return remote.trim().replace(/^(https?:\/\/)[^@/]*@/, '$1').replace(/(\.git)?\/?$/, '')
}
