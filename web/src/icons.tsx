import {
  siAlgolia, siAndroid, siAnthropic, siApple, siAuth0, siBackblaze, siBetterstack, siBrevo, siBunnydotnet, siClerk, siCloudflare, siCloudinary, siConvex, siCoolify, siDatadog,
  siDigitalocean, siDiscord, siElevenlabs, siExpo, siFigma, siFirebase, siFlydotio, siGithub, siGitlab, siGodaddy, siGoogleanalytics, siGooglecloud, siGooglegemini,
  siGooglemaps, siGoogleplay, siHetzner, siHuggingface, siLaravel, siLemonsqueezy, siLinear, siMailchimp, siMailgun, siMapbox, siMeilisearch, siMeta, siMistralai,
  siMongodb, siMysql, siNamecheap, siNeon, siNetlify, siNgrok, siNotion, siOpenrouter, siOvh, siPaddle, siPaypal, siPerplexity, siPlanetscale, siPorkbun, siPortainer,
  siPostgresql, siPosthog, siPusher, siRailway, siRedis, siRender, siReplicate, siResend, siSentry, siSpotify, siSquarespace, siStripe, siSupabase, siTailscale, siTelegram,
  siClaude, siCline, siCursor, siGithubcopilot, siJetbrains, siLmstudio, siModelcontextprotocol, siOpencode, siWindsurf, siZedindustries,
  siTurso, siUmami, siUpstash, siVercel, siVimeo, siYoutube,
  siAdonisjs, siAdyen, siAgora, siAirtable, siAkamai, siAlpinedotjs, siAngular, siAppwrite, siAstro, siBabylondotjs, siBetterauth, siBevy, siBitbucket, siBluesky,
  siBootstrap, siBraintree, siBun, siCaldotcom, siCalendly, siCapacitor, siChakraui, siCircleci, siClickhouse, siCockroachlabs, siCodecov, siCodeigniter, siCoinbase,
  siContentful, siCplusplus, siDeepgram, siDeepseek, siDeno, siDirectus, siDjango, siDocker, siDocusaurus, siDrizzle, siDropbox, siElasticsearch, siElectron, siEleventy,
  siElixir, siExpress, siFastapi, siFastify, siFilament, siFlask, siFlutter, siGandi, siGatsby, siGhost, siGiphy, siGo, siGodotengine, siGrafana, siGraphql,
  siGumroad, siHasura, siHoneybadger, siHono, siHostinger, siHotjar, siHtmx, siHubspot, siHugo, siInertia, siIntercom, siIonic, siIonos, siItchdotio, siJekyll, siKeycloak,
  siKit, siKlarna, siKoa, siKotlin, siLangchain, siLit, siLivekit, siLivewire, siLoops, siMariadb, siMedusa, siMinio, siMixpanel, siMui, siN8n, siNestjs, siNewrelic,
  siNextdotjs, siNpm, siNuxt, siNx, siOkta, siOllama, siOpenjdk, siPagerduty, siPayloadcms, siPexels, siPhoenixframework, siPhp, siPlausibleanalytics, siPocketbase,
  siPreact, siPrisma, siPython, siQdrant, siQwik, siRabbitmq, siRazorpay, siReact, siReactrouter, siReddit, siRemix, siRevenuecat, siRollbar, siRuby, siRubyonrails,
  siRust, siSanity, siScaleway, siShadcnui, siShopify, siSnyk, siSolid, siSpringboot, siSquare, siSteam, siStoryblok, siStrapi, siStreamlit, siSvelte, siSwift, siSymfony,
  siTailwindcss, siTanstack, siTauri, siTemporal, siThreedotjs, siTiktok, siTrpc, siTurborepo, siTwitch, siTypeform, siTypescript, siUnity, siUnsplash, siVault, siVite,
  siVitepress, siVuedotjs, siVultr, siWasabi, siWhatsapp, siWordpress, siX, siZapier, siZendesk,
  siAlchemy, siAsana, siAtlassian, siBuymeacoffee, siChartmogul, siChromewebstore, siClickup, siDatabricks, siGmail, siGoogle, siGoogleadmob, siKinsta, siKoyeb,
  siMailtrap, siMake, siMinimax, siModal, siMoonshotai, siNeo4j, siNovu, siOhdear, siOpensearch, siPatreon, siPinterest, siQwen, siReplit, siSimpleanalytics,
  siSnowflake, siSparkpost, siSurrealdb, siThemoviedatabase, siThirdweb, siTodoist, siTrello, siVonage, siWalletconnect, siWebflow, siWeightsandbiases, siWise,
  siZdotai, siZoom,
  siFathom,
  siAntdesign, siCakephp, siCelery, siCraftcms, siCrewai, siDart, siDotnet, siDrupal, siEmberdotjs, siGamemaker, siGnubash, siGooglechrome, siGradio, siHeroui,
  siHtml5, siJavascript, siKeystone, siKtor, siLanggraph, siLeptos, siMantine, siNativescript, siObsidian, siPlaycanvas, siPydantic, siPytorch, siQuarkus,
  siQuasar, siRaycast, siRedwoodjs, siRocket, siScala, siSolana, siSolidity, siStatamic, siTensorflow, siTerraform, siUnrealengine, siVuetify, siWagtail,
  siWails, siYew, siYii, siZig,
  si1password, siBigcommerce, siBitrise, siBitwarden, siBraintrust, siBrave, siBuildkite, siCaprover, siChromatic, siCodeberg, siCodemagic, siCodesandbox,
  siContabo, siCrowdin, siCypress, siDeepl, siDevdotto, siDodopayments, siEbay, siEpicgames, siEtsy, siFdroid, siFirefoxbrowser, siFramer, siGitbook,
  siGitea, siGlide, siGoogledrive, siGooglesearchconsole, siGooglesheets, siHashnode, siHere, siInfluxdb, siInstatus, siLine, siMatomo, siMatrix, siMedium,
  siMilvus, siMintlify, siNextcloud, siPlatformdotsh, siPostman, siProducthunt, siReadme, siRetool, siRoblox, siSemrush, siSonar, siSoundcloud, siStackblitz,
  siStatuspage, siStrava, siSubstack, siSumup, siSuno, siTimescale, siUpcloud, siV0, siWarp, siWeblate, siWix, siWoocommerce, siZoho,
  siGoogletagmanager, siGoogleads, siGoogleadsense, siSnapchat,
  siBitly, siChatwoot, siCloudways, siCoda, siFormspree, siHelpscout, siKofi, siMaptiler, siNhost, siPrismic, siRoboflow, siSinglestore, siSocket, siSpaceship, siTomtom, siWistia, siWpengine,
} from 'simple-icons'
import { Cpu, Gamepad2, Globe, Monitor, Puzzle, SquareTerminal, type LucideIcon } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { TYPE_NAME, typesOf } from '../../shared/apptypes.ts'
import { pictureOf } from '../../shared/icon.ts'
import type { App, AppType } from '../../shared/model.ts'
import { PROVIDER } from '../../shared/providers.ts'
import { useVaultOrNull } from './store.ts'
import { cx } from './ui.tsx'

