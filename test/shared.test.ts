import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { parseEnv } from 'node:util'
import { assertKdf, Box, fingerprint, fromB64, fromUtf8, newRecoveryKey, newToken, newVaultKeys, parseToken, randomBytes, recoveryKeyBytes, splitSecret, toB64, unwrapKeys, wrapKeys } from '../shared/crypto.ts'
import { formatDotenv, holdsValue, parseDotenv, updateDotenv, wasCut } from '../shared/dotenv.ts'
import { EDITORS, openLink, type Editor } from '../shared/editors.ts'
import { passwordProblem } from '../shared/password.ts'
import { appGraph, drawn, toMermaid } from '../shared/graph.ts'
import { appFor } from '../shared/live.ts'
import { repoUrl, safeUrl, toData, type App, type Connection, type Rec } from '../shared/model.ts'
import { findApp } from '../shared/ops.ts'
import { findFrameworks, packagesIn } from '../shared/frameworks.ts'
import { looksSensitive, providerForKey, providerForPackage, providerOfServer, PROVIDERS } from '../shared/providers.ts'
import { changeCurrency, costReport, datesBetween, daysUntil, findIssues, readAmount, yearAhead } from '../shared/report.ts'
import { isNewer } from '../shared/text.ts'

const base = { rev: 1, updatedAt: 0, hasSecret: false }
const rec = (r: object) => ({ ...base, ...r }) as Rec

test('a box only opens with the right key, context and untouched data', async () => {
  const key = randomBytes(32)
  const sealed = await new Box(key).seal('hello', 'secret/a')
  assert.equal(await new Box(key).open(sealed, 'secret/a'), 'hello')
  await assert.rejects(new Box(key).open(sealed, 'secret/b'))
  await assert.rejects(new Box(key).open(sealed, 'meta/a'))
  await assert.rejects(new Box(randomBytes(32)).open(sealed, 'secret/a'))
  const i = sealed.length - 5
  await assert.rejects(new Box(key).open(sealed.slice(0, i) + (sealed[i] === 'A' ? 'B' : 'A') + sealed.slice(i + 1), 'secret/a'))
  assert.notEqual(await new Box(key).seal('hello', 'secret/a'), sealed)
})

test('keys wrapped for one holder do not open for another', async () => {
  const keys = newVaultKeys()
  const wrap = randomBytes(32)
  const w = await wrapKeys({ meta: keys.meta, secret: null }, wrap, 'token:a')
  assert.equal(w.secret, null)
  assert.deepEqual((await unwrapKeys(w, wrap, 'token:a')).meta, keys.meta)
  await assert.rejects(unwrapKeys(w, wrap, 'token:b'))
})

test('tokens, recovery keys and password settings are checked', () => {
  const t = newToken()
  assert.deepEqual(parseToken(t.token), { id: t.id, secret: t.secret })
  assert.match(t.token, /^vhgr_/)
  assert.deepEqual(parseToken(t.token.replace('vhgr_', 'apptrk_')), { id: t.id, secret: t.secret }, 'tokens from before the rename work')
  assert.throws(() => parseToken('vhgr_nope'))
  const r = newRecoveryKey()
  assert.match(r, /^([A-HJ-NP-Z2-9]{4}-){7}[A-HJ-NP-Z2-9]{4}$/)
  assert.deepEqual(recoveryKeyBytes(r.toLowerCase().replaceAll('-', ' ')), recoveryKeyBytes(r))
  assert.throws(() => recoveryKeyBytes('short'))
  assert.throws(() => assertKdf({ name: 'argon2id', memoryKiB: 8, iterations: 1, parallelism: 1 }))
})

test('.env parsing covers quotes, comments, multi-line and export', () => {
  const pairs = parseDotenv(
    ['# Payments', 'STRIPE_KEY=sk_test_1 # inline', 'export A="two words"', "B='it is $literal #not a comment'", 'C="line1\\nline2"', 'PEM="-----BEGIN', 'abc', '-----END"', 'EMPTY=', 'HASH=abc#def', 'URL=https://x.io/?a=1&b=2', '#OFF=1', 'A=again'].join('\r\n'),
  )
  const get = (k: string) => pairs.find((p) => p.key === k)?.value
  assert.equal(pairs[0]!.note, 'Payments')
  assert.equal(get('STRIPE_KEY'), 'sk_test_1')
  assert.equal(get('A'), 'again')
  assert.equal(get('B'), 'it is $literal #not a comment')
  assert.equal(get('C'), 'line1\nline2')
  assert.equal(get('PEM'), '-----BEGIN\nabc\n-----END')
  assert.equal(get('EMPTY'), '')
  assert.equal(get('HASH'), 'abc#def')
  assert.equal(get('URL'), 'https://x.io/?a=1&b=2')
  assert.equal(get('OFF'), undefined)
})

const ODD = ['', 'plain', 'with space', `it's`, `both ' and "`, 'a\nb', `a\nb'c`, '$HOME', 'back\\slash', `back\\sl'ash\\n`, '#hash', ' padded ', 'base64==', '{"json":"yes"}', 'tab\there', '`tick`', 'C:\\new\\temp', 'C:\\app\\', `C:\\it's`, '~/keys', 'https://x.dev/?a=1&b=2', `it's $HOME`, `'$(echo RAN)`, "'`echo RAN`", `"\nB='`, `a'\\"\nB=x`, '"', "'", '\\', `{"a":"it's"}`, 'x\\"', '-----BEGIN X-----\nab\n-----END X-----']

