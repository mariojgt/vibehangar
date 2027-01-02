import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDotenv, parseDotenv } from '../shared/dotenv.ts'
import { partFor, readPasted } from '../shared/paste.ts'
import { providerForKey } from '../shared/providers.ts'

/** Made of pieces, so that tools that look for passwords in code do not take it for a real one. */
const address = (kind: string, password: string, host: string) => [kind, '://', ['ana', password].join(':'), '@', host].join('')
const DB = address('postgres', 'pass word', 'db.example.com/shop')
const read = (text: string) => {
  const r = readPasted(text)
  return [r.as, Object.fromEntries(r.pairs.map((p) => [p.key, p.value]))]
}
const both = { API_KEY: 'abc', DB_URL: DB }

test('a .env file stays a .env file, whatever is in its comments and values', () => {
  assert.deepEqual(read(`# NOTE: see README\n# OTHER: thing\nAPI_KEY=abc\nDB_URL="${DB}"`), [undefined, both])
  const odd = [{ key: 'PEM', value: '-----BEGIN X-----\nDEK: 1\nABC: 2\nDEF: 3\n-----END X-----' }, { key: 'lower_case', value: 'a, b, C=1, {"X": 1}' }, { key: 'JSON', value: '{"A_B": "c",\n "D_E": "f",\n "G_H": "i"}' }]
  assert.deepEqual(readPasted(formatDotenv(odd)).pairs, parseDotenv(formatDotenv(odd)))
  assert.deepEqual(read(`name = "shop"\nmain = "src/index.ts"\n\n[vars]\nAPI_KEY = "abc"`), [undefined, { API_KEY: 'abc' }], 'settings of Cloudflare and Netlify have other names too')
})

test('JSON: plain, in a list, with more around it, and as parts of a file', () => {
  const json = (x: unknown) => read(JSON.stringify(x, null, 2))
  assert.deepEqual(json({ API_KEY: 'abc', PORT: 3000, DEBUG: false, EMPTY: null }), ['JSON', { API_KEY: 'abc', PORT: '3000', DEBUG: 'false' }])
  assert.deepEqual(json([{ name: 'API_KEY', value: 'abc' }, { Name: 'DB_URL', Value: DB }]), ['JSON', both])
  assert.deepEqual(json({ name: 'shop', version: '1', Values: both }), ['JSON', both], 'Azure')
  assert.deepEqual(json({ API_KEY: { computed: 'abc', note: 'NOT_A_VALUE' }, DB_URL: { raw: DB } }), ['JSON', both], 'Doppler')
  assert.deepEqual(json({ kind: 'Secret', data: { API_KEY: btoa('abc') } }), ['JSON', { API_KEY: 'abc' }], 'Kubernetes')
  assert.deepEqual(read(`"API_KEY": "abc",\n"DB_URL": "${DB}",`), ['JSON', both])
})

test('YAML: settings, compose files, Kubernetes, workflows, and what Heroku prints', () => {
  assert.deepEqual(read(`# about it\nAPI_KEY: abc # mine\nDB_URL: '${DB}'`), ['YAML', both])
  assert.deepEqual(read(`services:\n  web:\n    environment:\n      - API_KEY=abc\n      - "DB_URL=${DB}"`), ['YAML', both])
  assert.deepEqual(read(`env:\n  - name: API_KEY\n    value: abc\n  - name: DB_URL\n    value: "${DB}"\n  - name: FROM\n    valueFrom:\n      secretKeyRef: x`), ['YAML', both])
  assert.deepEqual(read(`apiVersion: v1\nkind: Secret\ndata:\n  API_KEY: ${btoa('abc')}\n  DB_URL: ${btoa(DB)}\n  BROKEN: "%%"\nmetadata:\n  name: x`), ['YAML', both])
  assert.deepEqual(read(`env:\n  API_KEY: abc\n  OTHER: \${{ secrets.OTHER }}\n  DB_URL: ${DB}`), ['YAML', both], 'a name that stands for a value is none')
  assert.deepEqual(read('KEY_FILE: |\n  line 1\n    line 2\n\n  line 3\nAPI_KEY: abc'), ['YAML', { KEY_FILE: 'line 1\n  line 2\n\nline 3', API_KEY: 'abc' }])
  assert.deepEqual(read(`=== shop Config Vars\n\nAPI_KEY:       abc #1\nDB_URL:        ${DB}`), ['YAML', { API_KEY: 'abc #1', DB_URL: DB }])
})