const ICONS: Record<string, { path: string; hex: string }> = {
  maptiler: siMaptiler, 'wp-engine': siWpengine, cloudways: siCloudways, spaceship: siSpaceship, singlestore: siSinglestore, nhost: siNhost, socket: siSocket, roboflow: siRoboflow, bitly: siBitly, chatwoot: siChatwoot, 'help-scout': siHelpscout, wistia: siWistia, prismic: siPrismic, formspree: siFormspree, coda: siCoda, tomtom: siTomtom, 'ko-fi': siKofi,
  algolia: siAlgolia, anthropic: siAnthropic, 'apple-developer': siApple, auth0: siAuth0, backblaze: siBackblaze, betterstack: siBetterstack, brevo: siBrevo,
  bunny: siBunnydotnet, clerk: siClerk, cloudflare: siCloudflare, 'cloudflare-r2': siCloudflare, 'cloudflare-turnstile': siCloudflare, cloudinary: siCloudinary,
  convex: siConvex, coolify: siCoolify, datadog: siDatadog, digitalocean: siDigitalocean, discord: siDiscord, elevenlabs: siElevenlabs, expo: siExpo, figma: siFigma,
  firebase: siFirebase, fly: siFlydotio, github: siGithub, 'github-pages': siGithub, gitlab: siGitlab, godaddy: siGodaddy, 'google-analytics': siGoogleanalytics,
  'google-cloud': siGooglecloud, gemini: siGooglegemini, 'google-maps': siGooglemaps, 'google-play': siGoogleplay, hetzner: siHetzner, huggingface: siHuggingface,
  'laravel-cloud': siLaravel, lemonsqueezy: siLemonsqueezy, linear: siLinear, mailchimp: siMailchimp, mailgun: siMailgun, mapbox: siMapbox, meilisearch: siMeilisearch,
  meta: siMeta, mistral: siMistralai, mongodb: siMongodb, mysql: siMysql, namecheap: siNamecheap, neon: siNeon, netlify: siNetlify, ngrok: siNgrok, notion: siNotion,
  openrouter: siOpenrouter, ovh: siOvh, paddle: siPaddle, paypal: siPaypal, perplexity: siPerplexity, planetscale: siPlanetscale, porkbun: siPorkbun,
  portainer: siPortainer, postgresql: siPostgresql, posthog: siPosthog, pusher: siPusher, railway: siRailway, redis: siRedis, render: siRender, replicate: siReplicate,
  resend: siResend, sentry: siSentry, spotify: siSpotify, squarespace: siSquarespace, stripe: siStripe, supabase: siSupabase, tailscale: siTailscale,
  telegram: siTelegram, turso: siTurso, umami: siUmami, upstash: siUpstash, vercel: siVercel, vimeo: siVimeo, youtube: siYoutube,
  revenuecat: siRevenuecat, shopify: siShopify, gumroad: siGumroad, adyen: siAdyen, klarna: siKlarna, braintree: siBraintree, razorpay: siRazorpay, square: siSquare,
  coinbase: siCoinbase, loops: siLoops, kit: siKit, deepseek: siDeepseek, ollama: siOllama, deepgram: siDeepgram, langsmith: siLangchain, scaleway: siScaleway,
  vultr: siVultr, linode: siAkamai, hostinger: siHostinger, steam: siSteam, itchio: siItchdotio, grafana: siGrafana, 'new-relic': siNewrelic, rollbar: siRollbar,
  honeybadger: siHoneybadger, pagerduty: siPagerduty, plausible: siPlausibleanalytics, mixpanel: siMixpanel, hotjar: siHotjar, okta: siOkta, keycloak: siKeycloak,
  vault: siVault, appwrite: siAppwrite, pocketbase: siPocketbase, cockroachdb: siCockroachlabs, prisma: siPrisma, hasura: siHasura, clickhouse: siClickhouse,
  elastic: siElasticsearch, qdrant: siQdrant, mariadb: siMariadb, sanity: siSanity, contentful: siContentful, storyblok: siStoryblok, strapi: siStrapi,
  directus: siDirectus, wordpress: siWordpress, temporal: siTemporal, rabbitmq: siRabbitmq, whatsapp: siWhatsapp, intercom: siIntercom, zendesk: siZendesk,
  hubspot: siHubspot, x: siX, tiktok: siTiktok, reddit: siReddit, bluesky: siBluesky, twitch: siTwitch, livekit: siLivekit, agora: siAgora, unsplash: siUnsplash,
  pexels: siPexels, giphy: siGiphy, wasabi: siWasabi, minio: siMinio, dropbox: siDropbox, bitbucket: siBitbucket, npm: siNpm, 'docker-hub': siDocker, codecov: siCodecov,
  snyk: siSnyk, circleci: siCircleci, ionos: siIonos, gandi: siGandi, airtable: siAirtable, zapier: siZapier, n8n: siN8n, calendly: siCalendly, 'cal-com': siCaldotcom,
  typeform: siTypeform,
  sparkpost: siSparkpost, mailtrap: siMailtrap, gmail: siGmail, chartmogul: siChartmogul, moonshot: siMoonshotai, zai: siZdotai, qwen: siQwen,
  minimax: siMinimax, wandb: siWeightsandbiases, modal: siModal, 'oh-dear': siOhdear, 'simple-analytics': siSimpleanalytics, tmdb: siThemoviedatabase,
  opensearch: siOpensearch, surrealdb: siSurrealdb, neo4j: siNeo4j, zoom: siZoom, novu: siNovu, pinterest: siPinterest, alchemy: siAlchemy,
  reown: siWalletconnect, thirdweb: siThirdweb, replit: siReplit, 'deno-deploy': siDeno, koyeb: siKoyeb, 'make-com': siMake, trello: siTrello, asana: siAsana,
  atlassian: siAtlassian, clickup: siClickup, todoist: siTodoist, wise: siWise, buymeacoffee: siBuymeacoffee, patreon: siPatreon, ghost: siGhost,
  webflow: siWebflow, databricks: siDatabricks, snowflake: siSnowflake, kinsta: siKinsta, 'chrome-web-store': siChromewebstore, admob: siGoogleadmob,
  vonage: siVonage, 'laravel-forge': siLaravel, 'laravel-nightwatch': siLaravel, 'laravel-reverb': siLaravel, recaptcha: siGoogle, fathom: siFathom,
  v0: siV0, cursor: siCursor, windsurf: siWindsurf, 'github-copilot': siGithubcopilot, warp: siWarp, stackblitz: siStackblitz, codesandbox: siCodesandbox,
  raycast: siRaycast, jetbrains: siJetbrains, zed: siZedindustries, framer: siFramer, wix: siWix, glide: siGlide, retool: siRetool, suno: siSuno,
  braintrust: siBraintrust, 'brave-search': siBrave, zilliz: siMilvus, timescale: siTimescale, influxdb: siInfluxdb, 'dodo-payments': siDodopayments,
  sumup: siSumup, woocommerce: siWoocommerce, bigcommerce: siBigcommerce, etsy: siEtsy, ebay: siEbay, zoho: siZoho, line: siLine, matrix: siMatrix,
  instatus: siInstatus, statuspage: siStatuspage, matomo: siMatomo, 'google-search-console': siGooglesearchconsole, 'google-tag-manager': siGoogletagmanager, 'google-ads': siGoogleads, 'google-adsense': siGoogleadsense, snapchat: siSnapchat, semrush: siSemrush, postman: siPostman,
  mintlify: siMintlify, gitbook: siGitbook, readme: siReadme, chromatic: siChromatic, cypress: siCypress, sonar: siSonar, buildkite: siBuildkite,
  codemagic: siCodemagic, bitrise: siBitrise, gitea: siGitea, codeberg: siCodeberg, deepl: siDeepl, crowdin: siCrowdin, weblate: siWeblate, here: siHere,
  'google-drive': siGoogledrive, 'google-sheets': siGooglesheets, medium: siMedium, substack: siSubstack, hashnode: siHashnode, 'dev-to': siDevdotto,
  'product-hunt': siProducthunt, soundcloud: siSoundcloud, strava: siStrava, bitwarden: siBitwarden, '1password': si1password, 'unity-cloud': siUnity,
  'epic-games': siEpicgames, roblox: siRoblox, 'firefox-add-ons': siFirefoxbrowser, 'f-droid': siFdroid, contabo: siContabo, upcloud: siUpcloud,
  'platform-sh': siPlatformdotsh, nextcloud: siNextcloud, caprover: siCaprover,
}

