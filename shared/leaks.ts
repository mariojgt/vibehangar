import { holdsValue } from './dotenv.ts'
import type { App, Data, Leak, Rec } from './model.ts'
import { environmentsOf, variables } from './lookup.ts'
import { looksSensitive, providerForKey } from './providers.ts'
import { plain } from './text.ts'

/** Names that a build tool copies into the page or the app, where everybody who opens it can read the value. */
export const IN_BROWSER = /^(NEXT_PUBLIC|NUXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|GATSBY|VUE_APP|NG_APP|MIX|STORYBOOK|PLASMO_PUBLIC|PUBLIC)_/
export const inBrowser = (key: string): boolean => IN_BROWSER.test(key.toUpperCase())
/** Services whose keys are in every page and app that uses them, and keys that are made for that. */
const FOR_ALL = /PUBLISHABLE|PUBLIC|ANON|SITE_?KEY|CLIENT_ID|SENTRY\w*DSN|FIREBASE|GOOGLE_MAPS|MAPBOX|POSTHOG(?!.*PERSONAL)|(PUSHER|REVERB)_APP_KEY|SEARCH_(ONLY_)?(API_)?KEY|(MIXPANEL|AMPLITUDE|SEGMENT|LOGROCKET|CLARITY)\w*(TOKEN|KEY)|MEASUREMENT|TURNSTILE_SITE|ONESIGNAL_APP_ID|REVENUECAT|REVENUE_CAT|SUPERWALL|WALLET_?CONNECT|REOWN|ALCHEMY|INFURA/
/** The same services have other keys that nobody else may have, and those say so in their name. */
const FOR_OWNER = /SECRET|PRIVATE|PASSW|SERVICE_ACCOUNT|CREDENTIAL|ADMIN|(AUTH|REFRESH|PERSONAL)\w*_TOKEN|^FIREBASE_TOKEN|REST_(API_)?KEY/
/** Keys that are made to be seen by everybody, although their name sounds like a secret. */
export function madeForAll(key: string, value = ''): boolean {
  if (/^(pk_|pk\.|phc_|sb_publishable_)/.test(value)) return true
  const name = key.toUpperCase().replace(IN_BROWSER, '')
  return FOR_ALL.test(name) && !FOR_OWNER.test(name) && !/^sk[._-]/.test(value) && !keysIn(value).length
}

/** Whether the value of a variable with this name ends up with every visitor although only the server should have it. */
export function sentToBrowser(key: string): boolean {
  const k = key.toUpperCase()
  const rest = k.replace(IN_BROWSER, '')
  if (rest === k || madeForAll(k)) return false
  if (/(SECRET(_KEY|_TOKEN)?|SERVICE_ROLE(_KEY)?|PRIVATE_KEY|PASSWORD|ADMIN_(API_)?(KEY|TOKEN)|DATABASE_URL)$/.test(rest)) return true
  const p = providerForKey(rest)
  return /(KEY|TOKEN)$/.test(rest) && !!p && (p.category === 'ai' || p.category === 'email' || ['stripe', 'github', 'gitlab', 'twilio', 'notion', 'airtable'].includes(p.id))
}

/** What kinds of keys look like. Only ones that nobody but their owner may have. */
const KINDS: [name: string, looks: RegExp][] = [
  ['Anthropic API key', /\bsk-ant-[\w-]{40,}/g], ['OpenRouter API key', /\bsk-or-v1-[0-9a-f]{64}/g],
  ['OpenAI API key', /\bsk-(?:proj|svcacct|admin)-[\w-]{40,}|\bsk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/g],
  ['Stripe secret key', /\b[sr]k_live_[A-Za-z0-9]{20,}/g], ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9+/]{32,}/g], ['AWS access key', /\bA(?:KI|SI)A[0-9A-Z]{16}\b/g],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_\w{60,}/g], ['GitLab token', /\bglpat-[\w-]{20,}/g], ['npm token', /\bnpm_[A-Za-z0-9]{36}/g],
  ['Slack token', /\bxox[abeprs]-[\w-]{24,}/g], ['Slack webhook', /hooks\.slack\.com\/services\/T\w{6,}\/B\w{6,}\/\w{20,}/g],
  ['Discord webhook', /discord(?:app)?\.com\/api\/webhooks\/\d{15,}\/[\w-]{60,}/g], ['SendGrid API key', /\bSG\.[\w-]{22}\.[\w-]{43}/g], ['Resend API key', /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}/g],
  ['Supabase secret key', /\bsb_secret_[\w-]{20,}/g], ['Supabase access token', /\bsbp_[0-9a-f]{40}/g], ['Shopify token', /\bshp(?:at|ss|ca|pa)_[0-9a-fA-F]{32}/g],
  ['DigitalOcean token', /\bdo[opr]_v1_[0-9a-f]{64}/g], ['Hugging Face token', /\bhf_[A-Za-z0-9]{34}/g], ['Groq API key', /\bgsk_[A-Za-z0-9]{50,}/g], ['Replicate token', /\br8_[A-Za-z0-9]{37}/g],
  ['Perplexity API key', /\bpplx-[A-Za-z0-9]{48}/g], ['xAI API key', /\bxai-[A-Za-z0-9]{70,}/g], ['Linear API key', /\blin_api_[A-Za-z0-9]{40}/g], ['Figma token', /\bfigd_[\w-]{40,}/g],
  ['Notion token', /\bntn_[A-Za-z0-9]{40,}/g], ['Vibehangar token', /\b(?:vhgr|apptrk)_[\w-]{40,}/g],
  ['Private key', /-----BEGIN (?:[A-Z]+ ){0,2}PRIVATE KEY-----(?:\\n|\s)+[A-Za-z0-9+/=]{40,}/g],
  ['Address with a password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@/'"`<>{}$]{0,100}:[^\s:@/'"`<>{}$]{8,200}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g],
  ['Supabase service role key', /\beyJ[\w-]{10,500}\.eyJ[\w-]{10,2000}\.[\w-]{20,500}/g],
]
/** Most texts have no key in them. This finds out with one look whether one is worth more. */
const WORTH_A_LOOK = [
  /\b(?:sk-|[sr]k_live_|whsec_|A[KS]IA|gh[pousr]_|github_pat_|glpat-|npm_|xox[abeprs]-|re_|sb_secret_|sbp_|shp(?:at|ss|ca|pa)_|do[opr]_v1_|hf_|gsk_|r8_|pplx-|xai-|lin_api_|figd_|ntn_|vhgr_|apptrk_|eyJ|SG\.)[\w-]{15}/,
  /hooks\.slack\.com\/|\/api\/webhooks\/|PRIVATE KEY-----|:\/\/[^\s:@/'"`<>{}$]{0,100}:[^\s:@/'"`<>{}$]{8,200}@/,
]
const MADE_UP = /example|your|placeholder|dummy|sample|changeme|hunter2|password@|(.)\1{5}|1234567|abcdefgh|localhost|\b(?:127|10|192\.168)\.\d|@[\w.-]*\.(?:internal|local|test|invalid)\b/i