test('commands for a terminal, and for the tools of hosts', () => {
  for (const text of [
    `$env:API_KEY = "abc"\n$Env:DB_URL='${DB}';`, `set API_KEY=abc\nset "DB_URL=${DB}"`, `setx API_KEY abc\nsetx DB_URL "${DB}"`, `set -gx API_KEY abc\nset -x DB_URL '${DB}'`,
    `FROM node:26\nENV API_KEY=abc\nENV DB_URL ${DB}`, `docker run -e API_KEY=abc \\\n  --env="DB_URL=${DB}" app`, `fly secrets set API_KEY=abc DB_URL="${DB}"`, `heroku config:set API_KEY=abc 'DB_URL=${DB}' -a shop`,
    `gh secret set API_KEY --body abc\ngh secret set DB_URL -b "${DB}"`, `railway variables --set "API_KEY=abc" --set "DB_URL=${DB}"`,
  ]) assert.deepEqual(read(text), ['commands', both], text)
})

test('tables: from a spreadsheet, as CSV, and from a document', () => {
  for (const text of [
    `API_KEY\tabc\nDB_URL\t${DB}`, `API_KEY,abc\r\nDB_URL,"${DB}"\r\n`, `app;name;note;value\nShop;API_KEY;mine;abc\nShop;DB_URL;"a;b";"${DB}"`,
    `| Name | Value | Where |\n|---|---|---|\n| \`API_KEY\` | \`abc\` | x |\n| DB_URL | ${DB} | y |`,
  ]) assert.deepEqual(read(text), ['a table', both], text)
  assert.deepEqual(read('NAME_A,"two\nlines ""quoted"""'), ['a table', { NAME_A: 'two\nlines "quoted"' }])
})

test('a key alone is known by its look, and gets the name that its service uses', () => {
  const made = (n: number) => Array.from({ length: n }, (_, i) => 'aZ3kQ9xV7mB2'[i % 12]).join('')
  for (const [value, name, provider] of [
    [`sk_${'live'}_${made(24)}`, 'STRIPE_SECRET_KEY', 'stripe'], [`pk_${'test'}_${made(24)}`, 'STRIPE_PUBLISHABLE_KEY', 'stripe'], [`sk-${'ant'}-${made(60)}`, 'ANTHROPIC_API_KEY', 'anthropic'],
    [`gh${'p'}_${made(36)}`, 'GITHUB_TOKEN', 'github'], [address('postgres', made(12), 'db.shop.dev/x'), 'DATABASE_URL', undefined], [address('mongodb+srv', made(12), 'db.shop.dev/x'), 'MONGODB_URI', 'mongodb'],
    [`AK${'IA'}${'Q7XZ2MPLW9RTB3KD'}`, 'AWS_ACCESS_KEY_ID', 'aws'],
  ] as const) {
    const r = readPasted(` ${value}\n`)
    assert.deepEqual([r.pairs, !!r.kind], [[{ key: name, value }], true])
    if (provider) assert.equal(providerForKey(name)?.id, provider)
  }
  const account = JSON.stringify({ type: 'service_account', project_id: 'x', private_key: 'y' }, null, 2)
  assert.deepEqual(readPasted(account).pairs, [{ key: 'GOOGLE_SERVICE_ACCOUNT_KEY', value: account }])
  for (const x of ['', 'hello', 'Please use the new key from Ana.', '{}', '[1, 2]', '{"a": {"b": "c"}}', 'https://example.com/a?b=c', '| a | b |']) assert.deepEqual(readPasted(x), { pairs: [] }, x)
})

