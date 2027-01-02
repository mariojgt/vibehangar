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
  p('supabase', 'Supabase', 'database', 'https://supabase.com/dashboard', /SUPABASE/, /^(@?supabase(\/|$|-py$|_flutter$))/),
  p('firebase', 'Firebase', 'database', 'https://console.firebase.google.com', /FIREBASE/, /^(firebase|@react-native-firebase\/|@angular\/fire$)/),
  p('stripe', 'Stripe', 'payments', 'https://dashboard.stripe.com', /STRIPE/, /^(@stripe\/|stripe$|async-stripe$|flutter_stripe$|stripe\/)|^laravel\/cashier$/),
  p('paddle', 'Paddle', 'payments', 'https://vendors.paddle.com', /PADDLE/, /^(@paddle\/|paddlehq\/|paddle-(python-sdk|billing|sdk|js)$)|[\w/]-paddle$/),
  p('lemonsqueezy', 'Lemon Squeezy', 'payments', 'https://app.lemonsqueezy.com', /LEMON_?SQUEEZY/, /lemonsqueezy/),
  p('paypal', 'PayPal', 'payments', 'https://developer.paypal.com/dashboard', /PAYPAL/),
  p('polar', 'Polar', 'payments', 'https://polar.sh/dashboard', /(^|_)POLAR_/, /^@polar-sh\//),
  p('revenuecat', 'RevenueCat', 'payments', 'https://app.revenuecat.com', /REVENUE_?CAT/, /^react-native-purchases|^@revenuecat\/|^purchases_flutter$/),
  p('shopify', 'Shopify', 'payments', 'https://admin.shopify.com', /SHOPIFY/, /^@shopify\//),
  p('gumroad', 'Gumroad', 'payments', 'https://gumroad.com/dashboard', /GUMROAD/),
  p('mollie', 'Mollie', 'payments', 'https://my.mollie.com', /MOLLIE/, /mollie/),
  p('adyen', 'Adyen', 'payments', 'https://ca-live.adyen.com', /ADYEN/, /adyen/),
  p('klarna', 'Klarna', 'payments', 'https://portal.klarna.com', /KLARNA/),
  p('braintree', 'Braintree', 'payments', 'https://www.braintreegateway.com/login', /BRAINTREE/, /^braintree/),
  p('razorpay', 'Razorpay', 'payments', 'https://dashboard.razorpay.com', /RAZORPAY/, /razorpay/),
  p('square', 'Square', 'payments', 'https://developer.squareup.com/apps', /(^|_)SQUARE_/, /^square(up)?$/),
  p('coinbase', 'Coinbase', 'payments', 'https://portal.cdp.coinbase.com', /COINBASE/, /^@coinbase\//),
  p('resend', 'Resend', 'email', 'https://resend.com/overview', /(^|_)RESEND(_(API|KEY|TOKEN|SECRET|FROM|AUDIENCE|WEBHOOK|DOMAIN|SENDER|SMTP)|(API_?)?KEY|$)/, /^resend/),
  p('mailgun', 'Mailgun', 'email', 'https://app.mailgun.com', /MAILGUN/, /mailgun/),
  p('sendgrid', 'SendGrid', 'email', 'https://app.sendgrid.com', /SENDGRID/, /sendgrid/),
  p('postmark', 'Postmark', 'email', 'https://account.postmarkapp.com', /POSTMARK/, /postmark/),
  p('brevo', 'Brevo', 'email', 'https://app.brevo.com', /BREVO|SENDINBLUE/),
  p('mailchimp', 'Mailchimp', 'email', 'https://login.mailchimp.com', /MAILCHIMP/),
  p('loops', 'Loops', 'email', 'https://app.loops.so', /(^|_)LOOPS_/, /^loops$/),
  p('mailersend', 'MailerSend', 'email', 'https://app.mailersend.com', /MAILERSEND/, /mailersend/),
  p('mailerlite', 'MailerLite', 'email', 'https://dashboard.mailerlite.com', /MAILERLITE/, /mailerlite/),
  p('kit', 'Kit', 'email', 'https://app.kit.com', /CONVERTKIT|(^|_)KIT_API/),
  p('klaviyo', 'Klaviyo', 'email', 'https://www.klaviyo.com/login', /KLAVIYO/, /klaviyo/),
  p('anthropic', 'Anthropic', 'ai', 'https://platform.claude.com', /ANTHROPIC|CLAUDE/, /^(@anthropic-ai\/|anthropic$|@ai-sdk\/anthropic$)/),
  p('azure', 'Microsoft Azure', 'hosting', 'https://portal.azure.com', /AZURE/, /^@azure\/|^azure-/),
  p('openrouter', 'OpenRouter', 'ai', 'https://openrouter.ai/settings/keys', /OPENROUTER/),
  p('openai', 'OpenAI', 'ai', 'https://platform.openai.com', /OPENAI/, /^(openai|async-openai|ruby-openai|@ai-sdk\/openai|openai-php\/.*)$/),
  p('gemini', 'Google Gemini', 'ai', 'https://aistudio.google.com/apikey', /GEMINI|GOOGLE_(GENERATIVE_)?AI/, /^(@google\/(genai|generative-ai)|google-(genai|generativeai)|@ai-sdk\/google)$/),
  p('elevenlabs', 'ElevenLabs', 'ai', 'https://elevenlabs.io/app', /ELEVEN_?LABS|XI_API/, /elevenlabs/),
  p('fal', 'fal.ai', 'ai', 'https://fal.ai/dashboard', /(^|_)FAL_/, /^@fal-ai\//),
  p('replicate', 'Replicate', 'ai', 'https://replicate.com/account', /REPLICATE/, /^replicate$/),
  p('huggingface', 'Hugging Face', 'ai', 'https://huggingface.co/settings/tokens', /HUGGING_?FACE|(^|_)HF_/, /^@huggingface\//),
  p('mistral', 'Mistral AI', 'ai', 'https://console.mistral.ai', /MISTRAL/, /^@mistralai\//),
  p('perplexity', 'Perplexity', 'ai', 'https://www.perplexity.ai/settings/api', /PERPLEXITY|PPLX/),
  p('groq', 'Groq', 'ai', 'https://console.groq.com', /GROQ/, /^(groq-sdk|groq|@ai-sdk\/groq)$/),
  p('xai', 'xAI', 'ai', 'https://console.x.ai', /(^|_)(XAI|GROK)_/, /^@ai-sdk\/xai$/),
  p('deepseek', 'DeepSeek', 'ai', 'https://platform.deepseek.com', /DEEPSEEK/, /^@ai-sdk\/deepseek$/),
  p('cohere', 'Cohere', 'ai', 'https://dashboard.cohere.com', /(^|_)COHERE_/, /^cohere(-ai)?$/),
  p('together', 'Together AI', 'ai', 'https://api.together.ai', /(^|_)TOGETHER(AI)?_/, /^together(-ai)?$/),
  p('fireworks', 'Fireworks AI', 'ai', 'https://app.fireworks.ai', /FIREWORKS_(AI_)?API/, /^fireworks-ai$/),
  p('cerebras', 'Cerebras', 'ai', 'https://cloud.cerebras.ai', /CEREBRAS/, /cerebras/),
  p('ollama', 'Ollama', 'ai', undefined, /OLLAMA/, /^ollama$/),
  p('voyage', 'Voyage AI', 'ai', 'https://dashboard.voyageai.com', /(^|_)VOYAGE_/, /^voyageai$/),
  p('deepgram', 'Deepgram', 'ai', 'https://console.deepgram.com', /DEEPGRAM/, /^@deepgram\/|^deepgram-sdk$/),
  p('assemblyai', 'AssemblyAI', 'ai', 'https://www.assemblyai.com/dashboard', /ASSEMBLY_?AI/, /^assemblyai$/),
  p('stability', 'Stability AI', 'ai', 'https://platform.stability.ai', /STABILITY_/, /^stability-sdk$/),
  p('runway', 'Runway', 'ai', 'https://dev.runwayml.com', /RUNWAY(ML)?_/, /^@runwayml\//),
  p('heygen', 'HeyGen', 'ai', 'https://app.heygen.com', /HEYGEN/, /heygen/),
  p('meshy', 'Meshy', 'ai', 'https://www.meshy.ai', /(^|_)MESHY_/),
  p('langsmith', 'LangSmith', 'ai', 'https://smith.langchain.com', /LANGSMITH|LANGCHAIN_/, /^langsmith$/),
  p('langfuse', 'Langfuse', 'ai', 'https://cloud.langfuse.com', /LANGFUSE/, /^langfuse/),
  p('tavily', 'Tavily', 'ai', 'https://app.tavily.com', /TAVILY/, /tavily/),
  p('firecrawl', 'Firecrawl', 'ai', 'https://www.firecrawl.dev/app', /FIRECRAWL/, /firecrawl/),
  p('apify', 'Apify', 'ai', 'https://console.apify.com', /APIFY/, /^apify/),
  p('browserbase', 'Browserbase', 'ai', 'https://www.browserbase.com', /BROWSERBASE/, /browserbase/),
  p('e2b', 'E2B', 'ai', 'https://e2b.dev/dashboard', /(^|_)E2B_/, /^(@e2b\/|e2b$)/),
  p('digitalocean', 'DigitalOcean', 'hosting', 'https://cloud.digitalocean.com', /DIGITAL_?OCEAN|(^|_)DO_(TOKEN|SPACES)/),
  p('vercel', 'Vercel', 'hosting', 'https://vercel.com/dashboard', /VERCEL/, /^@vercel\//),
  p('netlify', 'Netlify', 'hosting', 'https://app.netlify.com', /NETLIFY/, /netlify/),
  p('hetzner', 'Hetzner', 'hosting', 'https://console.hetzner.cloud', /HETZNER|HCLOUD/),
  p('railway', 'Railway', 'hosting', 'https://railway.com/dashboard', /RAILWAY/),
  p('render', 'Render', 'hosting', 'https://dashboard.render.com', /(^|_)RENDER_/),
  p('fly', 'Fly.io', 'hosting', 'https://fly.io/dashboard', /(^|_)FLY_/),
  p('laravel-cloud', 'Laravel Cloud', 'hosting', 'https://cloud.laravel.com', /LARAVEL_CLOUD/),
  p('heroku', 'Heroku', 'hosting', 'https://dashboard.heroku.com', /HEROKU/),
  p('scaleway', 'Scaleway', 'hosting', 'https://console.scaleway.com', /SCALEWAY|(^|_)SCW_/, /^@scaleway\//),
  p('vultr', 'Vultr', 'hosting', 'https://my.vultr.com', /VULTR/),
  p('linode', 'Akamai (Linode)', 'hosting', 'https://cloud.linode.com', /LINODE/, /^@linode\//),
  p('hostinger', 'Hostinger', 'hosting', 'https://hpanel.hostinger.com', /HOSTINGER/),
  p('coolify', 'Coolify', 'hosting', undefined, /COOLIFY/),
  p('portainer', 'Portainer', 'hosting', undefined, /PORTAINER/),
  p('github-pages', 'GitHub Pages', 'hosting', 'https://github.com'),
  p('aws', 'AWS', 'hosting', 'https://console.aws.amazon.com', /(^|_)(AWS|S3)_/, /^(@aws-sdk\/|aws-sdk|boto3$)/),
  p('google-play', 'Google Play', 'store', 'https://play.google.com/console', /GOOGLE_PLAY|PLAY_STORE|(^|_)(KEYSTORE|KEY_ALIAS|ANDROID_KEY)|(^|_)PLAY_(SERVICE_ACCOUNT|CONSOLE)/),
  p('apple-developer', 'Apple Developer', 'store', 'https://developer.apple.com/account', /(^|_)(APPLE|ASC|APNS)_/),
  p('expo', 'Expo', 'store', 'https://expo.dev', /(^|_)EXPO_(TOKEN|PROJECT)|(^|_)EAS_/, /^expo$/),
  p('steam', 'Steam', 'store', 'https://partner.steamgames.com/dashboard', /(^|_)STEAM_/, /^steamworks/),
  p('itchio', 'itch.io', 'store', 'https://itch.io/dashboard', /(^|_)(ITCH(IO)?|BUTLER_API)_/),
  p('chrome-web-store', 'Chrome Web Store', 'store', 'https://chrome.google.com/webstore/devconsole', /CHROME_(WEB_?STORE|EXTENSION)|(^|_)CWS_/),
  p('admob', 'Google AdMob', 'analytics', 'https://admob.google.com', /ADMOB/, /admob|google-mobile-ads|google_mobile_ads/),
  p('google-maps', 'Google Maps', 'other', 'https://console.cloud.google.com/google/maps-apis', /GOOGLE_MAPS/),
  p('google-analytics', 'Google Analytics', 'analytics', 'https://analytics.google.com', /GOOGLE_ANALYTICS|(^|_)(GA|GTM)_/),
  p('google-cloud', 'Google Cloud', 'hosting', 'https://console.cloud.google.com', /GOOGLE_(CLOUD|APPLICATION|CLIENT|PROJECT|SERVICE|OAUTH|API)|(^|_)(GCP|GCLOUD)_/, /^(@google-cloud\/|google-cloud-)/),
  p('sentry', 'Sentry', 'monitoring', 'https://sentry.io', /SENTRY/, /^(@sentry\/|sentry(\/|-|_|$))/),
  p('betterstack', 'Better Stack', 'monitoring', 'https://betterstack.com', /BETTER_?STACK|LOGTAIL/),
  p('datadog', 'Datadog', 'monitoring', 'https://app.datadoghq.com', /DATADOG|(^|_)DD_/),
  p('axiom', 'Axiom', 'monitoring', 'https://app.axiom.co', /AXIOM/),
  p('grafana', 'Grafana', 'monitoring', 'https://grafana.com/auth/sign-in', /GRAFANA/, /^@grafana\//),
  p('new-relic', 'New Relic', 'monitoring', 'https://one.newrelic.com', /NEW_?RELIC/, /^@?newrelic/),
  p('rollbar', 'Rollbar', 'monitoring', 'https://app.rollbar.com', /ROLLBAR/, /rollbar/),
  p('bugsnag', 'BugSnag', 'monitoring', 'https://app.bugsnag.com', /BUGSNAG/, /bugsnag/),
  p('honeybadger', 'Honeybadger', 'monitoring', 'https://app.honeybadger.io', /HONEYBADGER/, /honeybadger/),
  p('pagerduty', 'PagerDuty', 'monitoring', 'https://app.pagerduty.com', /PAGERDUTY/),
  p('posthog', 'PostHog', 'analytics', 'https://app.posthog.com', /POSTHOG/, /^posthog/),
  p('plausible', 'Plausible', 'analytics', 'https://plausible.io/sites', /PLAUSIBLE/),
  p('umami', 'Umami', 'analytics', undefined, /UMAMI/),
  p('mixpanel', 'Mixpanel', 'analytics', 'https://mixpanel.com', /MIXPANEL/, /mixpanel/),
  p('amplitude', 'Amplitude', 'analytics', 'https://app.amplitude.com', /AMPLITUDE/, /^@amplitude\//),
  p('segment', 'Segment', 'analytics', 'https://app.segment.com', /(^|_)SEGMENT_(WRITE|API|KEY)/, /^@segment\//),
  p('hotjar', 'Hotjar', 'analytics', 'https://insights.hotjar.com', /HOTJAR/, /hotjar/),
  p('launchdarkly', 'LaunchDarkly', 'analytics', 'https://app.launchdarkly.com', /LAUNCH_?DARKLY/, /launchdarkly/),
  p('statsig', 'Statsig', 'analytics', 'https://console.statsig.com', /STATSIG/, /statsig/),
  p('clerk', 'Clerk', 'auth', 'https://dashboard.clerk.com', /CLERK/, /^@clerk\//),
  p('auth0', 'Auth0', 'auth', 'https://manage.auth0.com', /AUTH0/, /auth0/),
  p('okta', 'Okta', 'auth', 'https://login.okta.com', /OKTA/, /^@okta\//),
  p('workos', 'WorkOS', 'auth', 'https://dashboard.workos.com', /WORKOS/, /workos/),
  p('kinde', 'Kinde', 'auth', 'https://app.kinde.com', /KINDE/, /kinde/),
  p('stytch', 'Stytch', 'auth', 'https://stytch.com/dashboard', /STYTCH/, /stytch/),
  p('keycloak', 'Keycloak', 'auth', undefined, /KEYCLOAK/, /keycloak/),
  p('hcaptcha', 'hCaptcha', 'auth', 'https://dashboard.hcaptcha.com', /HCAPTCHA/, /hcaptcha/),
  p('doppler', 'Doppler', 'auth', 'https://dashboard.doppler.com', /DOPPLER/),
  p('infisical', 'Infisical', 'auth', 'https://app.infisical.com', /INFISICAL/, /^@infisical\//),
  p('vault', 'HashiCorp Vault', 'auth', undefined, /(^|_)VAULT_(ADDR|TOKEN|ROLE_ID|SECRET_ID)$/, /^node-vault$/),
  p('neon', 'Neon', 'database', 'https://console.neon.tech', /(^|_)NEON_/, /^@neondatabase\//),
  p('planetscale', 'PlanetScale', 'database', 'https://app.planetscale.com', /PLANETSCALE/, /^@planetscale\//),
  p('turso', 'Turso', 'database', 'https://app.turso.tech', /TURSO|LIBSQL/, /^@libsql\//),
  p('convex', 'Convex', 'database', 'https://dashboard.convex.dev', /CONVEX/, /^convex$/),
  p('upstash', 'Upstash', 'database', 'https://console.upstash.com', /UPSTASH|(^|_)KV_(REST_|URL$)/, /^@upstash\//),
  p('appwrite', 'Appwrite', 'database', 'https://cloud.appwrite.io', /APPWRITE/, /appwrite/),
  p('pocketbase', 'PocketBase', 'database', undefined, /POCKETBASE/, /^pocketbase$/),
  p('cockroachdb', 'CockroachDB', 'database', 'https://cockroachlabs.cloud', /COCKROACH/),
  p('prisma', 'Prisma', 'database', 'https://console.prisma.io', /(^|_)PRISMA_|PULSE_API_KEY/),
  p('hasura', 'Hasura', 'database', 'https://cloud.hasura.io', /HASURA/),
  p('clickhouse', 'ClickHouse', 'database', 'https://console.clickhouse.cloud', /CLICKHOUSE/, /^@?clickhouse/),
  p('elastic', 'Elasticsearch', 'database', 'https://cloud.elastic.co', /ELASTIC(SEARCH|_)/, /elasticsearch/),
  p('pinecone', 'Pinecone', 'database', 'https://app.pinecone.io', /PINECONE/, /pinecone/),
  p('qdrant', 'Qdrant', 'database', 'https://cloud.qdrant.io', /QDRANT/, /qdrant/),
  p('weaviate', 'Weaviate', 'database', 'https://console.weaviate.cloud', /WEAVIATE/, /weaviate/),
  p('mongodb', 'MongoDB', 'database', 'https://cloud.mongodb.com', /MONGO/, /^(mongo(db|ose|id)|pymongo|motor)$/),
  p('redis', 'Redis', 'database', undefined, /REDIS/, /^(ioredis|redis|predis\/predis|sidekiq)$/),
  p('postgresql', 'PostgreSQL', 'database', undefined, /POSTGRES|(^|_)PG(HOST|USER|PASSWORD|DATABASE)/, /^(pg|postgres|psycopg(2|2-binary)?|asyncpg|tokio-postgres)$/),
  p('mysql', 'MySQL', 'database', undefined, /MYSQL/, /^(mysql2?|pymysql|mysqlclient)$/),
  p('mariadb', 'MariaDB', 'database', undefined, /MARIADB/, /^mariadb$/),
  p('algolia', 'Algolia', 'other', 'https://dashboard.algolia.com', /ALGOLIA/, /algolia/),
  p('meilisearch', 'Meilisearch', 'other', 'https://cloud.meilisearch.com', /MEILI/, /meilisearch/),
  p('typesense', 'Typesense', 'other', 'https://cloud.typesense.org', /TYPESENSE/, /typesense/),
  p('sanity', 'Sanity', 'other', 'https://www.sanity.io/manage', /(^|_)SANITY_/, /^(@sanity\/|sanity$|next-sanity$)/),
  p('contentful', 'Contentful', 'other', 'https://app.contentful.com', /CONTENTFUL/, /contentful/),
  p('storyblok', 'Storyblok', 'other', 'https://app.storyblok.com', /STORYBLOK/, /storyblok/),
  p('strapi', 'Strapi', 'other', 'https://cloud.strapi.io', /STRAPI/, /^@strapi\//),
  p('directus', 'Directus', 'other', undefined, /DIRECTUS/, /^@directus\//),
  p('wordpress', 'WordPress', 'other', 'https://wordpress.com', /WORDPRESS|(^|_)WP_(APP|API|USER|PASSWORD)/),
  p('inngest', 'Inngest', 'other', 'https://app.inngest.com', /INNGEST/, /^inngest$/),
  p('trigger-dev', 'Trigger.dev', 'other', 'https://cloud.trigger.dev', /(^|_)TRIGGER_(SECRET_KEY|API_KEY|PROJECT)/, /^@trigger\.dev\//),
  p('temporal', 'Temporal', 'other', 'https://cloud.temporal.io', /(^|_)TEMPORAL_(ADDRESS|NAMESPACE|API|CLOUD|TLS)/, /^@?temporalio/),
  p('rabbitmq', 'RabbitMQ', 'other', undefined, /RABBITMQ|(^|_)AMQP_/, /^(amqplib|pika|php-amqplib\/php-amqplib)$/),
  p('pusher', 'Pusher', 'messaging', 'https://dashboard.pusher.com', /PUSHER/, /^pusher/),
  p('ably', 'Ably', 'messaging', 'https://ably.com/dashboard', /(^|_)ABLY_/, /^ably/),
  p('liveblocks', 'Liveblocks', 'messaging', 'https://liveblocks.io/dashboard', /LIVEBLOCKS/, /^@liveblocks\//),
  p('onesignal', 'OneSignal', 'messaging', 'https://dashboard.onesignal.com', /ONE_?SIGNAL/, /onesignal/),
  p('vonage', 'Vonage', 'messaging', 'https://dashboard.nexmo.com', /VONAGE|NEXMO/, /vonage/),
  p('whatsapp', 'WhatsApp', 'messaging', 'https://business.facebook.com/wa/manage/home', /WHATS_?APP|(^|_)WABA_/, /whatsapp/),
  p('intercom', 'Intercom', 'messaging', 'https://app.intercom.com', /INTERCOM/, /intercom/),
  p('crisp', 'Crisp', 'messaging', 'https://app.crisp.chat', /(^|_)CRISP_/, /^crisp-/),
  p('zendesk', 'Zendesk', 'messaging', 'https://www.zendesk.com/login', /ZENDESK/, /zendesk/),
  p('hubspot', 'HubSpot', 'messaging', 'https://app.hubspot.com', /HUBSPOT/, /hubspot/),
  p('x', 'X (Twitter)', 'messaging', 'https://developer.x.com/en/portal/dashboard', /TWITTER|(^|_)X_(BEARER|CLIENT_(ID|SECRET)|ACCESS_TOKEN|CONSUMER|API_(KEY_)?SECRET)/, /^twitter-api/),
  p('linkedin', 'LinkedIn', 'messaging', 'https://www.linkedin.com/developers/apps', /LINKEDIN/),
  p('tiktok', 'TikTok', 'messaging', 'https://developers.tiktok.com', /TIKTOK/),
  p('reddit', 'Reddit', 'messaging', 'https://www.reddit.com/prefs/apps', /REDDIT/, /^(snoowrap|praw)$/),
  p('bluesky', 'Bluesky', 'messaging', 'https://bsky.app', /BLUESKY|(^|_)BSKY_/, /^@atproto\//),
  p('twilio', 'Twilio', 'messaging', 'https://console.twilio.com', /TWILIO/, /twilio/),
  p('slack', 'Slack', 'messaging', 'https://api.slack.com/apps', /SLACK/, /^(@slack\/|slack[-_](sdk|bolt))/),
  p('discord', 'Discord', 'messaging', 'https://discord.com/developers/applications', /DISCORD/, /discord/),
  p('telegram', 'Telegram', 'messaging', undefined, /TELEGRAM/, /telegra[fm]/),
  p('meta', 'Meta (Instagram, Facebook)', 'messaging', 'https://developers.facebook.com/apps', /INSTAGRAM|FACEBOOK|(^|_)(IG|FB)_|(^|_)META_(APP|PIXEL|ACCESS|API|TOKEN|CLIENT|VERIFY|BUSINESS|ADS?|WHATSAPP|PAGE|GRAPH|WEBHOOK|SYSTEM)_?/),
  p('youtube', 'YouTube', 'media', 'https://studio.youtube.com', /YOUTUBE/),
  p('spotify', 'Spotify', 'media', 'https://developer.spotify.com/dashboard', /SPOTIFY/),
  p('vimeo', 'Vimeo', 'media', 'https://vimeo.com/manage/videos', /VIMEO/),
  p('twitch', 'Twitch', 'media', 'https://dev.twitch.tv/console', /TWITCH/, /twurple|^tmi\.js$/),
  p('mux', 'Mux', 'media', 'https://dashboard.mux.com', /(^|_)MUX_/, /^@mux\//),
  p('livekit', 'LiveKit', 'media', 'https://cloud.livekit.io', /LIVEKIT/, /livekit/),
  p('agora', 'Agora', 'media', 'https://console.agora.io', /(^|_)AGORA_/, /^agora-/),
  p('imagekit', 'ImageKit', 'media', 'https://imagekit.io/dashboard', /IMAGEKIT/, /imagekit/),
  p('unsplash', 'Unsplash', 'media', 'https://unsplash.com/oauth/applications', /UNSPLASH/, /unsplash/),
  p('pexels', 'Pexels', 'media', 'https://www.pexels.com/api', /PEXELS/, /^pexels$/),
  p('giphy', 'GIPHY', 'media', 'https://developers.giphy.com/dashboard', /GIPHY/, /^@giphy\//),
  p('cloudinary', 'Cloudinary', 'media', 'https://console.cloudinary.com', /CLOUDINARY/, /cloudinary/),
  p('mapbox', 'Mapbox', 'other', 'https://console.mapbox.com', /MAPBOX/, /mapbox/),
  p('backblaze', 'Backblaze B2', 'storage', 'https://secure.backblaze.com', /BACKBLAZE|(^|_)B2_/),
  p('bunny', 'Bunny', 'storage', 'https://dash.bunny.net', /BUNNY/),
  p('uploadthing', 'UploadThing', 'storage', 'https://uploadthing.com/dashboard', /UPLOADTHING/, /uploadthing/),
  p('wasabi', 'Wasabi', 'storage', 'https://console.wasabisys.com', /WASABI/),
  p('minio', 'MinIO', 'storage', undefined, /MINIO/, /^minio$/),
  p('dropbox', 'Dropbox', 'storage', 'https://www.dropbox.com/developers/apps', /DROPBOX/, /^dropbox$/),
  p('github', 'GitHub', 'code', 'https://github.com', /GITHUB|(^|_)GH_/),
  p('gitlab', 'GitLab', 'code', 'https://gitlab.com', /GITLAB/),
  p('bitbucket', 'Bitbucket', 'code', 'https://bitbucket.org', /BITBUCKET/),
  p('npm', 'npm', 'code', 'https://www.npmjs.com', /(^|_)NPM_(AUTH_)?TOKEN$/),
  p('docker-hub', 'Docker Hub', 'code', 'https://hub.docker.com', /DOCKER_?HUB|(^|_)DOCKER_(USERNAME|PASSWORD|TOKEN)/),
  p('codecov', 'Codecov', 'code', 'https://app.codecov.io', /CODECOV/),
  p('snyk', 'Snyk', 'code', 'https://app.snyk.io', /SNYK/),
  p('circleci', 'CircleCI', 'code', 'https://app.circleci.com', /CIRCLECI|(^|_)CIRCLE_TOKEN/),
  p('namecheap', 'Namecheap', 'domain', 'https://ap.www.namecheap.com', /NAMECHEAP/),
  p('porkbun', 'Porkbun', 'domain', 'https://porkbun.com/account', /PORKBUN/),
  p('godaddy', 'GoDaddy', 'domain', 'https://dcc.godaddy.com', /GODADDY/),
  p('squarespace', 'Squarespace', 'domain', 'https://account.squarespace.com/domains', /SQUARESPACE/),
  p('ionos', 'IONOS', 'domain', 'https://my.ionos.com', /IONOS/),
  p('gandi', 'Gandi', 'domain', 'https://admin.gandi.net', /GANDI/),
  p('name-com', 'Name.com', 'domain', 'https://www.name.com/account', /NAME_?DOT_?COM/),
  p('dynadot', 'Dynadot', 'domain', 'https://www.dynadot.com/account', /DYNADOT/),
  p('ovh', 'OVH', 'hosting', 'https://www.ovh.com/manager', /(^|_)OVH_/),
  p('tailscale', 'Tailscale', 'other', 'https://login.tailscale.com/admin', /TAILSCALE|(^|_)TS_AUTHKEY/),
  p('ngrok', 'ngrok', 'other', 'https://dashboard.ngrok.com', /NGROK/),
  p('notion', 'Notion', 'other', 'https://www.notion.so/my-integrations', /NOTION/, /^@notionhq\//),
  p('linear', 'Linear', 'other', 'https://linear.app/settings/api', /(^|_)LINEAR_/, /^@linear\//),
  p('figma', 'Figma', 'other', 'https://www.figma.com/developers', /FIGMA/),
  p('airtable', 'Airtable', 'other', 'https://airtable.com/create/tokens', /AIRTABLE/, /^airtable$/),
  p('zapier', 'Zapier', 'other', 'https://zapier.com/app/home', /ZAPIER/),
  p('n8n', 'n8n', 'other', undefined, /(^|_)N8N_/, /^n8n/),
  p('calendly', 'Calendly', 'other', 'https://calendly.com/integrations/api_webhooks', /CALENDLY/),
  p('cal-com', 'Cal.com', 'other', 'https://app.cal.com', /(^|_)CAL(COM|DOTCOM)_/, /^@calcom\//),
  p('typeform', 'Typeform', 'other', 'https://admin.typeform.com', /TYPEFORM/, /^@typeform\//),
]

/** Where to create a key, when that is not the provider's start page. */
const KEY_PAGES: Record<string, string> = {
  stripe: 'https://dashboard.stripe.com/apikeys', resend: 'https://resend.com/api-keys', openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys', fal: 'https://fal.ai/dashboard/keys', replicate: 'https://replicate.com/account/api-tokens',
  elevenlabs: 'https://elevenlabs.io/app/settings/api-keys', mistral: 'https://console.mistral.ai/api-keys', vercel: 'https://vercel.com/account/settings/tokens',
  supabase: 'https://supabase.com/dashboard/project/_/settings/api-keys', sendgrid: 'https://app.sendgrid.com/settings/api_keys',
  cloudflare: 'https://dash.cloudflare.com/profile/api-tokens', digitalocean: 'https://cloud.digitalocean.com/account/api/tokens',
  groq: 'https://console.groq.com/keys', deepseek: 'https://platform.deepseek.com/api_keys', cohere: 'https://dashboard.cohere.com/api-keys', openrouter: 'https://openrouter.ai/settings/keys',
  sentry: 'https://sentry.io/settings/account/api/auth-tokens/', github: 'https://github.com/settings/tokens', 'google-cloud': 'https://console.cloud.google.com/apis/credentials',
}
export const keyPage = (p?: Provider): string | undefined => p && (KEY_PAGES[p.id] ?? p.dashboard)

export const PROVIDER = new Map(PROVIDERS.map((x) => [x.id, x]))

/** What may follow a name directly, as in STRIPEKEY or MONGODB_URI. Anything else is another word, such as NOTIONAL or TIKTOKEN. */
const GOES_ON = /^(S?_|\d|$|API|APP|KEY|URL|URI|TOKEN|SECRET|ID|CLIENT|HOST|PORT|DSN|WEBHOOK|DB|DATA|AUTH|PUBLIC|USER|PASS|QL|SEARCH|CLOUD|CONFIG|STORE|BOT|CODE|CLI|AI|IO|CACHE)/
const matches = (re: RegExp, key: string): boolean => {
  const m = re.exec(key)
  if (!m) return false
  const end = m.index + m[0].length
  return (m.index === 0 || m[0][0] === '_' || key[m.index - 1] === '_') && (m[0].endsWith('_') || GOES_ON.test(key.slice(end)))
}
const known = new Map<string, Provider | undefined>()
/** Pages ask this for every key each time they are drawn, so the answers are kept. */
export function providerForKey(key: string): Provider | undefined {
  const k = key.toUpperCase()
  if (!known.has(k)) {
    if (known.size > 5000) known.clear()
    known.set(k, PROVIDERS.find((x) => x.env && matches(x.env, k)))
  }
  return known.get(k)
}

export const providerForPackage = (name: string): Provider | undefined => PROVIDERS.find((x) => x.pkg?.test(name))

export function findProvider(name: string): Provider | undefined {
  const n = name.trim().toLowerCase()
  return PROVIDER.get(n.replace(/[\s.]+/g, '-')) ?? PROVIDERS.find((x) => x.name.toLowerCase() === n)
}

/** Key names that usually hold a real credential rather than a plain setting. */
export const looksSensitive = (key: string): boolean =>
  !/PUBLISHABLE|PUBLIC|ANON|SITE_KEY/i.test(key) &&
  /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|ACCESS_?KEY|CREDENTIAL|_KEY$|^KEY$|DSN|DATABASE_URL|WEBHOOK|SERVICE_ACCOUNT/i.test(key)

const GENERAL = new Set(['mcp', 'server', 'servers', 'com', 'www', 'api', 'app', 'dev', 'io', 'ai', 'docs', 'web', 'local', 'localhost', 'the', 'official', 'modelcontextprotocol'])
/** The service behind an MCP server, by its name and the package or host it runs from. */
export function providerOfServer(s: { name: string; runs?: string }): Provider | undefined {
  for (const text of [s.name, s.runs ?? '']) {
    const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !GENERAL.has(w))
    for (let n = words.length; n > 0; n--) for (let i = 0; i + n <= words.length; i++) {
      const p = PROVIDER.get(words.slice(i, i + n).join('-'))
      if (p) return p
    }
  }
  return undefined
}