/** By the names in shared/frameworks.ts. */
const FRAMEWORK: Record<string, { path: string; hex: string }> = {
  'Next.js': siNextdotjs, Nuxt: siNuxt, SvelteKit: siSvelte, Astro: siAstro, Remix: siRemix, 'React Router': siReactrouter, 'TanStack Start': siTanstack,
  Gatsby: siGatsby, Qwik: siQwik, Angular: siAngular, Docusaurus: siDocusaurus, VitePress: siVitepress, Eleventy: siEleventy, Hugo: siHugo, Jekyll: siJekyll,
  Expo: siExpo, 'React Native': siReact, Ionic: siIonic, Capacitor: siCapacitor, Flutter: siFlutter, Tauri: siTauri, Electron: siElectron, Kotlin: siKotlin,
  Swift: siSwift, React: siReact, Vue: siVuedotjs, Svelte: siSvelte, Solid: siSolid, Preact: siPreact, Lit: siLit, 'Alpine.js': siAlpinedotjs, htmx: siHtmx,
  Laravel: siLaravel, Inertia: siInertia, Filament: siFilament, Livewire: siLivewire, Symfony: siSymfony, CodeIgniter: siCodeigniter, WordPress: siWordpress,
  NestJS: siNestjs, Express: siExpress, Fastify: siFastify, Hono: siHono, Koa: siKoa, AdonisJS: siAdonisjs, Django: siDjango, FastAPI: siFastapi, Flask: siFlask,
  Streamlit: siStreamlit, Rails: siRubyonrails, Phoenix: siPhoenixframework, 'Spring Boot': siSpringboot, Payload: siPayloadcms,
  Strapi: siStrapi, Sanity: siSanity, Medusa: siMedusa, Ghost: siGhost, 'Three.js': siThreedotjs, 'Babylon.js': siBabylondotjs, Bevy: siBevy, Godot: siGodotengine,
  Unity: siUnity, Prisma: siPrisma, Drizzle: siDrizzle, tRPC: siTrpc, GraphQL: siGraphql, 'Better Auth': siBetterauth, 'AI SDK': siVercel, LangChain: siLangchain,
  MCP: siModelcontextprotocol, Tailwind: siTailwindcss, 'shadcn/ui': siShadcnui, MUI: siMui, 'Chakra UI': siChakraui, Bootstrap: siBootstrap, TypeScript: siTypescript,
  Python: siPython, PHP: siPhp, Ruby: siRuby, Go: siGo, Rust: siRust, Elixir: siElixir, Java: siOpenjdk, 'C/C++': siCplusplus, Deno: siDeno, Bun: siBun,
  Turborepo: siTurborepo, Nx: siNx, Vite: siVite, Docker: siDocker,
  SolidStart: siSolid, Ember: siEmberdotjs, RedwoodJS: siRedwoodjs, Starlight: siAstro, Leptos: siLeptos, Yew: siYew, NativeScript: siNativescript,
  Wails: siWails, 'Browser extension': siGooglechrome, 'Raycast extension': siRaycast, 'Obsidian plugin': siObsidian, 'Figma plugin': siFigma,
  'WordPress plugin': siWordpress, 'WordPress theme': siWordpress, 'Discord bot': siDiscord, 'Telegram bot': siTelegram, Rocket: siRocket, Ktor: siKtor,
  Quarkus: siQuarkus, Celery: siCelery, CakePHP: siCakephp, Yii: siYii, Statamic: siStatamic, 'Craft CMS': siCraftcms, Drupal: siDrupal, Wagtail: siWagtail,
  Keystone: siKeystone, 'React Three Fiber': siThreedotjs, PlayCanvas: siPlaycanvas, Unreal: siUnrealengine, GameMaker: siGamemaker, LangGraph: siLanggraph,
  CrewAI: siCrewai, 'Pydantic AI': siPydantic, 'Claude Agent SDK': siClaude, PyTorch: siPytorch, TensorFlow: siTensorflow, Gradio: siGradio,
  'Ant Design': siAntdesign, Mantine: siMantine, HeroUI: siHeroui, Vuetify: siVuetify, Quasar: siQuasar, '.NET': siDotnet, Dart: siDart, Scala: siScala,
  Zig: siZig, Solana: siSolana, Solidity: siSolidity, Terraform: siTerraform, JavaScript: siJavascript, HTML: siHtml5, Shell: siGnubash,
}

