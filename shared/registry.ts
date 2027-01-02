import type { Data, Domain, Rec } from './model.ts'
import type { Vault } from './vault.ts'

/**
 * Asks the registry of a domain when it ends, with RDAP (RFC 9083), the successor of whois. Registries answer a browser
 * directly, so this does not go through the server, which must not know what is in a vault. The registry does see which
 * domain is asked about. That is why it only happens when a person clicks for it.
 *
 * From https://data.iana.org/rdap/dns.json. Only those that answer a browser and say when a domain ends. The registries
 * of .de, .eu, .nl, .ch, .au and a few more do not. `*` stands for the ending itself.
 */
const REGISTRIES: Record<string, string> = {
  'https://rdap.verisign.com/*/v1/': 'com net',
  'https://tld-rdap.verisign.com/*/v1/': 'cc',
  'https://rdap.publicinterestregistry.org/rdap/': 'org ong ngo charity foundation gives giving',
  'https://pubapi.registry.google/rdap/': 'app dev page how new day foo zip mov boo dad phd prof esq nexus meme ing rsvp channel soy eat fly here',
  'https://rdap.identitydigital.services/rdap/': `ai io me sh ac info mobi live pro studio agency run tools software wtf
    academy accountants actor apartments archi associates attorney auction band bargains bet bike bingo bio black blue boutique broker builders business
    cab cafe camera camp capital cards care careers cash casino catering center chat cheap church city claims cleaning clinic clothing coach codes coffee
    community company computer condos construction consulting contact contractors cool coupons credit cruises dance dating deals degree delivery democrat
    dental dentist diamonds digital direct directory discount doctor dog domains education email energy engineer engineering enterprises equipment estate
    events exchange expert exposed express fail family fan farm finance financial fish fitness flights florist football forsale fund furniture fyi gallery
    games gifts glass global gmbh gold golf graphics gratis green gripe group guide guru haus healthcare hockey holdings holiday hospital house immo
    immobilien industries institute insure international investments irish jetzt jewelry kaufen kim kitchen land lawyer lease legal lgbt life lighting
    limited limo llc loans ltd maison management market marketing mba media memorial money mortgage movie network news ninja partners parts photography
    photos pictures pink pizza place plumbing plus productions promo properties recipes red rehab reise reisen rentals repair report republican restaurant
    reviews rip rocks sale salon sarl school schule services shoes shopping show singles soccer social solar solutions style supplies supply support surgery
    systems tax taxi team technology tennis theater tienda tips tires today tours town toys trading training travel university vacations ventures vet viajes
    video villas vin vision voyage watch wine works world zone`,
  'https://rdap.centralnic.com/*/': 'xyz art audio auto autos baby beauty best boats bond box build cam car cars christmas college cyou dealer fans flowers fm fo game gd gent guitars hair help homes hosting icu inc lat lol london luxury makeup mom monster motorcycles ooo pics protection qpon quest rent ruhr saarland sbs security skin storage theatre tickets vg wme yachts',
  'https://rdap.radix.host/rdap/': 'tech store online site fun space website host press pw uno',
  'https://rdap.nominet.uk/uk/': 'uk',
  'https://rdap.registry.co/co/': 'co',
  'https://rdap.nic.fr/': 'fr',
  'https://rdap.registry.cloud/rdap/': 'cloud',
  'https://rdap.ca.fury.ca/rdap/': 'ca',
  'https://rdap.nic.tv/': 'tv',
  'https://rdap.nic.biz/': 'biz',
  'https://rdap.nic.club/': 'club',
  'https://rdap.nic.design/': 'design',
  'https://rdap.blog.fury.ca/rdap/': 'blog',
  'https://rdap.registry.click/rdap/': 'click',
  'https://rdap.uniregistry.net/rdap/': 'link',
  'https://rdap.registry.bar/rdap/': 'bar',
  'https://rdap.nixiregistry.in/rdap/': 'in',
  'https://rdap.tonicregistry.to/rdap/': 'to',
  'https://rdap.nic.ly/': 'ly',
  'https://rdap.nic.cz/': 'cz',
  'https://rdap.dns.pl/': 'pl',
}
const BASE = new Map(Object.entries(REGISTRIES).flatMap(([base, list]) => list.split(/\s+/).map((end) => [end, base.replaceAll('*', end)] as const)))
/** The web app may contact these, besides its own server and the services in connectors.ts. */
export const REGISTRY_HOSTS = [...new Set(Object.keys(REGISTRIES).map((base) => new URL(base).origin))]

/** People can only buy a name below these. */
const SHARED_ENDINGS = /(?:^|\.)((?:co|org|me|ltd|plc|net|sch|ac|gov|nhs)\.uk|(?:co|net|org|gen|firm|ind|ac|edu|res)\.in|(?:com|net|org|edu|gov|waw|info|biz)\.pl|(?:com|net|nom|org|edu|gov)\.co|(?:com|net|org|off)\.ai|com\.(?:io|tv|cc|ly|fr|to|sh|ac|ai))$/

