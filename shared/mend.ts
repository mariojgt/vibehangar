import {
  APP_STATUSES, APP_TYPES, CATEGORIES, ENV_TYPES, INTERVALS, LINK_PROVIDERS, type AiSetup, type App, type Budget, type Computer, type Connection, type Copy, type Cost, type Domain, type Entity, type Environment, type FileEntry, type Hint, type Icon, type Kind, type Leak,
  type Live, type LiveAlert, type LiveCost, type LiveEvent, type LiveIncome, type LiveKey, type LiveMoney, type LiveMonth, type LiveProject, type LiveRun, type LiveSearch, type LiveVisits, type Needs, type Phone, type Secret, type Service, type Settings, type Tag, type Task, type Widget,
} from './model.ts'
import { isPicture } from './icon.ts'

/**
 * Anyone with a token that may edit can save anything, and the server cannot look inside. So every item is checked when
 * it is opened. What does not fit is left out or replaced, and one odd item cannot stop the rest from being shown.
 * Fields this version does not know are kept, because a newer one may have saved them.
 */

/** Returns the value, mended where possible, or undefined when it does not fit at all. */
type Fix = (v: unknown) => unknown
/** An optional field needs a check. A required one also says what to use instead; undefined means the whole entry is left out. */
type Spec<T> = { [K in Exclude<keyof T, 'kind'>]-?: object extends Pick<T, K> ? Fix : [Fix, T[K] | undefined] }