/** Well-known colors of services whose logo is not in the icon set. */
const COLORS: Record<string, string> = {
  aws: '#ff9900', 'aws-amplify': '#c7254e', openai: '#0d0d0d', azure: '#0078d4', slack: '#4a154b', linkedin: '#0a66c2', twilio: '#f22f46', sendgrid: '#1a82e2', heroku: '#430098', postmark: '#ffde00', xai: '#111111',
  groq: '#f55036', amplitude: '#1e61f0', segment: '#52bd95', launchdarkly: '#405bff', onesignal: '#e54b4d', plaid: '#111111', weaviate: '#61bd73', cohere: '#39594d',
  lovable: '#ff5c7a', bolt: '#1488fc', base44: '#ff631f', rork: '#111111', emergent: '#0f766e', bubble: '#0c0c0d', softr: '#5d5fef', canva: '#00a3b4',
  runware: '#6d28d9', deepinfra: '#1e4fd8', novita: '#0b9d58', siliconflow: '#7c3aed', 'black-forest-labs': '#14532d', luma: '#1f2937', ideogram: '#b45309',
  recraft: '#111827', leonardo: '#7e22ce', hume: '#b0451f', speechmatics: '#1d4ed8', gladia: '#4338ca', llamaindex: '#a21caf', arize: '#c2185b',
  portkey: '#0f766e', linkup: '#1e3a8a', parallel: '#c2410c', scrapingbee: '#a16207', 'bright-data': '#1d4ed8', hyperbrowser: '#334155', daytona: '#15803d',
  zep: '#5b21b6', supermemory: '#1e40af', chroma: '#c2410c', turbopuffer: '#0369a1', motherduck: '#a16207', instantdb: '#9a3412', powersync: '#1d4ed8',
  electric: '#0e7490', nile: '#0f766e', creem: '#9a3412', autumn: '#7c2d12', lago: '#1e40af', superwall: '#0f766e', adapty: '#5b21b6', svix: '#1d4ed8',
  hookdeck: '#1e3a8a', plunk: '#111827', 'stack-auth': '#4338ca', logfire: '#be185d', signoz: '#b91c1c', 'microsoft-clarity': '#0f6cbd', ahrefs: '#1d4ed8',
  appsflyer: '#15803d', branch: '#0369a1', browserstack: '#b45309', depot: '#15803d', lokalise: '#1d4ed8', tolgee: '#b0336e', maptiler: '#1e40af',
  playfab: '#c2410c', goatcounter: '#7c2d12', 'bing-webmaster': '#0f766e', 'yandex-metrica': '#b91c1c', mouseflow: '#1d4ed8', 'lucky-orange': '#b45309', 'crazy-egg': '#0369a1', tawk: '#15803d',
}
/** The provider's own color. One without a known color gets its own from a small palette, always the same. */
export const brandHex = (id?: string): string => (!id ? '#868c90' : ICONS[id] ? `#${ICONS[id].hex}` : (COLORS[id] ?? APP_COLORS[hash(id) % APP_COLORS.length]!))

