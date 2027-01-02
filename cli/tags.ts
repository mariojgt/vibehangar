import type { Tag } from '../shared/model.ts'

/**
 * Tools that count visitors are often not a package and not a variable, but a piece of script that was pasted into a page.
 * This finds them. The ids that come with it, such as G-1A2B3C4D5E, are no secret: every visitor gets them with the page.
 */

/** A provider, and what its script looks like. The first group is the id, when it is written there. */
const MARKS: [provider: string, mark: RegExp][] = [
  // An id as people write it into a page, a setting or a file with settings.
  ['google-analytics', /(?<![\w-])(G-[A-Z0-9]{8,12})(?![\w-])/],
  ['google-analytics', /\/\/www\.googletagmanager\.com\/gtag\/js(?!\?id=(?:AW|GTM|DC)-)|\/\/www\.google-analytics\.com\/(?:analytics|ga)\.js/],
  ['google-tag-manager', /(?<![\w-])(GTM-[A-Z0-9]{5,9})(?![\w-])/],
  ['google-tag-manager', /\/\/www\.googletagmanager\.com\/(?:gtm\.js|ns\.html)/],
  ['google-ads', /(?<![\w-])(AW-\d{8,12})(?![\w-])/],
  ['google-adsense', /(?<![\w-])(?:ca-)?(pub-\d{16})(?!\d)/],
  ['google-adsense', /\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle/],
  ['google-search-console', /["']google-site-verification["']|\bverification\s*:\s*\{[^{}]{0,200}\bgoogle\s*:/],
  ['bing-webmaster', /["']msvalidate\.01["']/],
  ['microsoft-clarity', /\/\/www\.clarity\.ms\/tag\/([a-z0-9]{8,12})(?![\w-])/],
  ['microsoft-clarity', /["']clarity["']\s*,\s*["']script["']\s*,\s*["']([a-z0-9]{8,12})["']/],
  ['microsoft-clarity', /\b[Cc]larity\.init\(\s*["'`]([a-z0-9]{8,12})["'`]/],
  ['microsoft-clarity', /\b[Cc]larity\w{0,20}["']?\s*[:=]\s*["'`]([a-z0-9]{8,12})["'`]/],
  ['microsoft-clarity', /\/\/www\.clarity\.ms\/tag\//],
  ['meta', /\bfbq\(\s*["']init["']\s*,\s*["']?(\d{10,18})\b/],
  ['meta', /\/\/connect\.facebook\.net\/[\w/]{1,20}\/fbevents\.js/],
  ['hotjar', /\bhjid\s*:\s*(\d{5,9})\b/],
  ['hotjar', /\/\/static\.hotjar\.com\/c\//],
  ['plausible', /\bdata-domain=["']([a-z0-9.-]{3,80})["'][^>]{0,200}\/\/plausible\.io\/js\//],
  ['plausible', /\/\/plausible\.io\/js\//],
  ['umami', /\/\/cloud\.umami\.is\/script\.js|\bdata-website-id=["'{]/],
  ['fathom', /\/\/cdn\.usefathom\.com\/script\.js/],
  ['simple-analytics', /\/\/scripts\.simpleanalyticscdn\.com\//],
  ['posthog', /\bposthog\.init\(|\.i\.posthog\.com\/static\//],
  ['mixpanel', /\/\/cdn\.mxpnl\.com\//],
  ['amplitude', /\/\/cdn\.(?:eu\.)?amplitude\.com\//],
  ['segment', /\/\/cdn\.segment\.com\/analytics\.js/],
  ['matomo', /\b_paq\.push\(|\/matomo\.js\b/],
  ['ahrefs', /\/\/analytics\.ahrefs\.com\//],
  ['cloudflare', /\/\/static\.cloudflareinsights\.com\//],
  ['vercel', /\/_vercel\/(?:insights|speed-insights)\/script\.js/],
  ['goatcounter', /\/\/gc\.zgo\.at\/count\.js/],
  ['yandex-metrica', /\/\/mc\.yandex\.ru\/metrika/],
  ['mouseflow', /\/\/cdn\.mouseflow\.com\//],
  ['lucky-orange', /\/\/tools\.luckyorange\.com\//],
  ['crazy-egg', /\/\/script\.crazyegg\.com\//],
  ['linkedin', /\b_linkedin_partner_id\s*=\s*["'](\d{4,10})["']/],
  ['linkedin', /\/\/snap\.licdn\.com\/li\.lms-analytics/],
  ['tiktok', /\/\/analytics\.tiktok\.com\/i18n\/pixel/],
  ['pinterest', /\/\/s\.pinimg\.com\/ct\/core\.js/],
  ['x', /\/\/static\.ads-twitter\.com\/uwt\.js/],
  ['reddit', /\/\/www\.redditstatic\.com\/ads\/pixel\.js/],
  ['snapchat', /\/\/sc-static\.net\/scevent/],
  ['hubspot', /\/\/js(?:-\w{2,4})?\.hs-scripts\.com\/(\d{5,10})\.js/],
  ['intercom', /\/\/widget\.intercom\.io\/widget\//],
  ['crisp', /\/\/client\.crisp\.chat\/l\.js/],
  ['tawk', /\/\/embed\.tawk\.to\//],
]
/** One question that says no to most files, so that the long list is only used for the few others. */
const ANY = /G-[A-Z0-9]{8}|GTM-|AW-\d|pub-\d{16}|googletagmanager|google-analytics\.com|googlesyndication|google-site-verification|verification\s*:|msvalidate|clarity|fbq\(|fbevents|hjid|hotjar|plausible\.io|umami|data-website-id|usefathom|simpleanalytics|posthog|mxpnl|cdn\.(?:eu\.)?amplitude|cdn\.segment|_paq|matomo|ahrefs|cloudflareinsights|_vercel|zgo\.at|metrika|mouseflow|luckyorange|crazyegg|_linkedin_partner|licdn|analytics\.tiktok|pinimg|ads-twitter|redditstatic|sc-static|hs-scripts|widget\.intercom|crisp\.chat|tawk\.to/
/** What guides and templates put where the id belongs. */
const EXAMPLE = /X{3}|0{6}|^(G|GTM)-(ABC|123|TEST|YOUR|EXAMPLE|MEASURE|CONTAINER)|1234567/
const BESIDE: Record<string, RegExp> = { 'google-analytics': /gtag|analytics|measurement|\bga_?id\b/i, 'microsoft-clarity': /clarity\.ms|clarity["']\s*,\s*["']script/ }
/** Texts about a tool are no use of it. */
const WORDS = [/(^|\/)(docs?|content|posts?|blog|examples?)\//i, /\.(md|mdx|txt|sql|ipynb|http)$/i]
/** Much of it says nothing new, and one page with a long list of them must not fill the app. */
const MOST = 30

/** Goes through the texts of a project and remembers which of these tools its pages use. */
export function tagFinder(): { see(file: string, text: string): void; env(pairs: { key: string; value: string }[]): void; found(): Tag[] } {
  const byTool = new Map<string, Map<string, string>>()
  const add = (provider: string, id: string, from: string) => {
    const ids = byTool.get(provider) ?? new Map<string, string>()
    if (!ids.has(id)) ids.set(id, from)
    byTool.set(provider, ids)
  }
  return {
    see(file, text) {
      // Google and Microsoft also take a file as proof of whose site it is.
      if (/(^|\/)google[0-9a-f]{12,16}\.html$/.test(file) && /^google-site-verification:/.test(text)) return add('google-search-console', '', file)
      if (/(^|\/)BingSiteAuth\.xml$/.test(file)) return add('bing-webmaster', '', file)
      if (WORDS.some((x) => x.test(file)) || !ANY.test(text)) return
      // A script that is switched off is not used.
      const live = text.split('<!--').map((x, i) => (i ? x.slice(x.indexOf('-->') + 3) : x)).join(' ').replace(/^[ \t]*\{?\/\*[\s\S]*?\*\//gm, '').replace(/^[ \t]*(\/\/(?![\w-]+\.)|\*).*$/gm, '')
      for (const [provider, mark] of MARKS)
        for (const m of live.matchAll(new RegExp(mark, 'g'))) {
          const id = m[1] ?? ''
          // A plain word can look like one of these ids. Without a digit, something about the tool has to be next to it.
          if (id && (EXAMPLE.test(id) || (!/\d/.test(id) && provider in BESIDE && !(id.replace(/^G-/, '').length >= 10 && BESIDE[provider]!.test(live))))) continue
          add(provider, id, file)
        }
    },
    env(pairs) {
      for (const { key, value } of pairs) {
        const v = value.trim()
        if (EXAMPLE.test(v)) continue
        const provider = /^G-[A-Z0-9]{8,12}$/.test(v) ? 'google-analytics' : /^GTM-[A-Z0-9]{5,9}$/.test(v) ? 'google-tag-manager' : /^AW-\d{8,12}$/.test(v) ? 'google-ads'
          // Clarity's ids are a few letters without any mark of their own, so here the name has to tell.
          : /CLARITY/i.test(key) && !/TOKEN|SECRET|KEY/i.test(key) && /^[a-z0-9]{8,12}$/.test(v) ? 'microsoft-clarity' : undefined
        if (provider) add(provider, v, key)
      }
    },
    found() {
      return [...byTool].flatMap(([provider, ids]) => {
        // That the script is there says nothing more when the id was found as well.
        const named = [...ids].filter(([id]) => id)
        return (named.length ? named : [...ids]).map(([id, from]): Tag => ({ provider, ...(id && { id }), from }))
      }).sort((a, b) => a.provider.localeCompare(b.provider)).slice(0, MOST)
    },
  }
}
