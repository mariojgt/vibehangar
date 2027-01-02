import { ApiError } from './api.ts'
import { signAws } from './aws.ts'
import type { Data, Rec, Secret } from './model.ts'
import { providerForKey } from './providers.ts'
import type { Change, Vault } from './vault.ts'

/**
 * Asks a service whether a key still works, with a question that changes nothing and costs nothing. A key only goes to
 * the company that made it, and only when its own look says so: a name such as OPENAI_API_KEY is not enough, because
 * many people use it for other services. Nothing is asked before a person, or an AI tool on their behalf, says so.
 */
type Verdict = 'works' | 'refused' | 'unsure'
interface Service {
  /** Id of the provider in providers.ts. */
  id: string
  name: string
  looks: RegExp
  /** Others give out keys that look like this too, so the name has to say whose it is. */
  named?: RegExp
  url: string | ((key: string) => string)
  headers?: (key: string) => Record<string, string>
  post?: string
  /** What it says to a good key that may do little. Without these words nothing is concluded from a "no". */
  limited?: RegExp
  /** What it says to a bad key, when a 401 can mean something else too or it does not use one. */
  refused?: RegExp
  /** Only for services that say it in another way than most. */
  says?: (status: number, text: string) => Verdict | undefined
}
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })

const SERVICES: Service[] = [
  { id: 'anthropic', name: 'Anthropic', looks: /^sk-ant-api\d\d-[\w-]{80,}$/, url: 'https://api.anthropic.com/v1/models?limit=1', headers: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }), limited: /"permission_error"/ },
  { id: 'openai', name: 'OpenAI', looks: /^sk-(?:(?:proj|svcacct)-[\w-]{40,}|[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20})$/, url: 'https://api.openai.com/v1/models', limited: /Missing scopes|insufficient permissions for this operation/i, refused: /invalid_api_key|Incorrect API key/i },
  { id: 'openrouter', name: 'OpenRouter', looks: /^sk-or-v1-[0-9a-f]{64}$/, url: 'https://openrouter.ai/api/v1/key' },
  { id: 'groq', name: 'Groq', looks: /^gsk_[A-Za-z0-9]{50,}$/, url: 'https://api.groq.com/openai/v1/models' },
  { id: 'xai', name: 'xAI', looks: /^xai-[A-Za-z0-9]{70,}$/, url: 'https://api.x.ai/v1/api-key' },
  { id: 'huggingface', name: 'Hugging Face', looks: /^hf_[A-Za-z0-9]{34}$/, url: 'https://huggingface.co/api/whoami-v2' },
  { id: 'replicate', name: 'Replicate', looks: /^r8_[A-Za-z0-9]{37}$/, url: 'https://api.replicate.com/v1/account' },
  // Google says "leaked" when it found the key in public and switched it off. Any other 403 is a limit that the owner set.
  { id: 'gemini', name: 'Google', looks: /^AIza[\w-]{35}$/, url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', headers: (k) => ({ 'x-goog-api-key': k }), refused: /API_KEY_INVALID|reported as leaked/i, limited: /API_KEY_(SERVICE|HTTP_REFERRER|IP_ADDRESS|ANDROID_APP|IOS_APP)_BLOCKED|SERVICE_DISABLED/ },
  // Clerk, Paystack and others start with the same letters, so the length and the name count too.
  { id: 'stripe', name: 'Stripe', looks: /^[sr]k_(?:live|test)_(?:[A-Za-z0-9]{24}|51[A-Za-z0-9]{80,})$/, url: 'https://api.stripe.com/v1/balance', named: /_[A-Za-z0-9]{24}$/, limited: /does ?n.t have (the required )?permissions|does not have the required permissions/i },
  { id: 'github', name: 'GitHub', looks: /^(?:gh[pou]_[A-Za-z0-9]{36}|github_pat_\w{60,})$/, url: 'https://api.github.com/user', headers: (k) => ({ ...bearer(k), Accept: 'application/vnd.github+json' }), limited: /Resource not accessible by/i },
  { id: 'vercel', name: 'Vercel', looks: /^vcp_\w{20,}$/, url: 'https://api.vercel.com/v2/user', says: (_, text) => (/"invalidToken":\s*true/.test(text) ? 'refused' : undefined) },
  { id: 'netlify', name: 'Netlify', looks: /^nf[a-z]_[\w-]{20,}$/, url: 'https://api.netlify.com/api/v1/user' },
  { id: 'digitalocean', name: 'DigitalOcean', looks: /^do[op]_v1_[0-9a-f]{64}$/, url: 'https://api.digitalocean.com/v2/account' },
  { id: 'render', name: 'Render', looks: /^rnd_[A-Za-z0-9]{20,}$/, url: 'https://api.render.com/v1/owners?limit=1', named: /./ },
  { id: 'fly', name: 'Fly.io', looks: /^FlyV1 fm\d[a-z]?_\S{40,}$/, url: 'https://api.machines.dev/v1/tokens/current' },
  { id: 'supabase', name: 'Supabase', looks: /^sbp_[0-9a-f]{40}$/, url: 'https://api.supabase.com/v1/projects' },
  { id: 'resend', name: 'Resend', looks: /^re_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}$/, url: 'https://api.resend.com/domains', limited: /restricted to only send/i },
  { id: 'sendgrid', name: 'SendGrid', looks: /^SG\.[\w-]{22}\.[\w-]{43}$/, url: 'https://api.sendgrid.com/v3/scopes' },
  { id: 'slack', name: 'Slack', looks: /^xox[bp]-[\w-]{24,}$/, url: 'https://slack.com/api/auth.test', post: '', says: (_, text) => (/"ok":\s*true/.test(text) ? 'works' : /invalid_auth|token_revoked|token_expired|account_inactive/.test(text) ? 'refused' : 'unsure') },
  { id: 'telegram', name: 'Telegram', looks: /^\d{8,10}:[\w-]{35}$/, url: (k) => `https://api.telegram.org/bot${k}/getMe`, headers: () => ({}), named: /./ },
  { id: 'notion', name: 'Notion', looks: /^ntn_[A-Za-z0-9]{40,}$/, url: 'https://api.notion.com/v1/users/me', headers: (k) => ({ ...bearer(k), 'Notion-Version': '2022-06-28' }), limited: /restricted_resource/ },
  { id: 'linear', name: 'Linear', looks: /^lin_api_[A-Za-z0-9]{40}$/, url: 'https://api.linear.app/graphql', headers: (k) => ({ Authorization: k }), post: '{"query":"{ viewer { id } }"}', says: (_, text) => (/"viewer":\s*\{/.test(text) ? 'works' : /AUTHENTICATION_ERROR/.test(text) ? 'refused' : undefined) },
  { id: 'airtable', name: 'Airtable', looks: /^pat[A-Za-z0-9]{14}\.[0-9a-f]{64}$/, url: 'https://api.airtable.com/v0/meta/whoami' },
  { id: 'figma', name: 'Figma', looks: /^figd_[\w-]{40,}$/, url: 'https://api.figma.com/v1/me', headers: (k) => ({ 'X-Figma-Token': k }), refused: /invalid token/i, limited: /invalid scope/i },
  { id: 'npm', name: 'npm', looks: /^npm_[A-Za-z0-9]{36}$/, url: 'https://registry.npmjs.org/-/whoami' },
]
/** Names of all services that can be asked. */
export const ASKABLE = [...SERVICES.map((s) => s.name), 'AWS']
/** A good key can get a "no" with these words: it may do little, comes from the wrong place, or too much was asked. */
const UNCLEAR = /scope|permission|restricted|insufficient|not authorized|\bIP\b|attempts|limit|too many|suspended/i
/** Some services can also be run by a company itself. Then an address of its own is next to the key, and the key belongs there. */
const OWN_SERVER: Record<string, [key: RegExp, usual: string]> = {
  github: [/(^|[_-])(GITHUB|GH|GHE|GHES|GIT|OCTOKIT|ENTERPRISE)([_-]|$)|^(GITHUB|GHE)\w*(URL|HOST)$/i, 'github.com'],
  // Much other storage is used with the same programs, and with keys that look the same.
  aws: [/(AWS|S3|R2|B2|MINIO|SPACES|WASABI|STORAGE|BUCKET|OBJECT).*(ENDPOINT|HOST|URL|URI|BASE|SERVER|DOMAIN)|^ENDPOINT(_URL)?$/i, 'amazonaws.com'],
}
/** Where people come back to after they signed in, and the like. That says nothing about where the key belongs. */
const NOT_ABOUT_IT = /(^|[_-])(CALLBACK|REDIRECT|EMAIL|VERSION|WEBHOOK(?![_-]HOST))([_-]|$)/i
/** Whether a variable next to a key says that the key is for a server of its own. In doubt it does: a key that is not tested is better than one that goes to the wrong company. */
export function saysOwnServer(service: string, key: string, value: string): boolean {
  const own = OWN_SERVER[service]
  if (!own?.[0].test(key) || !value || isAt(value, own[1])) return false
  // Only a server of their own has a version or a name like this.
  if (service === 'github' && /(GITHUB|GH)[_-]?ENTERPRISE|(^|[_-])GHES?([_-]|$)/i.test(key)) return true
  if (NOT_ABOUT_IT.test(key)) return false
  if (/^\w+:\/\/|^[\w.-]+@[\w.-]+:/.test(value)) return true
  // A file, and an owner with a repository. No owner has a dot in the name.
  if (/^(~|\.{1,2})?\/|\.(pem|key|p8|json|ya?ml|txt|crt)$/i.test(value) || (/REPO/i.test(key) && /^[\w-]+\/[\w.-]+$/.test(value))) return false
  // The name of a server at home or in an office often has no dot.
  return /\w\.\w|:\d+(\/|$)|\/api(\/|$)/.test(value) || /(HOST|URL|URI|SERVER|DOMAIN|ENDPOINT|API|BASE|INSTANCE)$/i.test(key)
}
const isAt = (address: string, domain: string): boolean => {
  try {
    // Git also writes git@host:folder.
    const { hostname } = new URL(/^\w+:\/\//.test(address) ? address.replace(/^\w+:/, 'https:') : `https://${address.replace(/^([\w.-]+@[\w.-]+):(?!\d)/, '$1/')}`)
    return hostname === domain || hostname.endsWith(`.${domain}`)
  } catch {
    return false
  }
}

/** The service that made this key, if it can be asked. */
export function askedAt(key: string, value: string): { id: string; name: string } | undefined {
  const s = SERVICES.find((x) => x.looks.test(value.trim()))
  if (!s) return undefined
  const named = providerForKey(key)?.id
  if (s.named?.test(value.trim()) && named !== s.id) return undefined
  if ((s.id === 'stripe' && named && named !== 'stripe') || (s.id === 'github' && /GHE|ENTERPRISE/i.test(key))) return undefined
  return { id: s.id, name: s.name }
}

export async function askService(id: string, value: string, o: { fetch?: typeof fetch } = {}): Promise<Verdict> {
  const s = SERVICES.find((x) => x.id === id)!
  const key = value.trim()
  let status: number
  let text: string
  try {
    const res = await (o.fetch ?? fetch)(typeof s.url === 'string' ? s.url : s.url(key), {
      method: s.post === undefined ? 'GET' : 'POST', headers: { ...(s.headers ?? bearer)(key), ...(s.post && { 'Content-Type': 'application/json' }) }, ...(s.post && { body: s.post }),
      // Another address must not get the key.
      redirect: 'error', signal: AbortSignal.timeout(20000),
    })
    status = res.status
    text = (await res.text()).slice(0, 20000)
  } catch {
    return 'unsure'
  }
  const own = s.says?.(status, text)
  if (own) return own
  if (status >= 200 && status < 300) return 'works'
  if (status < 400 || status >= 500 || status === 429) return 'unsure'
  if (s.limited?.test(text)) return 'works'
  if (s.refused) return s.refused.test(text) ? 'refused' : 'unsure'
  if (UNCLEAR.test(text)) return 'unsure'
  return status === 401 || /invalid (?:api )?key|(?:key|token) is (?:invalid|expired)|incorrect api key/i.test(text) ? 'refused' : 'unsure'
}

const AWS_ID = /^AKIA[A-Z2-7]{16}$/
/** The other half of an AWS key has no look of its own, so its name has to fit: AWS_ACCESS_KEY_ID goes with AWS_SECRET_ACCESS_KEY. */
const halfOf = (key: string) => key.toUpperCase().replace(/SECRET|ACCESS|KEY|ID|_|-/g, '')
/** AWS has separate clouds for China and for the government of the US, and each only knows its own keys. */
const OTHER_CLOUD = /^(cn|us-gov)-/

/**
 * AWS gives out a key in two parts. Only the first one travels, because the second one signs the question and stays here.
 * This question is allowed for every key, whatever else it may do.
 */
async function askAws(accessKeyId: string, secretAccessKey: string, o: { fetch?: typeof fetch; now?: number }): Promise<{ id: Verdict; secret?: Verdict }> {
  const [url, body] = ['https://sts.amazonaws.com/', 'Action=GetCallerIdentity&Version=2011-06-15']
  try {
    const headers = await signAws({ method: 'POST', url, body, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' } }, { accessKeyId, secretAccessKey }, 'us-east-1', 'sts', o.now ?? Date.now())
    const res = await (o.fetch ?? fetch)(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(20000) })
    const text = (await res.text()).slice(0, 20000)
    if (res.ok) return { id: 'works', secret: 'works' }
    if (/InvalidClientTokenId|UnrecognizedClient/.test(text)) return { id: 'refused' }
    // A computer with a wrong clock gets the same answer, but then the text is about the time.
    if (/SignatureDoesNotMatch/.test(text) && !/expired|not yet current/i.test(text)) return { id: 'works', secret: 'refused' }
  } catch {}
  return { id: 'unsure' }
}

/** What a service said about a value holds until the value changes. */
export const isDead = (s: Secret): boolean => s.works === false && (s.checkedAt ?? 0) >= s.changedAt

export interface Tested {
  secret: Rec<Secret>
  service: string
  says: Verdict
}
export interface TestResult {
  tested: Tested[]
  /** Keys of services that cannot be asked, or whose look says nothing. */
  skipped: number
  /** Names of keys whose saved value does not open. */
  damaged: string[]
  saved: boolean
}
/** Tests these keys and saves what the services said. The same value in several places is asked about once. */
export async function testKeys(vault: Vault, secrets: readonly Rec<Secret>[], o: { fetch?: typeof fetch; now?: number } = {}): Promise<TestResult> {
  const filled = secrets.filter((s) => s.hasSecret)
  const broken: string[] = []
  const values = await vault.readSecrets(filled.map((s) => s.id), broken)
  const valueOf = (s: Secret & { id: string }) => (values.get(s.id) ?? '').trim()
  interface Job { name: string; ask: () => Promise<(s: Rec<Secret>) => Verdict | undefined>; in: Rec<Secret>[] }
  const jobs = new Map<string, Job>()
  const around = new Map<string, Rec<Secret>[]>()
  for (const s of filled) around.set(s.environmentId, [...(around.get(s.environmentId) ?? []), s])
  const elsewhere = (id: string, s: Rec<Secret>) => around.get(s.environmentId)!.some((x) => saysOwnServer(id, x.key, valueOf(x)))
  const pairs = new Set<string>()
  for (const s of filled) {
    if (!AWS_ID.test(valueOf(s))) continue
    const near = around.get(s.environmentId)!
    const others = near.filter((x) => x !== s && /SECRET/i.test(x.key) && halfOf(x.key) === halfOf(s.key) && /^[A-Za-z0-9/+]{40}$/.test(valueOf(x)))
    const other = others[0]
    // With two different ones, nobody knows which belongs to it.
    if (!other || others.some((x) => valueOf(x) !== valueOf(other)) || elsewhere('aws', s) || near.some((x) => /REGION/i.test(x.key) && OTHER_CLOUD.test(valueOf(x)))) continue
    const [id, secret] = [valueOf(s), valueOf(other)]
    const job = jobs.get(`${id} ${secret}`) ?? { name: 'AWS', in: [], ask: () => askAws(id, secret, o).then((r) => (x: Rec<Secret>) => (valueOf(x) === id ? r.id : r.secret)) }
    job.in.push(s, other)
    jobs.set(`${id} ${secret}`, job)
    pairs.add(s.id).add(other.id)
  }
  let skipped = 0
  for (const s of filled) {
    if (pairs.has(s.id)) continue
    const value = valueOf(s)
    const at = askedAt(s.key, value)
    if (!at || elsewhere(at.id, s)) {
      if (value) skipped++
      continue
    }
    const job = jobs.get(value) ?? { name: at.name, in: [], ask: () => askService(at.id, value, o).then((says) => () => says) }
    job.in.push(s)
    jobs.set(value, job)
  }
  const tested: Tested[] = []
  const left = [...jobs.values()]
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let j = left.shift(); j; j = left.shift()) {
      const answer = await j.ask()
      for (const secret of j.in) {
        const says = answer(secret)
        if (says) tested.push({ secret, service: j.name, says })
      }
    }
  }))
  tested.sort((a, b) => a.secret.appId.localeCompare(b.secret.appId) || a.secret.environmentId.localeCompare(b.secret.environmentId) || a.secret.order - b.secret.order)
  const now = o.now ?? Date.now()
  const changes = () => tested.flatMap(({ secret, says }): Change[] => {
    const s = vault.get<Secret>(secret.id)
    // Not when it got another value while the services were answering.
    if (!s || says === 'unsure' || s.changedAt !== secret.changedAt || s.fp !== secret.fp) return []
    return [{ id: s.id, rev: s.rev, put: { ...s, checkedAt: now, works: says === 'works' } }]
  })
  // Asking takes a while. Another device may have changed one of them, and that must not lose what the services said about the rest.
  for (let tries = 0; vault.scopes.write; tries++) {
    await vault.sync()
    try {
      await vault.commit(changes())
      break
    } catch (e) {
      if (tries === 3 || !(e instanceof ApiError && e.status === 409)) throw e
    }
  }
  return { tested, skipped, saved: vault.scopes.write, damaged: broken.map((id) => vault.get<Secret>(id)?.key ?? id) }
}

/** Keys that a service refused, each value once. */
export function deadKeys(d: Data): { key: string; secret: Rec<Secret>; in: Rec<Secret>[] }[] {
  const archived = new Set(d.apps.filter((a) => a.status === 'archived').map((a) => a.id))
  const by = new Map<string, Rec<Secret>[]>()
  for (const s of d.secrets) if (isDead(s) && !archived.has(s.appId)) by.set(s.fp ?? s.id, [...(by.get(s.fp ?? s.id) ?? []), s])
  return [...by.values()].map((list) => ({ key: list[0]!.key, secret: list[0]!, in: list }))
}