test('a text with several environments says which values belong to which', () => {
  const parts = (text: string) => {
    const r = readPasted(text)
    assert.deepEqual(r.pairs, [], 'nothing is saved before somebody chose')
    return Object.fromEntries(r.parts!.map((p) => [p.name, Object.fromEntries(p.pairs.map((x) => [x.key, x.value]))]))
  }
  const two = { production: { API_KEY: 'live', URL_A: 'x' }, development: { API_KEY: 'test' } }
  assert.deepEqual(parts(JSON.stringify(two)), two)
  assert.deepEqual(parts(JSON.stringify({ envs: [{ key: 'API_KEY', value: 'live', target: ['production', 'preview'] }, { key: 'API_KEY', value: 'test', target: ['development'] }, { key: 'URL_A', value: 'x', target: ['production'] }] })), { ...two, preview: { API_KEY: 'live' } }, 'Vercel')
  assert.deepEqual(parts(JSON.stringify([{ key: 'API_KEY', values: [{ context: 'production', value: 'live' }, { context: 'dev', value: 'test' }] }, { key: 'URL_A', values: [{ context: 'all', value: 'x' }] }])), { production: two.production, dev: { URL_A: 'x', API_KEY: 'test' } }, 'Netlify')
  assert.deepEqual(parts('name = "x"\n\n[vars]\nAPI_KEY = "live"\nURL_A = "x"\n\n[env.staging.vars] # try\nAPI_KEY = "test"'), { 'not in a section': two.production, staging: { API_KEY: 'test', URL_A: 'x' } }, 'Cloudflare')
  assert.deepEqual(parts('services:\n  web:\n    environment:\n      - API_KEY=live\n      - URL_A=x\n  worker:\n    environment:\n      API_KEY: test'), { web: two.production, worker: two.development }, 'Compose')
  assert.deepEqual(parts(`kind: Secret\nmetadata:\n  name: shop\nstringData:\n  API_KEY: live\n---\nkind: Secret\ndata:\n  API_KEY: ${btoa('test')}\nmetadata:\n  name: blog`), { shop: { API_KEY: 'live' }, blog: { API_KEY: 'test' } }, 'Kubernetes')
  assert.deepEqual(parts('Name,Value,Environment\nAPI_KEY,live,production\nURL_A,x,production\nAPI_KEY,test,development'), two)
  assert.deepEqual(parts('| Name | production | development |\n|---|---|---|\n| API_KEY | live | test |\n| URL_A | x | |'), two)
  assert.deepEqual(read('services:\n  web:\n    environment:\n      API_KEY: abc\n  worker:\n    environment:\n      API_KEY: abc\n      DB_URL: x'), ['YAML', { API_KEY: 'abc', DB_URL: 'x' }], 'one value is enough when they agree')

  const list = (...names: string[]) => names.map((name) => ({ name, pairs: [] }))
  assert.equal(partFor(list('prod', 'dev'), { name: 'Main', type: 'production' })?.name, 'prod')
  assert.equal(partFor(list('web', 'Staging', 'test'), { name: 'staging', type: 'staging' })?.name, 'Staging')
  assert.equal(partFor(list('qa', 'test'), { name: 'try', type: 'staging' }), undefined, 'two could be meant')
  assert.equal(partFor(list('web', 'products'), { name: 'production', type: 'production' }), undefined)
  assert.deepEqual(readPasted('A_KEY=1\nB_KEY=2\nA_KEY=3\nB_KEY=2'), { pairs: [{ key: 'A_KEY', value: '3' }, { key: 'B_KEY', value: '2' }], twice: ['A_KEY'] })
})

test('values come out as they were written', () => {
  const items = `apiVersion: v1\nkind: List\nitems:\n- apiVersion: v1\n  data:\n    API_KEY: ${btoa('abc')}\n    DB_URL: ${btoa(DB)}\n  kind: Secret\n  metadata:\n    name: shop\n`
  assert.deepEqual(read(items), ['YAML', both], 'kubectl get secrets -o yaml')
  for (const kind of ['"Secret"', 'Secret # mine']) assert.deepEqual(read(`kind: ${kind}\ndata:\n  API_KEY: ${btoa('abc')}`), ['YAML', { API_KEY: 'abc' }])
  assert.deepEqual(read(`kind: ConfigMap\ndata:\n  LOG_LEVEL: debug\n  MODE: test\n---\nkind: Secret\ndata:\n  API_KEY: ${btoa('abc')}`), ['YAML', { LOG_LEVEL: 'debug', MODE: 'test', API_KEY: 'abc' }])
  assert.deepEqual(read('$env:TOOL_DIR = "C:\\temp\\new"\n$env:QUOTE = "a`"b""c`nd" # mine\n$env:PLAIN = abc;'), ['commands', { TOOL_DIR: 'C:\\temp\\new', QUOTE: 'a"b"c\nd', PLAIN: 'abc' }])
  assert.deepEqual(read('{"GUILD_ID": 1234567890123456789, "VERSION_A": 1.10, "TEXT_A": "1.10, \\"2\\""}'), ['JSON', { GUILD_ID: '1234567890123456789', VERSION_A: '1.10', TEXT_A: '1.10, "2"' }])
  assert.deepEqual(read('| Name | Value |\n|---|---|\n| DB_PASS | `ab\\|cd` |\n| API_KEY | x |'), ['a table', { DB_PASS: 'ab|cd', API_KEY: 'x' }])
  assert.deepEqual(read('set API_KEY=abc && set "DB_URL=a&b" & npm start'), ['commands', { API_KEY: 'abc', DB_URL: 'a&b' }])
  assert.deepEqual(read(JSON.stringify([{ Config: { Env: ['API_KEY=abc', 'DB_URL=a=b'] } }])), ['JSON', { API_KEY: 'abc', DB_URL: 'a=b' }], 'docker inspect')
  assert.deepEqual(read(JSON.stringify({ Name: 'shop', SecretString: '{"API_KEY":"abc"}' })), ['JSON', { API_KEY: 'abc' }], 'AWS Secrets Manager')
  assert.deepEqual(read(JSON.stringify({ Parameters: [{ Name: '/shop/API_KEY', Value: 'abc' }] })), ['JSON', { API_KEY: 'abc' }], 'AWS Parameter Store')
})