test('.env values survive a round trip', () => {
  const pairs = ODD.map((value, i) => ({ key: `K${i}`, value }))
  assert.deepEqual(parseDotenv(formatDotenv(pairs, 'Header line')), pairs)
})

test('a shell that loads a .env file gets the values, and runs nothing in them', { skip: process.platform === 'win32' }, () => {
  // Only what has both a single quote and a new line reads differently there.
  const pairs = ODD.filter((x) => !(x.includes("'") && x.includes('\n'))).map((value, i) => ({ key: `K${i}`, value }))
  const script = `${formatDotenv(pairs)}\nfor i in $(seq 0 ${pairs.length - 1}); do eval "printf '%s\\0' \\"\\$K$i\\""; done`
  assert.deepEqual(execFileSync('sh', ['-c', script], { encoding: 'utf8' }).split('\0').slice(0, -1), pairs.map((p) => p.value))
})

test('Node reads the same from a .env file, apart from escaped characters', () => {
  const pairs = ODD.filter((x) => !(x.includes("'") && /["$`\\]/.test(x)) && !/\\$/.test(x)).map((value, i) => ({ key: `K${i}`, value }))
  assert.deepEqual({ ...parseEnv(formatDotenv(pairs)) }, Object.fromEntries(pairs.map((p) => [p.key, p.value])))
})

test('any mix of quotes, hashes and backslashes comes back as it was', () => {
  let seed = 7
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const parts = ['"', "'", '\\', '#', '$', '`', ' ', '{', '}', ':', ',', '=', 'a', 'B', '1', '\n', '\t', '\\"#', '"#']
  const pairs = Array.from({ length: 20000 }, (_, i) => ({ key: `K${i}`, value: Array.from({ length: random(9) }, () => parts[random(parts.length)]).join('') }))
  const back = parseDotenv(formatDotenv(pairs))
  assert.equal(back.length, pairs.length)
  assert.deepEqual(back.filter((p, i) => p.value !== pairs[i]!.value), [])
  // Written by hand, with the quotes escaped, as JSON usually is.
  const json = JSON.stringify({ name: 'Shop', color: '#fff', sizes: ['a', '#b'] })
  const text = `THEME="${json.replaceAll('"', '\\"')}"  # mine\nPASS="ab\\"#cd99"\nNEXT=1\n`
  assert.deepEqual(parseDotenv(text).map((p) => p.value), [json, 'ab"#cd99', '1'])
  assert.deepEqual(parseDotenv(updateDotenv(text, [{ key: 'THEME', value: '{}' }]).text).map((p) => p.value), ['{}', 'ab"#cd99', '1'])
  assert.ok(wasCut('ab\\', 'ab"#cd99') && !wasCut('ab\\', 'other') && !wasCut('C:\\app\\', 'C:\\app\\') && !wasCut('ab', 'ab"#cd99'))
})

test('.env files with odd quotes lose no variable', () => {
  const read = (text: string) => Object.fromEntries(parseDotenv(text).map((p) => [p.key, p.value]))
  assert.deepEqual(read('DIR="C:\\app\\"\nNEXT=1\nPASS="p"\nLAST=2'), { DIR: 'C:\\app\\', NEXT: '1', PASS: 'p', LAST: '2' })
  assert.deepEqual(read('P="C:\\temp\\new"\n2FA_SECRET=abc'), { P: 'C:\\temp\\new', '2FA_SECRET': 'abc' })
  assert.deepEqual(read("A='x\nB='y'\nC=3"), { A: "'x", B: 'y', C: '3' })
  assert.deepEqual(read('A="x\nB=2\nC="y"'), { A: '"x', B: '2', C: 'y' })
  assert.deepEqual(read('A="abc" # c\nB="a\\$b"\nJ="{\n  \\"k\\": 1\n}"'), { A: 'abc', B: 'a$b', J: '{\n  "k": 1\n}' })
  const t = performance.now()
  for (const x of ['\\" ', '\\"#', '" ']) parseDotenv(`A="${x.repeat(200000)}\nB=1`)
  assert.ok(performance.now() - t < 5000)
})

test('a variable that points at another one still does after writing', () => {
  const text = 'APP_NAME="Acme Shop"\nMAIL_FROM_NAME="${APP_NAME}"\nPRICE=\'${unknown} $5\'\n'
  const out = formatDotenv(parseDotenv(text))
  assert.match(out, /^MAIL_FROM_NAME="\$\{APP_NAME\}"$/m)
  assert.match(out, /^PRICE='\$\{unknown\} \$5'$/m)
  assert.ok(formatDotenv([{ key: 'A', value: 'x' }, { key: 'B', value: '${A} $(id) `id`' }]).includes('B="${A} \\$(id) \\`id\\`"'))
})

test('keys map to providers', () => {
  const id = (k: string) => providerForKey(k)?.id
  assert.equal(id('NEXT_PUBLIC_SUPABASE_URL'), 'supabase')
  assert.equal(id('R2_SECRET'), 'cloudflare-r2')
  assert.equal(id('TURNSTILE_SECRET_KEY'), 'cloudflare-turnstile')
  assert.equal(id('DO_SPACES_KEY'), 'digitalocean')
  assert.equal(id('GEMINI_API_KEY'), 'gemini')
  for (const [key, want] of Object.entries({
    AZURE_OPENAI_API_KEY: 'azure', OPENAI_API_KEY: 'openai', GROQ_API_KEY: 'groq', XAI_API_KEY: 'xai', X_BEARER_TOKEN: 'x', SQUARESPACE_TOKEN: 'squarespace', SQUARE_ACCESS_TOKEN: 'square', NPM_TOKEN: 'npm',
    CONVERTKIT_API_KEY: 'kit', CONVEX_DEPLOYMENT: 'convex', VAULT_TOKEN: 'vault', HCAPTCHA_SECRET: 'hcaptcha', WHATSAPP_TOKEN: 'whatsapp', NEW_RELIC_LICENSE_KEY: 'new-relic', DOCKER_PASSWORD: 'docker-hub', N8N_HOST: 'n8n',
    STRIPEKEY: 'stripe', MONGODB_URI: 'mongodb', MONGO_URL: 'mongodb', POSTGRESQL_URL: 'postgresql', MYSQLHOST: 'mysql', MEILISEARCH_HOST: 'meilisearch', ANDROID_KEYSTORE_PASSWORD: 'google-play', GOOGLE_API_KEY: 'google-cloud', SENTRYDSN: 'sentry', S3_BUCKET: 'aws',
    RESEND_API_KEY: 'resend', RESEND_KEY: 'resend', META_APP_SECRET: 'meta', NEXT_PUBLIC_META_PIXEL_ID: 'meta', CIRCLECI_TOKEN: 'circleci', CIRCLE_TOKEN: 'circleci', VITE_TIKTOK_PIXEL: 'tiktok', SLACK_BOT_TOKEN: 'slack', COCKROACHDB_URL: 'cockroachdb', DATABASE_POSTGRES_URL: 'postgresql',
  })) assert.equal(id(key), want, key)
  for (const key of ['MAX_API_CALLS', 'VAULT_NAME', 'TRIGGER_DELAY', 'SEGMENT_SIZE', 'DAILY_LIMIT', 'PROBABLY_ON', 'DOCKER_HOST', 'CIRCLE_RADIUS', 'KIT_NAME', 'UNITY_SCALE', 'TEMPORAL_BLUR', 'NEXT_PUBLIC_META_TITLE', 'X_API_KEY', 'TIKTOKEN_CACHE_DIR', 'VISIONOS_TARGET', 'TAXI_API_KEY', 'CIRCLE_API_KEY', 'MAX_NOTIONAL', 'OTP_RESEND_DELAY', 'REDISTRIBUTE', 'GROQUETTE_ID']) assert.equal(id(key), undefined, key)
  assert.equal(id('GOOGLE_SITE_VERIFICATION'), 'google-search-console')
  assert.deepEqual(['NEXT_PUBLIC_GA_ID', 'GA4_ID', 'VITE_MEASUREMENT_ID', 'NEXT_PUBLIC_GTM_ID', 'ADSENSE_CLIENT', 'GAP_SIZE', 'CLARITY_LEVEL'].map(id), ['google-analytics', 'google-analytics', 'google-analytics', 'google-tag-manager', 'google-adsense', undefined, undefined])
  assert.equal(id('APP_NAME'), undefined)
  assert.equal(looksSensitive('STRIPE_SECRET_KEY'), true)
  assert.equal(looksSensitive('SUPABASE_ANON_KEY'), false)
})

test('more services are known by the names of their keys, and words that only look like them are not', () => {
  const wanted = {
    openrouter: 'OPEN_ROUTER_API_KEY', openai: 'OPEN_AI_KEY', recaptcha: 'RECAPTCHA_SECRET_KEY NEXT_PUBLIC_RECAPTCHA_SITE_KEY GOOGLE_RECAPTCHA_KEY NOCAPTCHA_SECRET', gmail: 'GMAIL_APP_PASSWORD',
    opensearch: 'OPENSEARCH_HOST', 'laravel-reverb': 'REVERB_APP_KEY VITE_REVERB_APP_KEY', 'laravel-nightwatch': 'NIGHTWATCH_TOKEN', 'laravel-forge': 'FORGE_SERVER_ID', maxmind: 'MAXMIND_LICENSE_KEY GEOLITE2_KEY',
    zai: 'ZHIPUAI_API_KEY ZAI_API_KEY', moonshot: 'MOONSHOT_API_KEY KIMI_API_KEY', qwen: 'DASHSCOPE_API_KEY', modal: 'MODAL_TOKEN_ID', vapi: 'VAPI_API_KEY', exa: 'EXA_API_KEY', serpapi: 'SERPAPI_KEY SERP_API_KEY', serper: 'SERPER_API_KEY',
    'incident-io': 'INCIDENT_IO_KEY INCIDENTIO_KEY', 'oh-dear': 'OH_DEAR_API_TOKEN OHDEAR_KEY', 'customer-io': 'CUSTOMERIO_SITE_ID CUSTOMER_IO_KEY', openweather: 'OPENWEATHERMAP_API_KEY OPEN_WEATHER_KEY',
    reown: 'WALLETCONNECT_PROJECT_ID NEXT_PUBLIC_WALLET_CONNECT_ID', flutterwave: 'FLW_SECRET_KEY', getstream: 'STREAM_API_SECRET', twitch: 'TWITCH_STREAM_KEY', cloudflare: 'CLOUDFLARE_STREAM_TOKEN',
    atlassian: 'JIRA_API_TOKEN', surrealdb: 'SURREAL_URL SURREALDB_PASS', neo4j: 'NEO4J_URI', wise: 'WISE_API_KEY', bird: 'MESSAGEBIRD_ACCESS_KEY', vero: 'VERO_WEBHOOK_TOKEN', aws: 'CLOUDFRONT_KEY_PAIR_ID', 'google-cloud': 'GOOGLE_ADMIN_CLIENT_SECRET GOOGLE_KEY',
  }
  for (const [id, keys] of Object.entries(wanted)) for (const key of keys.split(' ')) assert.equal(providerForKey(key)?.id, id, key)
  const others = 'STREAM_URL WISE_MODE MODAL_WIDTH ZOOM_LEVEL GHOST_MODE MINIMAX_DEPTH SNOWFLAKE_EPOCH SNOWFLAKE_WORKER_ID HEXA_KEY MONDAY_HOURS MAKE_API_CALLS MAKE_FLAGS VAPID_PUBLIC_KEY FORGE_CLIENT_ID OPEN_AIR CUSTOMER_ID CUSTOMER_IOS INCIDENT_ID BIRD_NAME COURIER_NAME SURREALIST'
  for (const key of others.split(' ')) assert.equal(providerForKey(key), undefined, key)
})

test('the tools that apps are built with are services too, and ordinary words are not', () => {
  const wanted = {
    lovable: 'LOVABLE_API_KEY', v0: 'V0_API_KEY', cursor: 'CURSOR_API_KEY', base44: 'BASE44_APP_ID', braintrust: 'BRAINTRUST_API_KEY', llamaindex: 'LLAMA_CLOUD_API_KEY', 'black-forest-labs': 'BFL_API_KEY', luma: 'LUMA_API_KEY LUMAAI_API_KEY',
    'brave-search': 'BRAVE_API_KEY BRAVE_SEARCH_API_KEY', influxdb: 'INFLUX_TOKEN INFLUXDB_URL', timescale: 'TIMESCALE_URL', 'dodo-payments': 'DODO_PAYMENTS_API_KEY', creem: 'CREEM_API_KEY', 'stack-auth': 'NEXT_PUBLIC_STACK_PROJECT_ID STACK_SECRET_SERVER_KEY',
    branch: 'BRANCH_KEY BRANCH_IO_SECRET', line: 'LINE_CHANNEL_SECRET', here: 'HERE_API_KEY', '1password': 'OP_SERVICE_ACCOUNT_TOKEN', bitwarden: 'BWS_ACCESS_TOKEN', 'unity-cloud': 'UNITY_LICENSE', deepl: 'DEEPL_AUTH_KEY', 'google-sheets': 'GOOGLE_SHEET_ID GOOGLE_SHEETS_CLIENT_EMAIL',
    svix: 'SVIX_AUTH_TOKEN', woocommerce: 'WOOCOMMERCE_KEY', sonar: 'SONAR_TOKEN', roblox: 'ROBLOX_API_KEY', perplexity: 'PERPLEXITY_API_KEY', openai: 'OPENAI_API_KEY',
  }
  for (const [id, keys] of Object.entries(wanted)) for (const key of keys.split(' ')) assert.equal(providerForKey(key)?.id, id, key)
  const others = 'BRANCH_NAME GIT_BRANCH LINE_HEIGHT LINE_LENGTH MATRIX_SIZE MEDIUM_BREAKPOINT HERE_DOC PARALLEL_JOBS DEPOT_NAME STACK_TRACE STACK_SIZE ELECTRIC_BLUE GLIDE_PATH BUBBLE_SORT EPIC_ID README_PATH WARP_SPEED AUTUMN_SALE ORBIT_ID CURSOR_SIZE CHROMA_KEYING SONAR_RANGE'
  for (const key of others.split(' ')) assert.equal(providerForKey(key), undefined, key)
  const server = (name: string) => providerOfServer({ name })?.id
  assert.deepEqual([server('line-counter'), server('read-here'), server('line'), server('sonar'), server('brave-search'), server('linear-server')], [undefined, undefined, 'line', 'sonar', 'brave-search', 'linear'])
})

test('every service is listed once and links to a real address', () => {
  assert.equal(new Set(PROVIDERS.map((p) => p.id)).size, PROVIDERS.length)
  assert.equal(new Set(PROVIDERS.map((p) => p.name)).size, PROVIDERS.length)
  for (const p of PROVIDERS) if (p.dashboard) assert.match(p.dashboard, /^https:\/\/[\w.-]+\.[a-z]+(\/|$)/, p.id)
})

test('frameworks are found in project files of many languages', () => {
  const find = (file: string, text: string, has: string[] = []) => findFrameworks(packagesIn(file, text), (f) => has.includes(f))
  assert.deepEqual(find('requirements.txt', '# web\nDjango>=5.1\nopenai==1.2\n-r other.txt', ['requirements.txt']), ['Django', 'Python'])
  assert.deepEqual(find('pyproject.toml', '[project]\nname = "x"\ndependencies = [\n  "fastapi[standard]>=0.1",\n  "stripe"\n]', ['pyproject.toml']), ['FastAPI', 'Python'])
  assert.deepEqual(find('Gemfile', "source 'https://rubygems.org'\ngem 'rails', '~> 8.0'", ['Gemfile']), ['Rails'])
  assert.deepEqual(find('go.mod', 'module x\n\ngo 1.24\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n)', ['go.mod']), ['Gin', 'Go'])
  assert.deepEqual(find('Cargo.toml', '[package]\nname = "bevy"\n\n[dependencies]\naxum = "0.8"', ['Cargo.toml']), ['Axum', 'Rust'])
  assert.deepEqual(find('pubspec.yaml', 'name: x\ndependencies:\n  flutter:\n    sdk: flutter'), ['Flutter'])
  assert.deepEqual(find('build.gradle.kts', 'plugins { id("org.springframework.boot") version "3.4.0" }'), ['Spring Boot'])
  assert.deepEqual(findFrameworks(['next', 'react', 'react-dom', 'typescript'], () => false), ['Next.js', 'TypeScript'], 'Next.js already says React')
  // By the ending of a file, and by the language most files are in when nothing else is known.
  const by = (...paths: string[]) => findFrameworks([], () => false, paths)
  assert.deepEqual(by('src/Shop.csproj', 'src/Program.cs'), ['.NET'])
  assert.deepEqual(by('main.tf', 'run.py', 'tool.py', 'x.js'), ['Python', 'Terraform'])
  assert.deepEqual(by('index.html', 'about.html', 'site.js'), ['JavaScript', 'HTML'])
  assert.deepEqual(by('index.html', 'style.css'), ['HTML'])
  assert.deepEqual(by('readme.md'), [])
  assert.deepEqual(findFrameworks(['expo', 'react-native', 'react'], (f) => ['project.pbxproj', 'build.gradle.kts', 'Gemfile'].includes(f)), ['Expo'], 'the folders for the phones are part of it')
  for (const [name, want] of [['paddlepaddle', undefined], ['paddleocr', undefined], ['paddle-python-sdk', 'paddle'], ['@paddle/paddle-js', 'paddle'], ['laravel/cashier-paddle', 'paddle']]) assert.equal(providerForPackage(name!)?.id, want, name)
  const t = performance.now()
  for (const [file, text] of [['requirements.txt', '\n'.repeat(1e6)], ['pyproject.toml', `"a${'['.repeat(1e6)}`], ['pyproject.toml', '"a[\n'.repeat(3e5)], ['Gemfile', ' '.repeat(1e6)], ['go.mod', ' \n'.repeat(5e5)], ['pom.xml', '<groupId>'.repeat(1e5)], ['Cargo.toml', `[${'a-'.repeat(5e5)}`]]) packagesIn(file!, text!)
  assert.ok(performance.now() - t < 8000, `${performance.now() - t} ms`)
  assert.ok(packagesIn('requirements.txt', 'boto3').some((n) => providerForPackage(n.replace(/^py:/, ''))?.id === 'aws'))
})

test('urls are cleaned before they are stored or linked', () => {
  assert.equal(repoUrl('git@github.com:me/app.git'), 'https://github.com/me/app')
  assert.equal(repoUrl('https://user:ghp_secret@github.com/me/app.git'), 'https://github.com/me/app')
  assert.equal(safeUrl('javascript:alert(1)'), undefined)
  assert.equal(safeUrl('data:text/html,x'), undefined)
  assert.equal(safeUrl('example.com/x'), 'https://example.com/x')
  assert.equal(safeUrl('localhost:3000'), 'https://localhost:3000/')
})

test('costs are converted, split between apps, and never guessed', () => {
  const d = toData([
    rec({ id: 'a', kind: 'app', name: 'A', slug: 'a', status: 'live' }),
    rec({ id: 'b', kind: 'app', name: 'B', slug: 'b', status: 'live' }),
    rec({ id: 's1', kind: 'service', name: 'Shared', provider: 'x', category: 'hosting', appIds: ['a', 'b'], cost: { amount: 20, currency: 'USD', interval: 'month' } }),
    rec({ id: 's2', kind: 'service', name: 'Once', provider: 'x', category: 'store', appIds: ['a'], cost: { amount: 25, currency: 'USD', interval: 'once' } }),
    rec({ id: 's3', kind: 'service', name: 'Euro', provider: 'x', category: 'email', appIds: ['a'], cost: { amount: 10, currency: 'EUR', interval: 'month' } }),
    rec({ id: 's4', kind: 'service', name: 'Pound', provider: 'x', category: 'email', appIds: [], cost: { amount: 5, currency: 'GBP', interval: 'month' } }),
    rec({ id: 'd1', kind: 'domain', name: 'a.com', appIds: ['a'], cost: { amount: 12, currency: 'USD', interval: 'year' } }),
    rec({ id: 'settings', kind: 'settings', currency: 'USD', rates: { EUR: 1.1 } }),
  ])
  const r = costReport(d)
  assert.equal(r.monthly, 32)
  assert.deepEqual(r.byApp.map((x) => [x.name, x.monthly]), [['A', 22], ['B', 10]])
  assert.deepEqual(r.missingRates, ['GBP'])
  assert.ok(findIssues(d).some((i) => i.title.startsWith('Paying for Pound')))
})

test('issues flag expiring domains, key drift and reused keys', () => {
  const now = Date.parse('2027-01-01T12:00:00')
  const secret = (id: string, appId: string, environmentId: string, key: string, fp?: string) => rec({ id, kind: 'secret', appId, environmentId, key, fp, order: 1, changedAt: now })
  const d = toData([
    rec({ id: 'a', kind: 'app', name: 'A', slug: 'a', status: 'live', repos: [{ url: 'https://x' }] }),
    rec({ id: 'b', kind: 'app', name: 'B', slug: 'b', status: 'live' }),
    rec({ id: 'l', kind: 'environment', appId: 'a', name: 'local', type: 'local' }),
    rec({ id: 'p', kind: 'environment', appId: 'a', name: 'production', type: 'production' }),
    secret('1', 'a', 'l', 'STRIPE_SECRET', 'same'), secret('2', 'a', 'l', 'RESEND_API_KEY'), secret('3', 'a', 'p', 'STRIPE_SECRET'), secret('4', 'b', 'q', 'STRIPE_SECRET', 'same'),
    rec({ id: 'd', kind: 'domain', name: 'a.com', appIds: ['a'], expiresOn: '2027-01-10' }),
    rec({ id: 'e', kind: 'domain', name: 'b.com', appIds: ['a'], expiresOn: '2027-01-10', autoRenew: true }),
  ])
  const titles = findIssues(d, now).map((i) => i.title)
  assert.deepEqual(titles, ['a.com expires in 9 days', 'A: 1 key is in local but not production', 'B has no repository', 'STRIPE_SECRET is the same value in 2 apps'])
})

test('the diagram links domains, environments and services', () => {
  const d = toData([
    rec({ id: 'a', kind: 'app', name: 'A', slug: 'a', status: 'live', repos: [{ url: 'https://github.com/me/a' }] }),
    rec({ id: 'p', kind: 'environment', appId: 'a', name: 'production', type: 'production', hostId: 'h' }),
    rec({ id: 'h', kind: 'service', name: 'Vercel', provider: 'vercel', category: 'hosting', appIds: ['a'] }),
    rec({ id: 's', kind: 'service', name: 'Say "hi"', provider: 'stripe', category: 'payments', appIds: ['a'], cost: { amount: 5, currency: 'USD', interval: 'month' } }),
    rec({ id: 'k', kind: 'secret', appId: 'a', environmentId: 'p', key: 'STRIPE_KEY', serviceId: 's', order: 1, changedAt: 0 }),
    rec({ id: 'd', kind: 'domain', name: 'a.com', appIds: ['a'] }),
  ])
  const g = appGraph(d, d.apps[0]!)
  assert.deepEqual(g.edges.map((e) => e.id).sort(), ['d>p', 'p>h', 'p>s', 'repo:https://github.com/me/a>p'])
  const m = toMermaid(g)
  assert.match(m, /^flowchart LR/)
  assert.match(m, /Say #quot;hi#quot;/)
})

test('what somebody drew on the map stays with its boxes', () => {
  const [one, two] = ['https://github.com/me/one', 'https://github.com/me/two'].map((url) => ({ url }))
  const app = { id: 'a', kind: 'app', name: 'A', slug: 'a', status: 'live', repos: [one!, two!] }
  const rest = [rec({ id: 'p', kind: 'environment', appId: 'a', name: 'production', type: 'production' }), rec({ id: 's', kind: 'service', name: 'Mail', provider: 'resend', category: 'email', appIds: ['a'] })]
  const graph = (more: object) => {
    const d = toData([rec({ ...app, ...more }), ...rest])
    return { ...appGraph(d, d.apps[0]!), drawn: drawn(d.apps[0]!) }
  }
  assert.deepEqual(graph({}).edges.find((e) => e.to === 's')?.dashed, true)
  // Drawn over a guess, and saved twice by an older version.
  const over = graph({ connections: [{ from: 'p', to: 's' }, { from: 'p', to: 's' }] })
  assert.deepEqual(over.edges.filter((e) => e.to === 's').map((e) => [e.dashed, e.custom]), [[undefined, true]])
  assert.equal(over.drawn.length, 1)
  // Saved with numbers, and then with addresses, so that the first one can go.
  const old = { layout: { 'repo:1': { x: 5, y: 6 }, p: { x: 1, y: 2 } }, connections: [{ from: 'repo:1', to: 's', label: 'sends' }] }
  const before = graph(old)
  assert.deepEqual(before.nodes.filter((n) => n.type === 'repo').map((n) => [n.title, n.x]), [['one', 0], ['two', 5]])
  assert.deepEqual(before.drawn, [{ from: `repo:${two!.url}`, to: 's', label: 'sends' }])
  const after = graph({ repos: [two!], connections: before.drawn, layout: { [`repo:${two!.url}`]: { x: 5, y: 6 } } })
  assert.deepEqual(after.nodes.filter((n) => n.type === 'repo').map((n) => [n.title, n.x]), [['two', 5]])
  assert.equal(after.edges.filter((e) => e.custom).length, 1)
  assert.equal(graph({ repos: [one!, one!] }).nodes.filter((n) => n.type === 'repo').length, 1)
})

test('a payment is not shown before the date that was typed in', () => {
  const service = (id: string, interval: string, renewsOn: string) => rec({ id, kind: 'service', name: id, provider: 'x', category: 'other', appIds: [], cost: { amount: 5, currency: 'USD', interval }, renewsOn })
  const d = toData([service('monthly', 'month', '2027-03-31'), service('yearly', 'year', '2027-05-10'), service('old', 'month', '2026-06-15')])
  const dates = (id: string) => datesBetween(d, '2026-12-01', '2027-06-30').filter((e) => e.id === id).map((e) => e.date)
  assert.deepEqual(dates('monthly'), ['2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30'])
  assert.deepEqual(dates('yearly'), ['2027-05-10'])
  assert.equal(dates('old').length, 7)
})

test('the year ahead puts yearly prices in the month they renew', () => {
  const now = Date.parse('2027-11-15T12:00:00Z')
  const service = (id: string, cost: object, renewsOn?: string) => rec({ id, kind: 'service', name: id, provider: 'x', category: 'other', appIds: [], cost, renewsOn })
  const { months, undated } = yearAhead(toData([
    service('monthly', { amount: 10, currency: 'USD', interval: 'month' }),
    service('soon', { amount: 99, currency: 'USD', interval: 'year' }, '2028-02-03'),
    service('past', { amount: 50, currency: 'USD', interval: 'year' }, '2026-10-20'),
    service('nodate', { amount: 30, currency: 'USD', interval: 'year' }),
    service('once', { amount: 25, currency: 'USD', interval: 'once' }, '2027-12-01'),
    rec({ id: 'paid', kind: 'domain', name: 'paid.dev', appIds: [], cost: { amount: 40, currency: 'USD', interval: 'year' }, expiresOn: '2031-02-01' }),
  ]), now)
  assert.deepEqual([months.length, months[0]!.month, months[11]!.month], [12, '2027-11', '2028-10'])
  assert.equal(months.find((m) => m.month === '2028-02')!.total, 109)
  assert.equal(months.find((m) => m.month === '2028-10')!.total, 60)
  assert.equal(months.reduce((n, m) => n + m.total, 0), 269)
  assert.deepEqual(undated, ['nodate'])
  // The month of this computer, also in the last hours of it.
  for (const [t, month] of [['2027-01-31T23:30:00', '2027-01'], ['2027-02-01T00:30:00', '2027-02']]) assert.equal(yearAhead(toData([]), Date.parse(t!)).months[0]!.month, month)
})

test('the keys are still the ones version 0.4 made, so its vaults open', async () => {
  const seed = new Uint8Array(32).fill(7)
  const made = await splitSecret(seed, 'password')
  assert.equal(made.auth, 'EoQ5GZsSkkvJ13tnzm0YV6TE6UY84b3WWEgZKbYkxCM')
  assert.equal(toB64(made.wrapKey), 'wGaGJOvhof8lJN6ipX8FL2xXfqtoNGUVt6zVd89qnbA')
  assert.equal(await fingerprint(seed, 'sk_test'), 'g0gXq7Eof_KeAQLh')
  assert.equal(fromUtf8(await new Box(seed).openBytes(fromB64('Mlc2vTYwa8ogYuLCrjgW3M5Fs1G7ykwGolqCb7fn6Tvq'), 'x')), 'hello')
})

test('an easy master password is refused, a few random words are not', () => {
  // Put together here, so that no line looks like somebody's real password to a scanner.
  const easy = [['short'], ['pass', 'word', '1234'], ['P@ss', 'w0rd', '123456'], ['a'.repeat(15)], ['abc'.repeat(5)], ['demo '.repeat(3)], ['123456', '789012'], ['qwerty', 'uiop', '12345'], ['Vibe', 'hangar', '2026'], ['zyxwvut', 'srqponm'], ['welcome', '-admin-', '1234']]
  for (const parts of easy) assert.ok(passwordProblem(parts.join('')), parts.join(''))
  assert.ok(passwordProblem(['ana', 'souza', '1990!'].join(''), ['ana', 'souza']), 'made from the name of its owner')
  const mixed = Array.from({ length: 12 }, (_, i) => String.fromCharCode(35 + ((i * 37) % 80))).join('')
  for (const words of ['correct horse battery staple', 'a long enough password', 'ana has a long password', 'pão de queijo azul', mixed]) assert.equal(passwordProblem(words), null, words)
})

test('a comment that holds a value never becomes a readable note', () => {
  const mixed = 'a1B2c3D4'.repeat(3)
  for (const x of ['KEY=abc', 'export KEY = abc', 'old: STRIPE_KEY: abc', `use postgres://me:${'pw'}@host/db`, `old one ${mixed}`, `https://hooks.example.com/services/${mixed}`, `token "${mixed}"`, `before March: ${'PASSWORD'}=Winter!`, `staging ${'db_password'}=hunter2`, 'password: hunter2', 'the old token was abc']) assert.ok(holdsValue(x), x)
  for (const x of ['Payments', 'Note: ask Ana for this', 'From https://dashboard.stripe.com/test/apikeys', 'Get it at https://example.com/docs/getting-started-with-version-2', 'The default = 5 is fine', 'Token: get it at the dashboard', 'Opens https://x.example/?a=b', 'The key for payments', 'This was the main token of Ana', 'KEY=', 'Internationalization settings', '']) assert.ok(!holdsValue(x), x)
  const hard = 'A_'.repeat(900)
  const t = performance.now()
  for (let i = 0; i < 50; i++) holdsValue(hard)
  parseDotenv(`K=-----BEGIN ${'-----BEGIN '.repeat(20000)}`)
  assert.ok(performance.now() - t < 3000)
})

test('names without letters from a to z are not taken for each other', () => {
  const app = (id: string, name: string, slug: string, repo?: string) => ({ id, rev: 1, updatedAt: 0, hasSecret: false, kind: 'app', name, slug, status: 'live', repos: repo ? [{ url: repo }] : [] }) as Rec<App>
  const d = toData([app('1', 'アプリ', 'app'), app('2', 'api', 'api', 'https://github.com/ana/api')])
  assert.equal(findApp(d, 'アプリ')?.id, '1')
  assert.equal(findApp(d, 'проект'), undefined)
  assert.equal(findApp(d, 'API')?.id, '2')
  const c = { kind: 'connection', provider: 'github', name: 'G', projects: {} } as Connection
  const match = (name: string, repo?: string) => appFor(d, c, { id: name, name, repo })?.id
  assert.deepEqual([match('проект'), match('api', 'https://github.com/ben/api'), match('api', 'https://github.com/ana/api'), match('api')], [undefined, undefined, '2', '2'])
})

test('amounts are read the way people write them', () => {
  const same: [string, number | null][] = [['1,299.00', 1299], ['1.299,00', 1299], ['1,299', 1299], ['12,500,000', 12500000], ['1 299,5', 1299.5], ["1'299.50", 1299.5], ['9,50', 9.5], ['9.50', 9.5], ['.5', 0.5], ['0,299', 0.299], ['1.299', 1.299], ['20', 20], ['0', 0], ['', null], ['.', null], ['abc', null], ['1,2,3', null], ['1.2.3', null], ['1,29.00', null], ['-5', null]]
  for (const [text, want] of same) assert.equal(readAmount(text), want, text)
  assert.equal(readAmount('1,085', true), 1.085)
  assert.equal(readAmount('156,3', true), 156.3)
})

test('another main currency keeps the rates when they can be worked out', () => {
  const s = { kind: 'settings' as const, currency: 'USD', rates: { EUR: 1.25, GBP: 1.5 } }
  assert.deepEqual(changeCurrency(s, 'EUR'), { currency: 'EUR', rates: { GBP: 1.2, USD: 0.8 } })
  assert.deepEqual(changeCurrency(s, 'USD'), { currency: 'USD', rates: s.rates })
  assert.deepEqual(changeCurrency(s, 'JPY'), { currency: 'JPY', rates: {} })
})

test('days are counted from the day it is here', () => {
  const at = (h: number) => new Date(2027, 2, 10, h, 30).getTime()
  for (const h of [0, 3, 12, 20, 23]) assert.deepEqual(['2027-03-09', '2027-03-10', '2027-03-11', '2027-04-10'].map((d) => daysUntil(d, at(h))), [-1, 0, 1, 31], `${h}:30`)
  for (const tz of ['Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata']) {
    const code = `import { daysUntil } from './shared/report.ts'; const t = (h) => new Date(2027, 2, 10, h, 30).getTime(); console.log([0, 9, 23].map((h) => daysUntil('2027-03-11', t(h))).join())`
    assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }).trim(), '1,1,1', tz)
  }
})

test('a folder is opened by a link, and only a plain folder on this computer', () => {
  assert.equal(openLink('vscode', '/Users/ana/my apps/shop#1'), 'vscode://file/Users/ana/my%20apps/shop%231/')
  assert.equal(openLink('cursor', 'C:\\Users\\ana\\shop\\'), 'cursor://file/C:/Users/ana/shop/')
  assert.equal(openLink('claude', '/Users/ana/a&q=run this'), 'claude-cli://open?cwd=%2FUsers%2Fana%2Fa%26q%3Drun%20this')
  // Another computer, a way out, no full path, and letters that nobody can see.
  for (const bad of ['//evil.example/share', '\\\\evil.example\\share', '/\\evil.example/share', 'C:\\\\x', '/Users/ana/../bo', 'shop', '~/shop', '', '/a\u202eb', '/a\nb'])
    for (const id of Object.keys(EDITORS) as Editor[]) assert.equal(openLink(id, bad), undefined, bad)
})

test('services are known by the names of their variables, and an ordinary word is not taken for one', () => {
  for (const [key, id] of Object.entries({
    TIGRIS_BUCKET: 'tigris', DOKPLOY_API_KEY: 'dokploy', WP_ENGINE_API_USER: 'wp-engine', ARCJET_KEY: 'arcjet', UNKEY_ROOT_KEY: 'unkey', HATCHET_CLIENT_TOKEN: 'hatchet', BASETEN_API_KEY: 'baseten', RETELL_API_KEY: 'retell',
    AI_GATEWAY_API_KEY: 'vercel', CONTEXT7_API_KEY: 'context7', HONEYCOMB_API_KEY: 'honeycomb', NEXT_PUBLIC_FLARE_KEY: 'flare', NEXT_PUBLIC_LOGROCKET_APP_ID: 'logrocket', DUB_API_KEY: 'dub', TELNYX_API_KEY: 'telnyx', PLIVO_AUTH_ID: 'plivo',
    SENDBIRD_APP_ID: 'sendbird', DAILY_API_KEY: 'daily', HMS_ACCESS_KEY: '100ms', IMGIX_DOMAIN: 'imgix', UPLOADCARE_PUBLIC_KEY: 'uploadcare', PRISMIC_ACCESS_TOKEN: 'prismic', SALESFORCE_CLIENT_ID: 'salesforce', ATTIO_API_KEY: 'attio',
    NANGO_SECRET_KEY: 'nango', X_RAPIDAPI_KEY: 'rapidapi', COINGECKO_API_KEY: 'coingecko', HELIUS_API_KEY: 'helius', QUICKNODE_ENDPOINT: 'quicknode', ETHERSCAN_API_KEY: 'etherscan', WHOP_API_KEY: 'whop', EASYPOST_API_KEY: 'easypost', LOB_API_KEY: 'lob',
  })) assert.equal(providerForKey(key)?.id, id, key)
  for (const key of ['SOCKET_URL', 'KERNEL_VERSION', 'DAILY_LIMIT', 'PASS_PHRASE', 'PHRASE_LENGTH', 'LAMBDA_TIMEOUT', 'PERSONA_NAME', 'ARCADE_MODE', 'STACK_NAME', 'LOB', 'VAST_TAG_URL', 'RESTATE_ON_BOOT', 'TALLY_COUNT', 'FLARE_COLOR', 'GLOB_PATTERN']) assert.equal(providerForKey(key), undefined, key)
  assert.equal(providerForPackage('@arcjet/next')?.id, 'arcjet')
  assert.equal(providerOfServer({ name: 'web-socket-tools' }), undefined)
  assert.equal(providerOfServer({ name: 'honeycomb' })?.id, 'honeycomb')
})

test('which of two versions is newer', () => {
  for (const [a, b] of [['0.7.131', '0.7.130'], ['0.8.0', '0.7.999'], ['1.0.0', '0.9.9'], ['0.7.100', '0.7.99']] as const) assert.deepEqual([isNewer(a, b), isNewer(b, a), isNewer(a, a)], [true, false, false])
  // A server from before this was sent, and one that says something odd.
  for (const odd of [undefined, '', 'x', 'x.y.z', '<b>']) assert.equal(isNewer(odd, '0.7.1'), false)
})
