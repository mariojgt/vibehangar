import type { App, Data, Environment, Needs, PhoneOs, Phones, Rec } from './model.ts'
import { CONNECTOR_NAME } from './connectors.ts'
import { actionsSecrets, hostKeys } from './live.ts'
import { environmentsOf, variables, variablesOf } from './lookup.ts'
import { keyPage, PROVIDER, providerForKey } from './providers.ts'

/** Compares what an app needs with what is saved. Works on names only, so read-only tokens can use it too. */

export type NeedGroup = 'keys' | 'phones' | 'accounts' | 'files' | 'basics'
export const NEED_GROUPS: Record<NeedGroup, string> = { keys: 'Keys', phones: 'Android and iPhone', accounts: 'Accounts', files: 'Signing files', basics: 'Basics' }

export interface Need {
  /** Stays the same between scans, so "does not apply" is remembered. */
  id: string
  group: NeedGroup
  title: string
  ok: boolean
  text: string
  provider?: string
  /** Where to create or find it. */
  url?: string
  /** For keys: the environments that still lack it. Empty when it is saved nowhere. */
  missingIn?: Rec<Environment>[]
  /** The record that has the gap. */
  recordId?: string
  /** The host that has this key and shows its value, such as Vercel. */
  onHost?: string
}
export interface AppNeeds {
  app: Rec<App>
  scan?: Needs
  needs: Need[]
  missing: Need[]
  ready: number
  /** Needs the user said do not apply. */
  skipped: Need[]
  phones: Phones
}

export const STORES: Record<PhoneOs, { os: string; provider: string; idName: string; key: string; file: RegExp; purpose: RegExp; testing: string; page: (p: { id?: string; appleId?: string }) => string | undefined }> = {
  android: {
    os: 'Android', provider: 'google-play', idName: 'Package name', key: 'Signing key', file: /\.(jks|keystore)$/i, purpose: /android signing key/i, testing: 'Internal testing',
    page: (p) => p.id && `https://play.google.com/store/apps/details?id=${encodeURIComponent(p.id)}`,
  },
  ios: {
    os: 'iPhone', provider: 'apple-developer', idName: 'Bundle ID', key: 'Certificate or App Store Connect key', file: /\.(p8|p12|mobileprovision)$/i, purpose: /apple (api|signing|provisioning)|signing certificate/i, testing: 'TestFlight',
    page: (p) => p.appleId && `https://apps.apple.com/app/id${encodeURIComponent(p.appleId)}`,
  },
}
/** The names Vibehangar suggests for what an Android signing key needs to open. */
export const SIGNING_KEYS = ['ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD']
const SIGNING_PASSWORD = /(STORE|KEY|SIGNING|UPLOAD)\w*_?PASS(WORD|PHRASE)?$/i