const PEM = '-----BEGIN X-----\nabc=\nA=b\n-----END X-----'
const partsOf = (text: string) => Object.fromEntries((readPasted(text).parts ?? []).map((p) => [p.name, Object.fromEntries(p.pairs.map((x) => [x.key, x.value]))]))

test('JSON with comments keeps the environments apart, and is never read as something else', () => {
  const text = `{
  // settings, for "all"
  "name": "shop",
  "vars": { "API_URL": "https://dev.example", },
  "env": {
    /* { "API_URL": "no" } */
    "production": { "vars": { "API_URL": "https://live.example", "PORT_A": 3000 } },
    "staging": { "vars": { "API_URL": "https://staging.example//x", "PORT_A": 4000, } },
  }
}`
  const parts = partsOf(text)
  assert.deepEqual([parts.production, parts.staging], [{ API_URL: 'https://live.example', PORT_A: '3000' }, { API_URL: 'https://staging.example//x', PORT_A: '4000' }])
  assert.equal(readPasted(text).as, 'JSON')
  assert.deepEqual(read(`{ API_KEY: 'abc', DB_URL: "${DB}" }`), ['JSON', both], 'as in JavaScript')
  const broken = readPasted('{\n  "API_KEY": "abc",\n  "env": { "production": { "API_KEY": "live" \n')
  assert.deepEqual(broken.pairs.filter((p) => p.key === 'API_KEY' && p.value !== 'abc'), [], 'cut off in the middle')
  assert.deepEqual(read(JSON.stringify({ containerDefinitions: [{ name: 'WEB', environment: [{ name: 'PORT_A', value: '80' }] }, { name: 'worker', environment: [{ name: 'QUEUE', value: 'q' }] }] })), ['JSON', { PORT_A: '80', QUEUE: 'q' }], 'a container with a name like a variable')
})

test('YAML: text over several lines, anchors, maps on one line, and name and value in any order', () => {
  const pem = PEM.replaceAll('\n', '\n      ')
  assert.deepEqual(read(`env:\n  - name: PEM_A\n    value: |\n      ${pem}\n  - value: x\n    name: FIRST\n  - name: OTHER\n    value: y`), ['YAML', { PEM_A: PEM, FIRST: 'x', OTHER: 'y' }])
  assert.deepEqual(read('services:\n  - type: web\n    name: shop\n    envVars:\n      - key: API_KEY\n        value: abc\n      - key: PORT_A\n        value: 3000\n      - key: ELSEWHERE\n        sync: false'), ['YAML', { API_KEY: 'abc', PORT_A: '3000' }], 'Render')
  assert.deepEqual(read('a: &common\n  LOG_A: info\nservices:\n  web:\n    environment:\n      <<: *common\n      API_KEY: &key abc\n      SAME_KEY: *key'), ['YAML', { LOG_A: 'info', API_KEY: 'abc', SAME_KEY: 'abc' }])
  assert.deepEqual(read('services:\n  web:\n    environment: { API_KEY: abc, PORT_A: "3000" } # mine'), ['YAML', { API_KEY: 'abc', PORT_A: '3000' }])
  assert.deepEqual(read('env:\n  LONG_A: "first\n    second\\\n    third"\n  PLAIN_A: one\n    two\n  NEXT_A: \'it\'\'s\n\n    y\''), ['YAML', { LONG_A: 'first secondthird', PLAIN_A: 'one two', NEXT_A: "it's\ny" }])
  const odd = readPasted('env:\n  API_KEY: !vault |\n    abc\n  DB_URL: *nowhere\n  PORT_A: 1')
  assert.deepEqual([odd.pairs, odd.unread], [[{ key: 'PORT_A', value: '1' }], ['API_KEY', 'DB_URL']], 'what only another program understands is said, and not guessed')
})