/** Feeds a color to the .brand class, which makes it readable on the current surface. */
export const brandVar = (hex: string) => ({ '--b': hex }) as CSSProperties

export const APP_COLORS = ['#0b6e4f', '#2f5fc4', '#8b3fb0', '#b3402e', '#a86400', '#1c7c8c', '#b0336e', '#55606b']
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)
export const appColor = (a: { name: string; color?: string }): string => (a.color && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : APP_COLORS[hash(a.name) % APP_COLORS.length]!)

function onColor(hex: string): string {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#111' : '#fff'
}

function Tile({ size, color, children, className }: { size: number; color: string; children: React.ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('grid shrink-0 place-items-center font-semibold outline-1 -outline-offset-1 outline-black/10 dark:outline-white/15', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), background: color, color: onColor(color.slice(1)), fontSize: size * 0.44 }}
    >
      {children}
    </span>
  )
}
export function ProviderIcon({ id, size = 28 }: { id?: string; size?: number }) {
  const icon = id ? ICONS[id] : undefined
  if (icon)
    return (
      <Tile size={size} color={`#${icon.hex}`}>
        <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="currentColor"><path d={icon.path} /></svg>
      </Tile>
    )
  // Its logo is not in the icon set, so the name stands in.
  if (id === 'aws') return <Tile size={size} color="#232f3e"><span style={{ fontSize: size * 0.34, letterSpacing: '-0.02em', color: '#ff9900' }}>aws</span></Tile>
  const name = (id && PROVIDER.get(id)?.name) || id || '?'
  return <Tile size={size} color={id ? brandHex(id) : '#55606b'}>{name[0]!.toUpperCase()}</Tile>
}
/** The app's own picture, or its first letter. `picture` is for one that is not saved yet. */
export function AppIcon({ app, size = 32, picture }: { app: { id?: string; name: string; color?: string }; size?: number; picture?: string }) {
  const d = useVaultOrNull()?.data
  const src = picture ?? (d && pictureOf(d, app.id))
  const [broken, setBroken] = useState<string>()
  if (src && src !== broken)
    return (
      <span
        aria-hidden style={{ width: size, height: size, borderRadius: Math.round(size * 0.27) }}
        className="relative block shrink-0 overflow-hidden bg-white after:absolute after:inset-0 after:rounded-[inherit] after:outline-1 after:-outline-offset-1 after:outline-black/10 dark:after:outline-white/15"
      >
        <img src={src} alt="" width={size} height={size} draggable={false} decoding="async" onError={() => setBroken(src)} className="size-full object-contain" />
      </span>
    )
  return <Tile size={size} color={appColor(app)}>{[...app.name][0]?.toUpperCase() ?? '?'}</Tile>
}