/** Pass `scan` to judge a fresher scan than the saved one. */
export function appNeeds(d: Data, app: Rec<App>, scan: Needs | undefined = app.needs): AppNeeds {
  const all: Need[] = []
  const phones: Phones = { ...scan?.phones, ...app.phones }
  const systems = (['android', 'ios'] as const).filter((os) => phones[os])
  const files = d.files.filter((f) => f.appId === app.id)
  const services = d.services.filter((x) => x.appIds.includes(app.id))
  const envs = environmentsOf(d, app.id)
  const saved = new Map(envs.map((e) => [e.id, new Set(variables(d, e.id).map((s) => s.key))]))
  const filled = envs.filter((e) => saved.get(e.id)!.size)
  const local = filled.find((e) => e.type === 'local')
  const prod = filled.find((e) => e.type === 'production')

  const onHosts = hostKeys(d, app)
  const inBuilds = actionsSecrets(d, app).flatMap((x) => x.extra)
  const keys = new Map((scan?.keys ?? []).map((k) => [k.key, k]))
  const accepted = new Set([...keys.values()].flatMap((k) => k.or ?? []))
  // A key that is set on this computer is needed in production too, even when the code hides how it is used.
  if (local && prod) for (const k of saved.get(local.id)!) if (!keys.has(k) && !accepted.has(k)) keys.set(k, { key: k, from: '' })
  for (const k of keys.values()) {
    const names = [k.key, ...(k.or ?? [])]
    const without = filled.filter((e) => !names.some((n) => saved.get(e.id)!.has(n)))
    const nowhere = without.length === filled.length
    // Without a scan, or for keys it did not find, only local against production says something.
    const gaps = k.from ? without : without.filter((e) => e === prod)
    const ok = k.from ? filled.length > 0 && !gaps.length : !gaps.length
    if (ok && !k.from) continue
    const provider = providerForKey(k.key)
    const where = k.from ? ` Used in ${k.from}.` : ''
    // Only what the Variables page lists too, or the way there would lead to nothing.
    const hosts = onHosts.filter((h) => names.some((x) => h.extra.includes(x)))
    const host = hosts.find((h) => names.some((x) => h.extra.includes(x) && !h.hidden.includes(x)))
    const builds = inBuilds.some((x) => names.includes(x))
    const there = [...new Set(hosts.map((r) => CONNECTOR_NAME[r.provider])), ...(builds ? ['GitHub Actions'] : [])]
    const logins = provider ? [...new Set(d.services.flatMap((s) => (s.provider === provider.id && s.account ? [s.account] : [])))] : []
    // A key that exists already is better than a new one, and a new one comes from the right login.
    const help = `${there.length ? ` ${there.join(' and ')} ${there.length === 1 ? 'has' : 'have'} it${host ? '' : ', but nobody can read it there'}.` : ''}${logins.length ? ` You sign in to ${provider!.name} as ${logins.slice(0, 3).join(' or ')}.` : ''}`
    all.push({
      onHost: ok || !host ? undefined : CONNECTOR_NAME[host.provider], id: `key:${k.key}`, group: 'keys', title: k.key, ok, provider: provider?.id, url: keyPage(provider), missingIn: gaps,
      text: ok ? `Saved in ${filled.map((e) => e.name).join(' and ')}.` : (nowhere ? 'Not saved anywhere.' : `Not in ${gaps.map((e) => e.name).join(' or ')}.`) + (k.or?.length ? ` ${k.or.join(' or ')} works too.` : '') + where + help,
    })
  }

  for (const os of systems) {
    const { provider, idName, key, file, purpose } = STORES[os]
    const phone = phones[os]!
    const name = PROVIDER.get(provider)!.name
    const need = (id: string, title: string, ok: boolean, text: string, more: Partial<Need> = {}) => all.push({ id: `${os}:${id}`, group: 'phones', title, ok, text, provider, ...more })
    const account = services.find((x) => x.provider === provider)
    need('account', `${name} account`, !!account?.account, account?.account ? `You sign in as ${account.account}.` : account ? 'Nobody wrote down which login this uses.' : `Add the ${name} account that publishes this app.`, { url: PROVIDER.get(provider)!.dashboard, recordId: account?.id })
    need('id', idName, !!phone.id, phone.id ?? 'Not known yet. It can never change after the first release.', { recordId: app.id })
    const found = scan?.files.find((f) => purpose.test(f.purpose))?.path ?? phone.keystore
    const saved = files.find((f) => file.test(f.name) || purpose.test(f.purpose ?? ''))
    need('key', key, !!saved, saved ? `${saved.name} is saved.` : `${found ? `${found} is only on your computer.` : 'None saved.'} ${os === 'android' ? 'Without it you cannot update the app.' : 'You need it to send builds to Apple.'}`)
    if (os === 'android') {
      const ok = variablesOf(d, app.id).some((x) => SIGNING_PASSWORD.test(x.key)) || files.some((f) => /^key(store)?\.properties$/.test(f.name))
      need('passwords', 'Signing passwords', ok, ok ? 'Saved.' : 'The signing key cannot be opened without its passwords.')
    }
  }

  for (const s of services) {
    if (systems.some((os) => STORES[os].provider === s.provider)) continue
    const p = PROVIDER.get(s.provider)
    // A database on your own machine has no account to sign in to.
    if (s.category === 'database' && !p?.dashboard && !s.dashboardUrl) continue
    all.push({
      id: `account:${s.id}`, group: 'accounts', title: s.name, ok: !!s.account, provider: s.provider, url: s.dashboardUrl ?? p?.dashboard, recordId: s.id,
      text: s.account ? `You sign in as ${s.account}.` : 'Nobody wrote down which login this uses.',
    })
  }

  for (const f of scan?.files ?? []) {
    if (systems.some((os) => STORES[os].purpose.test(f.purpose))) continue
    const ok = files.some((x) => x.path === f.path || x.name === f.path.split('/').pop())
    all.push({ id: `file:${f.path}`, group: 'files', title: f.purpose, ok, text: ok ? `${f.path} is saved.` : `${f.path} is only on your computer.` })
  }

  const site = envs.find((e) => e.type === 'production')?.url
  all.push({ id: 'code', group: 'basics', title: 'Code repository', ok: !!app.repos?.length, url: app.repos?.[0]?.url, recordId: app.id, text: app.repos?.length ? app.repos[0]!.url.replace(/^https?:\/\//, '') : app.localPath ? 'The code is only on one computer.' : 'Nobody wrote down where the code is.' })
  if (app.status === 'live') all.push({ id: 'address', group: 'basics', title: 'Production address', ok: !!site, url: site, recordId: envs.find((e) => e.type === 'production')?.id, text: site ? site.replace(/^https?:\/\//, '') : 'This app is live, but its address is not saved.' })
  all.push({ id: 'setup', group: 'basics', title: 'Setup steps', ok: !!app.setup, recordId: app.id, text: app.setup ? 'Written under Setup.' : 'Nothing explains how to start this app on a new computer.' })

  const skip = new Set(app.notNeeded)
  const needs = all.filter((n) => n.ok || !skip.has(n.id))
  const missing = needs.filter((n) => !n.ok)
  return { app, scan, phones, needs, missing, ready: needs.length - missing.length, skipped: all.filter((n) => !n.ok && skip.has(n.id)) }
}

export const allNeeds = (d: Data): AppNeeds[] => d.apps.filter((a) => a.status !== 'archived').map((a) => appNeeds(d, a))

/** Missing keys of every app, grouped by who issues them. Keys of no known provider come last, as `undefined`. */
export function keysToGet(list: AppNeeds[]): { provider?: string; url?: string; keys: { need: Need; app: Rec<App> }[] }[] {
  const out = new Map<string, ReturnType<typeof keysToGet>[number]>()
  for (const { app, missing } of list)
    for (const need of missing) {
      if (need.group !== 'keys') continue
      const g = out.get(need.provider ?? '') ?? { provider: need.provider, url: need.url, keys: [] }
      g.keys.push({ need, app })
      out.set(need.provider ?? '', g)
    }
  return [...out.values()].sort((a, b) => Number(!a.provider) - Number(!b.provider) || b.keys.length - a.keys.length)
}