/** Addresses that a host gives to its customers. Nobody buys them, so they do not end, and the date of vercel.app is no one's business but Vercel's. */
const LENT = /\.(vercel\.(app|dev)|netlify\.app|pages\.dev|workers\.dev|r2\.dev|supabase\.(co|in)|fly\.dev|onrender\.com|railway\.app|(github|gitlab|bitbucket)\.io|ngrok[\w.-]*|herokuapp\.com|web\.app|firebaseapp\.com|run\.app|appspot\.com|azurewebsites\.net|azurestaticapps\.net|cloudapp\.azure\.com|windows\.net|amazonaws\.com|amplifyapp\.com|amplify\.app|awsapprunner\.com|cloudfront\.net|ondigitalocean\.app|deno\.dev|surge\.sh|replit\.(app|dev)|repl\.co|lovable\.app|bolt\.host|streamlit\.app|hf\.space|modal\.run|convex\.(cloud|site)|expo\.(app|dev)|laravel\.cloud|on-forge\.com|myshopify\.com|webflow\.io|framer\.(app|website)|wixsite\.com|wordpress\.com|blogspot\.com|glitch\.me|neocities\.org|trycloudflare\.com)$/
/** Endings such as .uk.com are sold by another company than .com is, and that one does not answer a browser. */
const RESOLD = /(?:^|\.)((?:uk|us|eu|de|gb|br|cn|jpn|kr|no|qc|ru|sa|se|za|ar|hu|gr|co|africa|mex)\.com|(?:uk|gb|se|jp|hu|in)\.net|(?:us|ae|eu)\.org)$/
const clean = (host: string) => host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:?#].*$/, '').replace(/\.$/, '')
/** Whether a hosting service lends this address, as with shop.vercel.app. */
export const isLent = (host: string): boolean => LENT.test(clean(host))

/** The part of a host name that somebody bought: shop.example.co.uk is a part of example.co.uk. */
export function boughtName(host: string): string {
  let name = clean(host)
  // Names with other letters are registered in a spelling with plain ones.
  if (/[^\x00-\x7f]/.test(name)) try { name = new URL(`https://${name}`).hostname } catch {}
  if (LENT.test(name)) return name
  const shared = (SHARED_ENDINGS.exec(name) ?? RESOLD.exec(name))?.[1]
  return name.split('.').slice(-(shared ? 3 : 2)).join('.')
}
const ending = (name: string) => name.slice(name.lastIndexOf('.') + 1)
export const canLookUp = (host: string): boolean => {
  const name = boughtName(host)
  return !LENT.test(name) && !RESOLD.test(name) && BASE.has(ending(name))
}

export interface Registered {
  name: string
  expiresOn: string
  registrar?: string
  dnsProvider?: string
  /** Something that needs attention today. */
  warning?: string
}

/** Whose name servers these are. */
const DNS: [RegExp, string][] = [
  [/\.cloudflare\.com$/, 'Cloudflare'], [/\.awsdns-/, 'AWS Route 53'], [/\.domaincontrol\.com$/, 'GoDaddy'], [/\.vercel-dns\.com$/, 'Vercel'], [/\.nsone\.net$/, 'NS1'], [/\.registrar-servers\.com$/, 'Namecheap'],
  [/\.(googledomains|google)\.com$/, 'Google Cloud'], [/\.digitalocean\.com$/, 'DigitalOcean'], [/\.porkbun\.com$/, 'Porkbun'], [/\.gandi\.net$/, 'Gandi'], [/\.dnsimple(-edge)?\.(com|net|org|io)$/, 'DNSimple'],
  [/\.azure-dns\./, 'Azure'], [/\.wixdns\.net$/, 'Wix'], [/\.squarespacedns\.com$/, 'Squarespace'], [/\.ovh\.(net|ca)$/, 'OVHcloud'], [/\.ui-dns\.(com|net|org|biz|de)$/, 'IONOS'], [/\.hetzner\.(com|de)$/, 'Hetzner'],
  [/\.(dns-parking|hostinger)\.com$/, 'Hostinger'], [/\.linode\.com$/, 'Linode'], [/\.name\.com$/, 'Name.com'], [/\.hover\.com$/, 'Hover'], [/\.bunny\.net$/, 'Bunny'], [/\.dreamhost\.com$/, 'DreamHost'],
]

interface Rdap {
  ldhName?: unknown
  events?: { eventAction?: unknown; eventDate?: unknown }[]
  status?: unknown[]
  nameservers?: { ldhName?: unknown }[]
  entities?: { roles?: unknown[]; vcardArray?: [unknown, unknown[][]] }[]
}
const list = <T>(x: T[] | undefined): T[] => (Array.isArray(x) ? x.filter((v) => v !== null && typeof v === 'object') : [])