const AI: Record<string, { path: string; hex: string }> = {
  'claude-code': siClaude, 'claude-desktop': siClaude, cline: siCline, copilot: siGithubcopilot, cursor: siCursor, devin: siWindsurf, gemini: siGooglegemini, jetbrains: siJetbrains,
  'lm-studio': siLmstudio, opencode: siOpencode, other: siModelcontextprotocol, zed: siZedindustries,
}
export function AiIcon({ id, name, size = 28 }: { id: string; name: string; size?: number }) {
  const icon = AI[id]
  return (
    <Tile size={size} color={icon ? `#${icon.hex}` : '#3d4742'}>
      {icon ? <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="currentColor"><path d={icon.path} /></svg> : name[0]}
    </Tile>
  )
}

/** What an app is built with, as small logos with their names. */
const TYPE_ICON: Record<AppType, LucideIcon | { path: string }> = { web: Globe, android: siAndroid, ios: siApple, desktop: Monitor, server: Cpu, extension: Puzzle, game: Gamepad2, tool: SquareTerminal }
export function TypeIcon({ type, size = 16 }: { type: AppType; size?: number }) {
  const I = TYPE_ICON[type]
  return 'path' in I ? <svg aria-hidden viewBox="0 0 24 24" width={size - 1} height={size - 1} fill="currentColor" className="shrink-0"><path d={I.path} /></svg> : <I size={size} className="shrink-0" />
}
/** What an app is: a website, something for Android, and so on. */
export function Types({ app, short, className }: { app: App; short?: boolean; className?: string }) {
  const types = typesOf(app)
  if (!types.length) return null
  return (
    <span className={cx('flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.9rem] text-ink2', className)}>
      {types.map((t) => <span key={t} title={short ? TYPE_NAME[t] : undefined} className="inline-flex items-center gap-1.5"><TypeIcon type={t} size={15} />{short ? <span className="sr-only">{TYPE_NAME[t]}</span> : TYPE_NAME[t]}</span>)}
    </span>
  )
}

export function Stack({ names, max = 99 }: { names: string[]; max?: number }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {names.slice(0, max).map((n) => (
        <span key={n} className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-surface/70 px-2 text-[0.87rem] font-medium whitespace-nowrap text-ink2 shadow-card">
          {FRAMEWORK[n] && <svg aria-hidden viewBox="0 0 24 24" width={14} height={14} fill="currentColor"><path d={FRAMEWORK[n].path} /></svg>}{n}
        </span>
      ))}
      {names.length > max && <span className="inline-flex h-7 items-center px-1 text-[0.87rem] text-ink3">+{names.length - max}</span>}
    </span>
  )
}