const text: Fix = (v) => (typeof v === 'string' ? v : undefined)
/** A date such as 2027-3-5, as 2027-03-05. Anything else stays as somebody wrote it. */
const day: Fix = (v) => (typeof v === 'string' ? v.replace(/^(\d{4})-(\d{1,2})-(\d{1,2})$/, (_, y: string, m: string, d: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`) : undefined)
const picture: Fix = (v) => (typeof v === 'string' && isPicture(v) ? v : undefined)
const number: Fix = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const yesNo: Fix = (v) => (typeof v === 'boolean' ? v : undefined)
const oneOf = (all: readonly string[]): Fix => (v) => (all.includes(v as string) ? v : undefined)
const orNull = (fix: Fix): Fix => (v) => (v === null ? null : fix(v))
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (fix: Fix): Fix => (v) => (Array.isArray(v) ? v.map(fix).filter((x) => x !== undefined) : undefined)
/** A list that somebody emptied stays empty. One that nothing fits in is as good as none. */
const notBroken = (fix: Fix): Fix => (v) => { const x = list(fix)(v) as unknown[] | undefined; return x?.length || (v as unknown[] | undefined)?.length === 0 ? x : undefined }
const byName = (fix: Fix): Fix => (v) => (isObject(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => ((x = fix(x)), x === undefined ? [] : [[k, x]]))) : undefined)
const shape = <T>(spec: Spec<T>): Fix => {
  const fields = Object.entries(spec) as [string, Fix | [Fix, unknown]][]
  return (v) => {
    if (!isObject(v)) return undefined
    for (const [name, rule] of fields) {
      const [fix, instead] = Array.isArray(rule) ? rule : [rule]
      const found = Object.hasOwn(v, name) ? fix(v[name]) : undefined
      if (found !== undefined) v[name] = found
      else if (!Array.isArray(rule)) delete v[name]
      else if (instead === undefined) return undefined
      else v[name] = structuredClone(instead)
    }
    return v
  }
}

const NAMELESS = 'Without a name'
const cost = orNull(shape<Cost>({ amount: [number, undefined], currency: [text, undefined], interval: [oneOf(INTERVALS), undefined] }))
const phone = shape<Phone>({ id: text, version: text, build: text, appleId: text, keystore: text })
const phones = shape<NonNullable<App['phones']>>({ android: phone, ios: phone })
const place = shape<{ x: number; y: number }>({ x: [number, undefined], y: [number, undefined] })
const ai = shape<AiSetup>({
  servers: [list(shape<AiSetup['servers'][number]>({ name: [text, undefined], in: [list(text), []], runs: text })), []], guides: [list(text), []],
  skills: [list(shape<AiSetup['skills'][number]>({ type: [oneOf(['skill', 'agent', 'command']), 'skill'], name: [text, undefined], file: [text, ''] })), []],
  exposed: [list(shape<AiSetup['exposed'][number]>({ file: [text, undefined], what: [text, 'Key'] })), []],
})
const needs = shape<Needs>({
  at: [number, 0], optional: [list(text), []], phones: [phones, {}], ai,
  leaks: list(shape<Leak>({ where: [oneOf(['repo', 'history', 'code', 'browser', 'next']), undefined], file: [text, undefined], line: number, what: [list(text), []] })),
  hosted: list(shape<NonNullable<Needs['hosted']>[number]>({ provider: [text, undefined], id: [text, undefined] })),
  tags: list(shape<Tag>({ provider: [text, undefined], id: text, from: [text, ''] })),
  tools: [list(shape<Needs['tools'][number]>({ id: [text, undefined], name: [text, undefined], version: text, from: [text, ''] })), []],
  local: [list(shape<Needs['local'][number]>({ name: [text, undefined], version: text, from: [text, ''] })), []],
  keys: [list(shape<Needs['keys'][number]>({ key: [text, undefined], from: [text, ''], or: list(text) })), []],
  commands: [list(shape<Needs['commands'][number]>({ name: [text, undefined], run: [text, undefined] })), []],
  files: [list(shape<Needs['files'][number]>({ path: [text, undefined], purpose: [text, ''] })), []],
})
const states = oneOf(['ok', 'failed', 'running', 'stopped'])
const levels = ['critical', 'high', 'medium', 'low']
const run = shape<LiveRun>({ state: [states, undefined], at: [number, undefined], title: text, branch: text, url: text })
const visits = shape<LiveVisits>({ until: [day, undefined], span: [number, undefined], people: number, before: number, visits: number, views: number, days: list(number), bots: number, rage: number, dead: number, broken: number })
const search = shape<LiveSearch>({ until: [day, undefined], span: [number, undefined], clicks: [number, 0], before: [number, 0], shown: [number, 0], place: number, days: [list(number), []] })
const income = shape<LiveIncome>({
  monthly: [list(shape<LiveIncome['monthly'][number]>({ currency: [text, undefined], amount: [number, undefined] })), []], paying: [number, 0], late: [number, 0], ending: [number, 0], trials: [number, 0], more: yesNo,
})
const earned = shape<LiveMoney>({
  months: [list(shape<LiveMonth>({ month: [text, undefined], currency: [text, undefined], in: [number, 0], refunds: [number, 0], disputes: [number, 0], fees: [number, 0], other: [number, 0] })), []],
  since: text, newest: text, oldest: text, balance: [list(shape<LiveMoney['balance'][number]>({ currency: [text, undefined], available: [number, 0], pending: [number, 0] })), []],
  payout: shape<NonNullable<LiveMoney['payout']>>({ at: [number, undefined], amount: [number, undefined], currency: [text, undefined], failed: yesNo }),
  disputes: [list(shape<LiveMoney['disputes'][number]>({ amount: [number, undefined], currency: [text, undefined], due: number, reason: text })), []],
  hooks: [list(shape<LiveMoney['hooks'][number]>({ host: [text, undefined], off: yesNo })), []],
})
const project = shape<LiveProject>({
  tags: list(text), visits, search, income,
  id: [text, undefined], name: [text, NAMELESS], url: text, adminUrl: text, repo: text, description: text, stack: text, private: yesNo, fork: yesNo, updatedAt: number, paused: yesNo, part: yesNo, domains: list(text),
  deploy: run, check: run, keys: list(shape<LiveKey>({ name: [text, undefined], at: [list(oneOf(['production', 'preview', 'local'])), []], hidden: yesNo })), secrets: list(text), pulls: number, issues: number, alerts: shape<NonNullable<LiveProject['alerts']>>({ critical: [number, 0], high: [number, 0], medium: [number, 0], low: [number, 0] }),
  traffic: shape<NonNullable<LiveProject['traffic']>>({ requests: [number, 0], failed: [number, 0], days: [number, 0] }),
  errors: shape<NonNullable<LiveProject['errors']>>({ open: [number, 0], events: [number, 0], users: [number, 0] }),
})

const ENTITY: Record<Kind, Fix> = {
  app: shape<App>({
    name: [text, NAMELESS], slug: [text, 'app'], status: [oneOf(APP_STATUSES), 'building'], color: text, description: text, stack: list(text), types: list(oneOf(APP_TYPES)), labels: list(text), related: list(text), hints: list(shape<Hint>({ appId: [text, undefined], how: [oneOf(['address', 'name', 'said']), 'said'], from: [text, ''] })), localPath: text, copies: list(shape<Copy>({ computer: [text, undefined], path: [text, undefined], seen: [number, 0], worked: number })), setup: text, notes: text, phones, needs, notNeeded: list(text),
    repos: list(shape<{ url: string; label?: string }>({ url: [text, undefined], label: text })), links: list(shape<{ label: string; url: string }>({ label: [text, ''], url: [text, undefined] })),
    layout: byName(place), connections: list(shape<{ from: string; to: string; label?: string }>({ from: [text, undefined], to: [text, undefined], label: text })),
  }),
  computer: shape<Computer>({ name: [text, NAMELESS], os: text, at: [number, 0], clients: [list(shape<Computer['clients'][number]>({ id: [text, undefined], file: text })), []], ai: [ai, { servers: [], guides: [], skills: [], exposed: [] }] }),
  icon: shape<Icon>({ appId: [text, ''], image: [picture, ''], from: text }),
  environment: shape<Environment>({ appId: [text, ''], name: [text, NAMELESS], type: [oneOf(ENV_TYPES), 'other'], url: text, hostId: text, region: text, deploy: text, envFile: text, notes: text }),
  service: shape<Service>({
    name: [text, NAMELESS], provider: [text, 'custom'], category: [oneOf(CATEGORIES), 'other'], appIds: [list(text), []], purpose: text, account: text, dashboardUrl: text, plan: text, cost, renewsOn: day, setup: text, notes: text,
  }),
  domain: shape<Domain>({ name: [text, NAMELESS], appIds: [list(text), []], environmentId: text, registrar: text, dnsProvider: text, account: text, expiresOn: day, autoRenew: yesNo, cost, notes: text }),
  secret: shape<Secret>({ appId: [text, ''], environmentId: [text, ''], key: [text, 'WITHOUT_A_NAME'], serviceId: text, note: text, order: [number, 0], fp: text, was: list(text), changedAt: [number, 0], expiresOn: day, checkedAt: number, works: yesNo }),
  file: shape<FileEntry>({ appId: [text, ''], name: [text, NAMELESS], purpose: text, size: [number, 0], mime: text, path: text, notes: text, expiresOn: day }),
  task: shape<Task>({ appId: [text, ''], title: [text, NAMELESS], done: [yesNo, false], priority: oneOf(['low', 'normal', 'high']), due: day, notes: text, createdAt: [number, 0] }),
  settings: shape<Settings>({ currency: [text, 'USD'], rates: [byName(number), {}], lastBackupAt: number, terms: text, recoveryUnsaved: yesNo, keysBefore: list(text),
    dashboard: notBroken(shape<Widget>({ id: [text, undefined], type: [text, undefined], size: [text, 'small'], app: text, by: text, budget: text, text })),
    budgets: list(shape<Budget>({ id: [text, undefined], of: [text, undefined], key: text, limit: [number, undefined], currency: [text, undefined] })),
  }),
  connection: shape<Connection>({ provider: [oneOf(LINK_PROVIDERS), undefined], name: [text, NAMELESS], scope: text, serviceId: text, updatePrice: yesNo, projects: [byName(orNull(text)), {}] }),
  live: shape<Live>({
    money: earned, costsAt: number,
    connectionId: [text, ''], at: [number, 0], error: text, failedAt: number, account: [text, ''], plan: text, notes: [list(text), []], projects: [list(project), []],
    events: [list(shape<LiveEvent>({ type: [oneOf(['deploy', 'push', 'error']), undefined], state: states, at: [number, undefined], projectId: [text, undefined], title: [text, ''], branch: text, url: text, preview: yesNo, count: number })), []],
    costs: [list(shape<LiveCost>({
      month: [text, undefined], currency: [text, undefined], total: [number, undefined], items: [list(shape<LiveCost['items'][number]>({ name: [text, undefined], amount: [number, undefined] })), []],
      projects: [list(shape<LiveCost['projects'][number]>({ id: [text, undefined], amount: [number, undefined] })), []],
    })), []],
    domains: [list(shape<Live['domains'][number]>({ name: [text, undefined], expiresOn: day, autoRenew: yesNo, registrar: text })), []],
    alerts: [list(shape<LiveAlert>({ projectId: [text, undefined], level: [oneOf(levels), undefined], package: [text, ''], ecosystem: [text, ''], title: [text, ''], fixedIn: text, url: [text, ''], at: [number, 0] })), []],
  }),
}

/** An item that is safe to show, or an error when it is none at all. Changes the object it gets. */
export function mend(raw: unknown): Entity {
  const kind = isObject(raw) ? raw.kind : undefined
  if (typeof kind !== 'string') throw new Error('That is not an item.')
  // What this version does not know, such as an account at a provider that came later, stays as it is. Nothing shows it.
  if (!Object.hasOwn(ENTITY, kind)) return raw as unknown as Entity
  return (ENTITY[kind as Kind](raw) ?? { ...(raw as object), kind: 'unknown' }) as Entity
}