export async function lookUp(host: string, o: { fetch?: typeof fetch; now?: number } = {}): Promise<Registered> {
  const name = boughtName(host)
  if (LENT.test(name)) throw new Error(`${name} is an address from a hosting service. Nobody bought it, so it does not end.`)
  const resold = RESOLD.exec(name)?.[1]
  const base = resold ? undefined : BASE.get(ending(name))
  if (!base) throw new Error(`The registry of .${resold ?? ending(name)} does not tell programs when a domain ends. Look at where you bought ${name}.`)
  let res: Response
  try {
    res = await (o.fetch ?? fetch)(`${base}domain/${encodeURIComponent(name)}`, { headers: { Accept: 'application/rdap+json' }, referrerPolicy: 'no-referrer', credentials: 'omit', signal: AbortSignal.timeout(15000) } as RequestInit)
  } catch {
    throw new Error(`The registry of .${ending(name)} did not answer. Try again later.`)
  }
  if (res.status === 404) throw new Error(`The registry does not know ${name}. Check how it is written, and whether you still own it.`)
  if (res.status === 429) throw new Error(`The registry of .${ending(name)} wants fewer questions. Try again in a few minutes.`)
  const r = (res.ok ? await res.json().catch(() => null) : null) as Rdap | null
  const end = r && list(r.events).find((e) => e.eventAction === 'expiration')?.eventDate
  const expiresOn = typeof end === 'string' && /^\d{4}-\d\d-\d\d/.exec(end)?.[0]
  if (!r || !expiresOn) throw new Error(`The registry of .${ending(name)} did not say when ${name} ends.`)

  const status = (Array.isArray(r.status) ? r.status : []).map(String)
  const card = list(r.entities).find((e) => Array.isArray(e.roles) && e.roles.includes('registrar'))?.vcardArray?.[1]
  const registrar = Array.isArray(card) ? card.find((v) => Array.isArray(v) && v[0] === 'fn')?.[3] : undefined
  const servers = list(r.nameservers).map((s) => String(s.ldhName ?? '').toLowerCase().replace(/\.$/, ''))
  return {
    name, expiresOn,
    registrar: typeof registrar === 'string' ? registrar.replace(/[\s\0-\x1f]+/g, ' ').trim().slice(0, 80) || undefined : undefined,
    dnsProvider: DNS.find(([re]) => servers.some((s) => re.test(s)))?.[1],
    warning: status.some((s) => /redemption|pending delete/i.test(s)) ? `${name} ran out and is about to be deleted. Renew it where you bought it today.`
      : status.some((s) => /^(client|server) hold$/i.test(s)) ? `${name} is switched off at the registry. Ask the company where you bought it why.` : undefined,
  }
}

/** What is known from the registry goes over the date, and only fills in the rest where nothing was written. */
export const withRegistry = <T extends Domain>(d: T, r: Registered): T =>
  ({ ...d, expiresOn: r.expiresOn, registrar: d.registrar?.trim() ? d.registrar : r.registrar, dnsProvider: d.dnsProvider?.trim() ? d.dnsProvider : r.dnsProvider })

export interface LookedUp {
  changed: string[]
  same: string[]
  warnings: string[]
  failed: { name: string; why: string }[]
}
/** Looks up all of these and saves what is new, in one go. */
export async function lookUpAll(vault: Vault, domains: readonly Rec<Domain>[], o: { fetch?: typeof fetch } = {}): Promise<LookedUp> {
  const out: LookedUp = { changed: [], same: [], warnings: [], failed: [] }
  const answers = new Map<string, Promise<Registered>>()
  const left = [...domains]
  const found: [Rec<Domain>, Registered][] = []
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let d = left.shift(); d; d = left.shift()) {
      const name = boughtName(d.name)
      // Several addresses of one domain need one question.
      const answer = answers.get(name) ?? lookUp(name, o)
      answers.set(name, answer)
      try {
        const r = await answer
        found.push([d, r])
        if (r.warning && !out.warnings.includes(r.warning)) out.warnings.push(r.warning)
      } catch (e) {
        out.failed.push({ name: d.name, why: e instanceof Error ? e.message : String(e) })
      }
    }
  }))
  // Somebody may have changed or deleted one while the registries were answering.
  const changes = found.flatMap(([old, r]) => {
    const d = vault.get<Domain>(old.id)
    if (!d) return []
    const put = withRegistry(d, r)
    const same = (['expiresOn', 'registrar', 'dnsProvider'] as const).every((k) => (put[k] ?? '') === (d[k] ?? ''))
    out[same ? 'same' : 'changed'].push(d.name)
    return same ? [] : [{ id: d.id, put }]
  })
  if (changes.length) await vault.commit(changes)
  return out
}

export const lookedUp = (r: LookedUp): string =>
  [r.changed.length && `${r.changed.length} updated`, r.same.length && `${r.same.length} already right`, r.failed.length && `${r.failed.length} could not be looked up`].filter(Boolean).join(', ') || 'No domains to look up'

/** All domains that a registry can say something about. */
export const askable = (d: Pick<Data, 'domains'>): Rec<Domain>[] => d.domains.filter((x) => canLookUp(x.name))