/** Long and mixed enough to be a real key, and not a word that stands in for one. */
export const looksReal = (value: string): boolean => value.length >= 12 && !MADE_UP.test(value) && new Set(value).size >= 8

/** Names that sound like a key and say something about one. */
const ABOUT_A_KEY = /PRIVATE_KEY_ID$|_(TYPE|NAME|HEADER|EXPIR\w*|TTL|LIFETIME|ALGORITHM|PREFIX|PATH|FILE|DIR|ENDPOINT|ISSUER|AUDIENCE|VERSION|ENABLED|LIMIT)(_\w+)?$/
/** Whether a variable holds a key that only its owner may have. An address counts when there is a password in it, or when whoever knows it may send something. */
export function holdsKey(key: string, value: string): boolean {
  if (!(looksSensitive(key) || sentToBrowser(key)) || ABOUT_A_KEY.test(key.toUpperCase()) || madeForAll(key, value) || !looksReal(value)) return false
  return !/^[a-z][\w+.-]*:\/\//i.test(value) || /:\/\/[^\s/@]{0,200}:[^\s/@]{4,500}@[\w-]{1,63}\./.test(value) || /webhook|hooks\./i.test(`${key} ${value}`)
}

/** Keys in a file that should only show the names of the variables. Only well-known kinds count, because a value that stands in for a key can look like one. */
export const exampleKeys = (pairs: { key: string; value: string }[]): string[] => pairs.filter((p) => keysIn(p.value).length > 0).map((p) => p.key)

/** A supabase token says itself whether it is the one that may do everything. */
function serviceRole(token: string): boolean {
  try {
    const x = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: unknown; iss?: unknown }
    return x.role === 'service_role' && x.iss !== 'supabase-demo'
  } catch {
    return false
  }
}
/** The keys that are written out in a text: what kind each is and where it starts. */
export function keysIn(text: string): { what: string; at: number }[] {
  if (!WORTH_A_LOOK.some((x) => x.test(text))) return []
  const out: { what: string; at: number }[] = []
  for (const [what, looks] of KINDS) for (const m of text.matchAll(looks)) if (what === 'Supabase service role key' ? serviceRole(m[0]) : looksReal(m[0])) out.push({ what, at: m.index })
  return out
}

/**
 * A text that people wrote, without the lines that have a key in them. Every AI token can read what is saved of it.
 * `mine` are the keys of the project, which may look like anything.
 */