test('commands: several on a line, values over several lines, and the environment that each is for', () => {
  const two = { A_KEY: 'x', B_KEY: 'y' }
  for (const text of ['$env:A_KEY="x"; $env:B_KEY="y"', 'export A_KEY=x; export B_KEY=y', 'export A_KEY=x B_KEY=y', 'netlify env:set A_KEY x\nnetlify env:set B_KEY y', 'eas env:create --name A_KEY --value x && eas env:create --name B_KEY --value "y"']) assert.deepEqual(read(text), ['commands', two], text)
  assert.deepEqual(read(`fly secrets set PEM_A="${PEM}" \\\n  B_KEY='it'"'"'s'`), ['commands', { PEM_A: PEM, B_KEY: "it's" }])
  assert.deepEqual(partsOf('gh secret set API_KEY --env production --body "live"\ngh secret set API_KEY --env staging --body "test"'), { production: { API_KEY: 'live' }, staging: { API_KEY: 'test' } })
  assert.deepEqual(partsOf('heroku config:set API_KEY=live -a shop-live\nheroku config:set API_KEY=test -a shop-staging'), { 'shop-live': { API_KEY: 'live' }, 'shop-staging': { API_KEY: 'test' } })
  assert.deepEqual(readPasted('fly secrets set B_KEY=y A_KEY="never ends').unread, ['A_KEY'])
})

test('a value in several quoted parts is put together as a shell does it, or named as not read', () => {
  const read = (text: string) => readPasted(text)
  for (const [line, value] of [[`"https://a.example/shop"?mode=b`, 'https://a.example/shop?mode=b'], [`'abc'def`, 'abcdef'], [`"https://"a.example`, 'https://a.example'], [`"x y"'z'`, 'x yz'], [`p#q"r s"`, 'p#qr s'], [`ab'c d'`, 'abc d']]) {
    assert.deepEqual(read(`export A_KEY=${line}`).pairs, [{ key: 'A_KEY', value }], line)
    assert.deepEqual(read(`export B_KEY=1\nexport A_KEY=${line}\n`).pairs.map((p) => p.value).sort(), ['1', value].sort(), line)
  }
  // A name may be written in any way, and none may be lost because another value has two parts.
  for (const name of ['TF_VAR_db_password', 'npm_config_token', 'token', 'a']) for (const line of [`export ${name}="first one"`, `export ${name}=first' one'`, `${name}='first one'`])
    assert.deepEqual(read(`export APP_URL="https://a.example"/api\n${line}`).pairs, [{ key: 'APP_URL', value: 'https://a.example/api' }, { key: name, value: 'first one' }], line)
  assert.deepEqual(read(`export A_KEY=abc;\nexport b="c";`).pairs, [{ key: 'A_KEY', value: 'abc' }, { key: 'b', value: 'c' }])
  assert.deepEqual(read(`a=1; export B_KEY='2'"3"`).pairs, [{ key: 'a', value: '1' }, { key: 'B_KEY', value: '23' }])
  const odd = read(`export A_KEY="x"y\nexport B_KEY=$(cat \\\n  file)z`)
  assert.ok(odd.pairs.some((p) => p.key === 'B_KEY') || odd.unread?.includes('B_KEY'))
  assert.deepEqual(read(`export A_KEY=it's\nexport B_KEY="b" # note\nexport C_KEY='c'`).pairs.map((p) => p.value), [`it's`, 'b', 'c'])
})

test('a table without values gives none, and only clear names stand for an environment', () => {
  assert.deepEqual(readPasted('| Variable | Description |\n|---|---|\n| API_KEY | Your key |\n| PORT_A | Where it listens |').pairs, [])
  assert.deepEqual(readPasted('| Name | Type | Default |\n|---|---|---|\n| PORT_A | number | 3000 |').pairs, [])
  assert.deepEqual(read('| Variable | Description | Value |\n|---|---|---|\n| API_KEY | Your key | abc |'), ['a table', { API_KEY: 'abc' }])
  const pick = (names: string[], type: 'production' | 'staging' | 'local') => partFor(names.map((name) => ({ name, pairs: [] })), { name: 'Main', type })?.name
  for (const name of ['pre-prod', 'live-chat', 'non-prod', 'products']) assert.equal(pick([name, 'x'], 'production'), undefined, name)
  assert.equal(pick(['pre-prod', 'prod'], 'staging'), 'pre-prod')
  assert.equal(pick(['shop-production', 'shop-staging'], 'production'), 'shop-production')
  assert.deepEqual(read(`[vars]\nPEM_A = """\n${PEM}"""\nPATH_A = '''C:\\x'''\nSIGN_A = "\\u20ac"`), [undefined, { PEM_A: PEM, PATH_A: 'C:\\x', SIGN_A: '€' }], 'TOML')
})

