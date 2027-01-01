import type { Category } from './model.ts'

export interface Provider {
  id: string
  name: string
  category: Category
  dashboard?: string
  /** Matches .env key names that belong to this provider. */
  env?: RegExp
  /** npm / composer package names that reveal the provider. */
  pkg?: RegExp
}

const p = (id: string, name: string, category: Category, dashboard?: string, env?: RegExp, pkg?: RegExp): Provider =>
  ({ id, name, category, dashboard, env, pkg })

/** Order matters: the first provider whose pattern matches a key wins. */
export const PROVIDERS: Provider[] = [
  p('cloudflare-turnstile', 'Cloudflare Turnstile', 'auth', 'https://dash.cloudflare.com/?to=/:account/turnstile', /TURNSTILE/),
  p('cloudflare-r2', 'Cloudflare R2', 'storage', 'https://dash.cloudflare.com/?to=/:account/r2', /(^|_)R2_/),
  p('cloudflare', 'Cloudflare', 'hosting', 'https://dash.cloudflare.com', /CLOUDFLARE|(^|_)CF_/, /^wrangler$/),
  p('supabase', 'Supabase', 'database', 'https://supabase.com/dashboard', /SUPABASE/, /^@supabase\//),
  p('firebase', 'Firebase', 'database', 'https://console.firebase.google.com', /FIREBASE/, /^firebase/),
  p('stripe', 'Stripe', 'payments', 'https://dashboard.stripe.com', /STRIPE/, /^(@stripe\/|stripe$)|^laravel\/cashier$/),
  p('paddle', 'Paddle', 'payments', 'https://vendors.paddle.com', /PADDLE/, /paddle/),
  p('lemonsqueezy', 'Lemon Squeezy', 'payments', 'https://app.lemonsqueezy.com', /LEMON_?SQUEEZY/, /lemonsqueezy/),
  p('paypal', 'PayPal', 'payments', 'https://developer.paypal.com/dashboard', /PAYPAL/),
  p('resend', 'Resend', 'email', 'https://resend.com/overview', /RESEND/, /^resend/),
  p('mailgun', 'Mailgun', 'email', 'https://app.mailgun.com', /MAILGUN/, /mailgun/),
  p('sendgrid', 'SendGrid', 'email', 'https://app.sendgrid.com', /SENDGRID/, /sendgrid/),
  p('postmark', 'Postmark', 'email', 'https://account.postmarkapp.com', /POSTMARK/, /postmark/),
  p('brevo', 'Brevo', 'email', 'https://app.brevo.com', /BREVO|SENDINBLUE/),
  p('mailchimp', 'Mailchimp', 'email', 'https://login.mailchimp.com', /MAILCHIMP/),
  p('anthropic', 'Anthropic', 'ai', 'https://platform.claude.com', /ANTHROPIC|CLAUDE/, /^@anthropic-ai\//),
  p('openrouter', 'OpenRouter', 'ai', 'https://openrouter.ai/settings/keys', /OPENROUTER/),
  p('openai', 'OpenAI', 'ai', 'https://platform.openai.com', /OPENAI/, /^openai$/),
  p('gemini', 'Google Gemini', 'ai', 'https://aistudio.google.com/apikey', /GEMINI|GOOGLE_(GENERATIVE_)?AI/, /^@google\/(genai|generative-ai)$/),
  p('elevenlabs', 'ElevenLabs', 'ai', 'https://elevenlabs.io/app', /ELEVEN_?LABS|XI_API/, /elevenlabs/),
  p('fal', 'fal.ai', 'ai', 'https://fal.ai/dashboard', /(^|_)FAL_/, /^@fal-ai\//),
  p('replicate', 'Replicate', 'ai', 'https://replicate.com/account', /REPLICATE/, /^replicate$/),
  p('huggingface', 'Hugging Face', 'ai', 'https://huggingface.co/settings/tokens', /HUGGING_?FACE|(^|_)HF_/, /^@huggingface\//),
  p('mistral', 'Mistral AI', 'ai', 'https://console.mistral.ai', /MISTRAL/, /^@mistralai\//),
  p('perplexity', 'Perplexity', 'ai', 'https://www.perplexity.ai/settings/api', /PERPLEXITY|PPLX/),
  p('digitalocean', 'DigitalOcean', 'hosting', 'https://cloud.digitalocean.com', /DIGITAL_?OCEAN|(^|_)DO_(TOKEN|SPACES)/),
  p('vercel', 'Vercel', 'hosting', 'https://vercel.com/dashboard', /VERCEL/, /^@vercel\//),
  p('netlify', 'Netlify', 'hosting', 'https://app.netlify.com', /NETLIFY/, /netlify/),
  p('hetzner', 'Hetzner', 'hosting', 'https://console.hetzner.cloud', /HETZNER|HCLOUD/),
  p('railway', 'Railway', 'hosting', 'https://railway.com/dashboard', /RAILWAY/),
  p('render', 'Render', 'hosting', 'https://dashboard.render.com', /(^|_)RENDER_/),
  p('fly', 'Fly.io', 'hosting', 'https://fly.io/dashboard', /(^|_)FLY_/),
  p('laravel-cloud', 'Laravel Cloud', 'hosting', 'https://cloud.laravel.com', /LARAVEL_CLOUD/),
  p('coolify', 'Coolify', 'hosting', undefined, /COOLIFY/),
  p('portainer', 'Portainer', 'hosting', undefined, /PORTAINER/),
  p('github-pages', 'GitHub Pages', 'hosting', 'https://github.com'),
  p('aws', 'AWS', 'hosting', 'https://console.aws.amazon.com', /(^|_)(AWS|S3)_/, /^(@aws-sdk\/|aws-sdk)/),
  p('google-play', 'Google Play', 'store', 'https://play.google.com/console', /GOOGLE_PLAY|PLAY_STORE|(^|_)(KEYSTORE|KEY_ALIAS|ANDROID_KEY)|(^|_)PLAY_(SERVICE_ACCOUNT|CONSOLE)/),
  p('apple-developer', 'Apple Developer', 'store', 'https://developer.apple.com/account', /(^|_)(APPLE|ASC|APNS)_/),
  p('expo', 'Expo', 'store', 'https://expo.dev', /(^|_)EXPO_(TOKEN|PROJECT)|(^|_)EAS_/, /^expo$/),
  p('google-maps', 'Google Maps', 'other', 'https://console.cloud.google.com/google/maps-apis', /GOOGLE_MAPS/),
  p('google-analytics', 'Google Analytics', 'analytics', 'https://analytics.google.com', /GOOGLE_ANALYTICS|(^|_)(GA|GTM)_/),
  p('google-cloud', 'Google Cloud', 'hosting', 'https://console.cloud.google.com', /GOOGLE_(CLOUD|APPLICATION|CLIENT|PROJECT|SERVICE|OAUTH|API)|(^|_)(GCP|GCLOUD)_/, /^@google-cloud\//),
  p('sentry', 'Sentry', 'monitoring', 'https://sentry.io', /SENTRY/, /^(@sentry\/|sentry\/)/),
  p('betterstack', 'Better Stack', 'monitoring', 'https://betterstack.com', /BETTER_?STACK|LOGTAIL/),
  p('datadog', 'Datadog', 'monitoring', 'https://app.datadoghq.com', /DATADOG|(^|_)DD_/),
  p('axiom', 'Axiom', 'monitoring', 'https://app.axiom.co', /AXIOM/),
  p('posthog', 'PostHog', 'analytics', 'https://app.posthog.com', /POSTHOG/, /^posthog/),
  p('plausible', 'Plausible', 'analytics', 'https://plausible.io/sites', /PLAUSIBLE/),
  p('umami', 'Umami', 'analytics', undefined, /UMAMI/),
  p('clerk', 'Clerk', 'auth', 'https://dashboard.clerk.com', /CLERK/, /^@clerk\//),
  p('auth0', 'Auth0', 'auth', 'https://manage.auth0.com', /AUTH0/, /auth0/),
  p('neon', 'Neon', 'database', 'https://console.neon.tech', /(^|_)NEON_/, /^@neondatabase\//),
  p('planetscale', 'PlanetScale', 'database', 'https://app.planetscale.com', /PLANETSCALE/, /^@planetscale\//),
  p('turso', 'Turso', 'database', 'https://app.turso.tech', /TURSO|LIBSQL/, /^@libsql\//),
  p('convex', 'Convex', 'database', 'https://dashboard.convex.dev', /CONVEX/, /^convex$/),
  p('upstash', 'Upstash', 'database', 'https://console.upstash.com', /UPSTASH|(^|_)KV_(REST_|URL$)/, /^@upstash\//),
  p('mongodb', 'MongoDB', 'database', 'https://cloud.mongodb.com', /MONGO/, /^mongo(db|ose)$/),
  p('redis', 'Redis', 'database', undefined, /REDIS/, /^(ioredis|redis|predis\/predis)$/),
  p('postgresql', 'PostgreSQL', 'database', undefined, /POSTGRES|(^|_)PG(HOST|USER|PASSWORD|DATABASE)/, /^(pg|postgres)$/),
  p('mysql', 'MySQL', 'database', undefined, /MYSQL/, /^mysql2?$/),
  p('algolia', 'Algolia', 'other', 'https://dashboard.algolia.com', /ALGOLIA/, /algolia/),
  p('meilisearch', 'Meilisearch', 'other', 'https://cloud.meilisearch.com', /MEILI/, /meilisearch/),
  p('pusher', 'Pusher', 'messaging', 'https://dashboard.pusher.com', /PUSHER/, /^pusher/),
  p('twilio', 'Twilio', 'messaging', 'https://console.twilio.com', /TWILIO/, /twilio/),
  p('slack', 'Slack', 'messaging', 'https://api.slack.com/apps', /SLACK/, /^@slack\//),
  p('discord', 'Discord', 'messaging', 'https://discord.com/developers/applications', /DISCORD/, /discord/),
  p('telegram', 'Telegram', 'messaging', undefined, /TELEGRAM/, /telegra[fm]/),
  p('meta', 'Meta (Instagram, Facebook)', 'messaging', 'https://developers.facebook.com/apps', /INSTAGRAM|FACEBOOK|(^|_)(META|IG|FB)_/),
  p('youtube', 'YouTube', 'media', 'https://studio.youtube.com', /YOUTUBE/),
  p('spotify', 'Spotify', 'media', 'https://developer.spotify.com/dashboard', /SPOTIFY/),
  p('vimeo', 'Vimeo', 'media', 'https://vimeo.com/manage', /VIMEO/),
  p('cloudinary', 'Cloudinary', 'media', 'https://console.cloudinary.com', /CLOUDINARY/, /cloudinary/),
  p('mapbox', 'Mapbox', 'other', 'https://console.mapbox.com', /MAPBOX/, /mapbox/),
  p('backblaze', 'Backblaze B2', 'storage', 'https://secure.backblaze.com', /BACKBLAZE|(^|_)B2_/),
  p('bunny', 'Bunny', 'storage', 'https://dash.bunny.net', /BUNNY/),
  p('github', 'GitHub', 'code', 'https://github.com', /GITHUB|(^|_)GH_/),
  p('gitlab', 'GitLab', 'code', 'https://gitlab.com', /GITLAB/),
  p('namecheap', 'Namecheap', 'domain', 'https://ap.www.namecheap.com', /NAMECHEAP/),
  p('porkbun', 'Porkbun', 'domain', 'https://porkbun.com/account', /PORKBUN/),
  p('godaddy', 'GoDaddy', 'domain', 'https://dcc.godaddy.com', /GODADDY/),
  p('squarespace', 'Squarespace', 'domain', 'https://account.squarespace.com/domains', /SQUARESPACE/),
  p('ovh', 'OVH', 'hosting', 'https://www.ovh.com/manager', /(^|_)OVH_/),
  p('tailscale', 'Tailscale', 'other', 'https://login.tailscale.com/admin', /TAILSCALE|(^|_)TS_AUTHKEY/),
  p('ngrok', 'ngrok', 'other', 'https://dashboard.ngrok.com', /NGROK/),
  p('notion', 'Notion', 'other', 'https://www.notion.so/my-integrations', /NOTION/, /^@notionhq\//),
  p('linear', 'Linear', 'other', 'https://linear.app/settings/api', /(^|_)LINEAR_/, /^@linear\//),
  p('figma', 'Figma', 'other', 'https://www.figma.com/developers', /FIGMA/),
]

/** Where to create a key, when that is not the provider's start page. */
const KEY_PAGES: Record<string, string> = {
  stripe: 'https://dashboard.stripe.com/apikeys', resend: 'https://resend.com/api-keys', openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys', fal: 'https://fal.ai/dashboard/keys', replicate: 'https://replicate.com/account/api-tokens',
  elevenlabs: 'https://elevenlabs.io/app/settings/api-keys', mistral: 'https://console.mistral.ai/api-keys', vercel: 'https://vercel.com/account/settings/tokens',
  supabase: 'https://supabase.com/dashboard/project/_/settings/api-keys', sendgrid: 'https://app.sendgrid.com/settings/api_keys',
  cloudflare: 'https://dash.cloudflare.com/profile/api-tokens', digitalocean: 'https://cloud.digitalocean.com/account/api/tokens',
  sentry: 'https://sentry.io/settings/account/api/auth-tokens/', github: 'https://github.com/settings/tokens', 'google-cloud': 'https://console.cloud.google.com/apis/credentials',
}
export const keyPage = (p?: Provider): string | undefined => p && (KEY_PAGES[p.id] ?? p.dashboard)

export const PROVIDER = new Map(PROVIDERS.map((x) => [x.id, x]))

export const providerForKey = (key: string): Provider | undefined =>
  PROVIDERS.find((x) => x.env?.test(key.toUpperCase()))

export const providerForPackage = (name: string): Provider | undefined => PROVIDERS.find((x) => x.pkg?.test(name))

export function findProvider(name: string): Provider | undefined {
  const n = name.trim().toLowerCase()
  return PROVIDER.get(n.replace(/[\s.]+/g, '-')) ?? PROVIDERS.find((x) => x.name.toLowerCase() === n)
}

/** Key names that usually hold a real credential rather than a plain setting. */
export const looksSensitive = (key: string): boolean =>
  !/PUBLISHABLE|PUBLIC|ANON|SITE_KEY/i.test(key) &&
  /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|ACCESS_?KEY|CREDENTIAL|_KEY$|^KEY$|DSN|DATABASE_URL|WEBHOOK|SERVICE_ACCOUNT/i.test(key)