export function withoutKeys(text: string, mine: Iterable<string> = []): string {
  const keys = [...mine]
  return text.split('\n').filter((line) => {
    if (keysIn(line).length || keys.some((k) => line.includes(k))) return false
    // "PORT=3000 npm start" is a step like any other. Only what comes after the name of a key is not.
    const rest = line.replace(/\b([A-Za-z_]\w{0,80})(\s{0,5}[=:]\s{0,5})(?=["']?\S)/g, (all, name: string, is: string) => (looksSensitive(name) && (is.includes('=') || /_/.test(name)) ? all : `${name} `))
    return !holdsValue(rest)
  }).join('\n')
}

/** For the list of things the owner says are fine as they are. One for each key, so that another one in the same file is still shown. */
export const leakIds = (x: Leak): string[] => x.what.map((key) => `leak:${x.where}:${x.file}:${key}`)
/**
 * What is open for an app: what the last scan found, and saved variables whose name sends them to every visitor. The
 * names are looked at here as well, for apps that were never scanned.
 */
export function leaksOf(d: Data, app: Rec<App>): Leak[] {
  const scan = app.needs?.leaks ?? []
  const known = new Set(scan.flatMap((x) => (x.where === 'browser' ? x.what : [])))
  const named = environmentsOf(d, app.id).flatMap((e): Leak[] => {
    const what = variables(d, e.id).filter((s) => s.hasSecret && !known.has(s.key) && sentToBrowser(s.key)).map((s) => s.key)
    return what.length ? [{ where: 'browser', file: e.name, what }] : []
  })
  const fine = new Set(app.notNeeded)
  return [...scan, ...named].map((x) => ({ ...x, what: x.what.filter((_, i) => !fine.has(leakIds(x)[i]!)) })).filter((x) => x.what.length).sort((a, b) => LEAK_ORDER.indexOf(a.where) - LEAK_ORDER.indexOf(b.where))
}
export const allLeaks = (d: Data): { app: Rec<App>; leak: Leak }[] => d.apps.filter((a) => a.status !== 'archived').flatMap((app) => leaksOf(d, app).map((leak) => ({ app, leak })))
/** In one line: where it is and which keys. */
export const sayLeak = (x: Leak): string => `${plain(x.file)}${x.line ? `:${x.line}` : ''} (${x.what.map((w) => plain(w)).join(', ')})`

/** Places that could not be looked at. 'git' when no repository was in sight, as when a page may only read a folder inside of one. */
export type Unseen = Leak['where'] | 'git'
/** What a scan could not look at, for whoever reads its result. */
export const sayUnseen = (unseen: Unseen[]): string[] => [
  unseen.includes('repo') ? 'Git did not say which files are in the repository, so keys in it may be missing here. "git status" in this folder shows why.'
    : unseen.includes('history') ? 'Git did not show the older versions of the files, so keys in them may be missing here.' : '',
  unseen.includes('code') ? 'There is more code than a scan reads, so keys in the rest of it may be missing here.' : '',
].filter(Boolean)

/** What it means and what to do, in the order of how much it matters. */
export const LEAK_TEXT: Record<Leak['where'], { title: string; risk: string; fix: string }> = {
  repo: { title: 'In the Git repository', risk: 'Everybody who can see the repository can read these keys.', fix: 'Make new keys first. Then take the file out of Git with "git rm --cached" and add it to .gitignore.' },
  history: { title: 'In the history of the repository', risk: 'The file is gone from the repository, but every older version is still there, and these keys still work.', fix: 'Make new keys. The old ones in the history are then worth nothing.' },
  code: { title: 'Written out in the code', risk: 'Everybody who can see the code can read the key.', fix: 'Make a new key, save it as a variable, and let the code read it from there.' },
  browser: { title: 'Sent to every visitor', risk: 'A variable with a name like this is copied into the page or the app, where anybody can read it.', fix: 'Make a new key, save it under a name without that beginning, and use it only on the server.' },
  next: { title: 'Would go into the next commit', risk: 'Git does not ignore this file yet.', fix: 'Add it to .gitignore before you commit.' },
}
/** Kinds of places that everybody can read when the repository is public. */
export const IN_REPO: Leak['where'][] = ['repo', 'history', 'code']
export const PUBLIC_RISK = 'The repository is public, and programs search GitHub for keys all day. So take these as stolen, and turn them off at their service first.'
export const LEAK_ORDER = Object.keys(LEAK_TEXT) as Leak['where'][]

const TASK: Record<Leak['where'], string> = {
  repo: 'These files are in the Git repository with keys in them. Add them to .gitignore and take them out of Git with "git rm --cached", without deleting them from the disk. Put a .env.example with empty values in their place.',
  history: 'The history of the repository has these keys, and they are still in use. Do not rewrite the history. Only remind me to replace them.',
  code: 'These keys are written out in the code. Read them from variables instead, add the names to .env.example, and check that no .env file is in Git.',
  browser: 'The names of these variables make the build copy them into the page or the app. Move what uses them to the server, rename them without that beginning, and check that nothing in the browser needs them.',
  next: 'Git does not ignore these files yet. Add them to .gitignore.',
}
/** A request an AI coding tool can work from. It names the places, and asks the owner to make the new keys. */
export const leakTask = (list: { app: Rec<App>; leak: Leak }[]): string =>
  `Keys of my projects are in places where other people can see them. Fix the places below. Never print a key, and change nothing else. At the end, list the keys I have to replace, because moving a key does not make it secret again. I make the new ones myself.\n\n${LEAK_ORDER.flatMap((where) => {
    const mine = list.filter((x) => x.leak.where === where)
    return mine.length ? [`${TASK[where]}\n${mine.map((x) => `- ${plain(x.app.name)}: ${sayLeak(x.leak)}`).join('\n')}`] : []
  }).join('\n\n')}`