test('whatever is in a value, each format gives it back as it was', () => {
  // Always the same numbers, so that a failure can be repeated.
  let seed = 7
  const pick = <T>(list: T[]) => list[(seed = (seed * 48271) % 2147483647) % list.length]!
  const bits = [...'abcXYZ019 -_.:/@#&*!|>%\'"`$\\{}[](),;=?+~^<', '\n', '  ', ': ', ' #', 'é', '€', '--', ' && ', "''", '""', '\\n', '://', PEM, 'A=b', '\nAPI_KEY=no\n']
  const sh = (s: string) => `'${s.replaceAll("'", `'"'"'`)}'`
  const sh2 = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
  const formats: Record<string, (d: [string, string][]) => string> = {
    JSON: (d) => JSON.stringify(Object.fromEntries(d), null, 2),
    'JSON with comments': (d) => `// it's "mine" {\n{ /* " */\n${d.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}, // { A_B: "x" }`).join('\n')}\n}`,
    export: (d) => d.map(([k, v]) => `export ${k}=${sh(v)}`).join('\n'),
    'export, with a backslash': (d) => d.map(([k, v]) => `export ${k}=${sh2(v)}`).join('\n'),
    'fly, with a backslash': (d) => `fly secrets set ${d.map(([k, v]) => `${k}=${sh2(v)}`).join(' ')}`,
    'export on a line': (d) => d.map(([k, v]) => `export ${k}=${sh(v)}`).join('; '),
    fly: (d) => `fly secrets set ${d.map(([k, v]) => `${k}=${sh(v)}`).join(' ')}`,
    docker: (d) => `docker run ${d.map(([k, v]) => `-e ${sh(`${k}=${v}`)}`).join(' \\\n  ')} app`,
    gh: (d) => d.map(([k, v]) => `gh secret set ${k} --body ${sh(v)}`).join('\n'),
    PowerShell: (d) => d.map(([k, v]) => `$env:${k} = '${v.replaceAll("'", "''")}'`).join('\n'),
    TOML: (d) => `[vars]\n${d.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('\n')}`,
    YAML: (d) => `env:\n${d.map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`).join('\n')}`,
    Kubernetes: (d) => `env:\n${d.map(([k, v]) => `  - name: ${k}\n    value: |-\n      ${v.replaceAll('\n', '\n      ')}`).join('\n')}`,
    CSV: (d) => `name,value\n${d.map(([k, v]) => `${k},"${v.replaceAll('"', '""')}"`).join('\n')}`,
  }
  const all = Object.entries(formats)
  for (let i = 0; i < 1400; i++) {
    const d = ['API_KEY', 'DB_URL', 'PORT_A'].map((k): [string, string] => [k, Array.from({ length: 1 + (i % 9) }, () => pick(bits)).join('').trim() || 'x'])
    const [name, write] = all[i % all.length]!
    const r = readPasted(write(d))
    assert.deepEqual(Object.fromEntries(r.pairs.map((p) => [p.key, p.value])), Object.fromEntries(d), `${name}\n${write(d)}`)
  }
})

test('large and odd texts are read quickly', () => {
  const t = performance.now()
  const odd = ['"', "'", '""', 'A"', '"\n', "'\n", '\\', 'A: |\n', '$env:A=', ' ', 'A ', '- "A=', '|', ',"', '"a""b"\n', 'A=b ', '{"A":', 'setx ', '\t', 'data:\n', '- kind: Secret\n  data:\n', '[a]\n', '[a]\nA=1\n', 'set A=^&', '|\\', ' - name: x\n', '$env:A="`',
    'A: "x\n', "A: 'x\n", ' <<: *a\n A: 1\n', 'a: {A: \n', 'a: [A=\n', 'A="""', "A='''\n", '=@"\n', '/*', ', ', '{ A: x,', 'export A=b;', 'export A=x B="\n', 'A: a\n  b\n', '- value: x\n', 'a: &a\n  A: 1\n', '|\n', 'fly set A="\n']
  for (const x of odd) for (const before of ['', '{']) readPasted(before + x.repeat(40000))
  assert.ok(performance.now() - t < 20000, `${Math.round(performance.now() - t)} ms`)
})
