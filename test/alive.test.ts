import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ASKABLE, askedAt, askService, deadKeys, isDead, testKeys } from '../shared/alive.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { newId } from '../shared/crypto.ts'
import { variables } from '../shared/lookup.ts'
import type { App, Environment } from '../shared/model.ts'
import { setVariables } from '../shared/ops.ts'
import { findIssues } from '../shared/report.ts'
import { Vault } from '../shared/vault.ts'
import { cli, startServer } from './helpers.ts'

/** Made of pieces, so that nobody takes them for real ones. */
const made = (n: number, from = 'aZ3kQ9xV7mB2') => Array.from({ length: n }, (_, i) => from[(i * 5) % from.length]).join('')
const hex = (n: number) => made(n, '0123456789abcdef')
const stripe = `sk_${'test'}_${made(24)}`
const github = `gh${'p'}_${made(36)}`
const resend = `r${'e'}_${made(8)}_${made(24)}`

test('a key is only recognised by its own look', () => {
  const at = (key: string, value: string) => askedAt(key, value)?.name
  for (const [key, value, name] of [
    ['OPENAI_API_KEY', `sk-${'proj'}-${made(60)}`, 'OpenAI'], ['LLM_KEY', `sk-${'ant'}-api03-${made(95)}`, 'Anthropic'], ['STRIPE_SECRET_KEY', stripe, 'Stripe'], ['PAYMENTS', `rk_${'live'}_51${made(97)}`, 'Stripe'],
    ['TOKEN', github, 'GitHub'], ['GOOGLE_MAPS_API_KEY', `AI${'za'}${made(35)}`, 'Google'], ['TELEGRAM_BOT_TOKEN', `123456789:${made(35)}`, 'Telegram'], ['X', ` ${resend}\n`, 'Resend'],
  ]) assert.equal(at(key!, value!), name, key)
  for (const [key, value, why] of [
    ['OPENAI_API_KEY', made(40), 'many services take the name of OpenAI'], ['OPENAI_API_KEY', `sk-${hex(32)}`, 'DeepSeek and others start with sk- too'], ['CLERK_SECRET_KEY', `sk_${'test'}_${made(42)}`, 'Clerk starts like Stripe'],
    ['CLERK_SECRET_KEY', stripe, 'the name says whose it is'], ['PAYSTACK_SECRET_KEY', `sk_${'live'}_${hex(40)}`, 'Paystack starts like Stripe'], ['RATIO', `123456789:${made(35)}`, 'numbers with a colon can be anything'],
    ['NEXT_PUBLIC_STRIPE', `pk_${'test'}_${made(24)}`, 'this one is for everybody'], ['GITLAB_TOKEN', `glpat-${made(20)}`, 'it can belong to a GitLab of their own'], ['EMPTY', '', ''],
  ]) assert.equal(at(key!, value!), undefined, why)
})

test('what the answer of a service means', async () => {
  const say = (id: string, status: number, body: unknown = {}) => askService(id, 'x', { fetch: (async () => (status ? new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }) : Promise.reject(new TypeError('fetch failed')))) as typeof fetch })
  for (const [id, status, body, want] of [
    ['openai', 200, { data: [] }, 'works'], ['openai', 401, { error: { code: 'invalid_api_key' } }, 'refused'], ['openai', 401, { error: { message: 'You have insufficient permissions for this operation. Missing scopes: api.model.read.' } }, 'works'],
    ['resend', 401, { name: 'restricted_api_key', message: 'This API key is restricted to only send emails' }, 'works'], ['resend', 400, { message: 'API key is invalid' }, 'refused'],
    ['stripe', 401, { error: { message: 'Expired API Key provided: sk_live_***' } }, 'refused'], ['stripe', 403, { error: { message: 'The provided key does not have the required permissions' } }, 'works'],
    ['slack', 200, { ok: true }, 'works'], ['slack', 200, { ok: false, error: 'token_revoked' }, 'refused'], ['slack', 200, { ok: false, error: 'ratelimited' }, 'unsure'],
    ['vercel', 403, { error: { code: 'forbidden', invalidToken: true } }, 'refused'], ['vercel', 403, { error: { code: 'forbidden' } }, 'unsure'],
    ['gemini', 400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }, 'refused'], ['gemini', 403, { error: { message: 'Your API key was reported as leaked.' } }, 'refused'], ['gemini', 403, { error: { status: 'PERMISSION_DENIED' } }, 'works'],
    ['linear', 200, { data: { viewer: { id: '1' } } }, 'works'], ['figma', 403, { err: 'Invalid scope(s): files:read' }, 'works'], ['figma', 403, { err: 'Invalid token' }, 'refused'],
    ['github', 429, '', 'unsure'], ['github', 500, 'Oops', 'unsure'], ['github', 0, '', 'unsure'],
  ] as const) assert.equal(await say(id, status, body), want, `${id} ${status} ${JSON.stringify(body)}`)
  assert.equal(ASKABLE.length, 25)
})

async function shop(run: (v: Vault, url: string) => Promise<void>) {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const appId = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [] } as unknown as App)
    for (const [name, pairs] of [['production', { STRIPE_SECRET_KEY: stripe, RESEND_API_KEY: resend, PORT: '3000' }], ['local', { STRIPE_SECRET_KEY: stripe, GITHUB_TOKEN: github }]] as const) {
      const env = await vault.create({ kind: 'environment', appId, name, type: name } as Environment)
      await setVariables(vault, vault.get<Environment>(env)!, Object.entries(pairs).map(([key, value]) => ({ key, value: value! })), { newId })
    }
    await run(vault, s.url)
  } finally {
    await s.stop()
  }
}
type Call = { url: string; init: RequestInit }
/** Stripe refuses, Resend only sends mail, GitHub does not answer. */
const services = (calls: Call[]) => (async (url: string, init: RequestInit) => {
  calls.push({ url, init })
  if (url.startsWith('https://api.stripe.com/')) return Response.json({ error: { message: 'Invalid API Key provided' } }, { status: 401 })
  if (url.startsWith('https://api.resend.com/')) return Response.json({ name: 'restricted_api_key' }, { status: 401 })
  throw new TypeError('fetch failed')
}) as typeof fetch

test('each key goes to its own service once, and what it says is kept until the key changes', () => shop(async (v, url) => {
  const calls: Call[] = []
  const r = await testKeys(v, v.data.secrets, { fetch: services(calls) })
  assert.deepEqual(r.tested.map((t) => [t.secret.key, t.service, t.says]).sort(), [['GITHUB_TOKEN', 'GitHub', 'unsure'], ['RESEND_API_KEY', 'Resend', 'works'], ['STRIPE_SECRET_KEY', 'Stripe', 'refused'], ['STRIPE_SECRET_KEY', 'Stripe', 'refused']])
  assert.deepEqual([r.skipped, r.saved, calls.length], [1, true, 3])
  for (const c of calls) {
    const key = { 'api.stripe.com': stripe, 'api.resend.com': resend, 'api.github.com': github }[new URL(c.url).host]
    assert.equal((c.init.headers as Record<string, string>).Authorization, `Bearer ${key}`)
    assert.deepEqual([c.init.redirect, c.init.method, c.url.includes(key!)], ['error', 'GET', false])
  }
  const dead = deadKeys(v.data)
  assert.deepEqual([dead.length, dead[0]!.key, dead[0]!.in.length], [1, 'STRIPE_SECRET_KEY', 2])
  const issue = findIssues(v.data).find((x) => /no longer works/.test(x.title))!
  assert.deepEqual([issue.level, issue.title], ['critical', 'STRIPE_SECRET_KEY of Shop no longer works'])

  // A new value is a new key.
  const env = v.data.environments.find((e) => e.name === 'production')!
  await setVariables(v, env, [{ key: 'STRIPE_SECRET_KEY', value: `${stripe.slice(0, -1)}x` }], { newId })
  assert.ok(!isDead(variables(v.data, env.id).find((s) => s.key === 'STRIPE_SECRET_KEY')!))
  assert.equal(deadKeys(v.data)[0]!.in.length, 1)

  // A token that may use keys and not save anything gets the answer all the same. One without keys does not.
  const open = async (secrets: 'use' | 'none') => Vault.fromToken(url, await createToken(v, secrets, { write: false, secrets }, null))
  const reader = await testKeys(await open('use'), v.data.secrets, { fetch: services([]) })
  assert.deepEqual([reader.saved, reader.tested.length], [false, 4])
  const none = await open('none')
  const more: Call[] = []
  await assert.rejects(testKeys(none, none.data.secrets, { fetch: services(more) }))
  assert.equal(more.length, 0)
}))

test('a value that changes while its service answers is not marked', () => shop(async (v) => {
  const env = v.data.environments.find((e) => e.name === 'production')!
  const slow = (async (url: string, init: RequestInit) => {
    if (url.startsWith('https://api.stripe.com/')) await setVariables(v, env, [{ key: 'STRIPE_SECRET_KEY', value: 'another one' }], { newId })
    return services([])(url, init)
  }) as typeof fetch
  await testKeys(v, variables(v.data, env.id), { fetch: slow })
  assert.deepEqual(variables(v.data, env.id).map((s) => [s.key, s.works]), [['STRIPE_SECRET_KEY', undefined], ['RESEND_API_KEY', true], ['PORT', undefined]])
}))

test('the command names the keys and never shows one', () => shop(async (v, url) => {
  const dir = mkdtempSync(join(tmpdir(), 'alive-'))
  try {
    writeFileSync(join(dir, 'net.mjs'), `const real = fetch
globalThis.fetch = async (u, i) => String(u).startsWith('http://127.0.0.1') || String(u).startsWith('http://localhost') ? real(u, i) : Response.json({}, { status: String(u).includes('stripe') ? 401 : 200 })`)
    const env = { VIBEHANGAR_URL: url, VIBEHANGAR_TOKEN: await createToken(v, 'CLI', { write: true, secrets: 'use' }, null), VIBEHANGAR_CONFIG_DIR: dir, NODE_OPTIONS: `--import=file://${join(dir, 'net.mjs')}` }
    const r = await cli(['keys', 'shop'], env)
    assert.equal(r.code, 1, r.err)
    assert.match(r.out, /Shop, (production|local)\n {2}STRIPE_SECRET_KEY +REFUSED by Stripe/)
    assert.match(r.out, /2 work, 2 refused, 1 other value of services that cannot be asked\./)
    for (const key of [stripe, github, resend]) assert.ok(!r.out.includes(key) && !r.err.includes(key))
    await v.sync()
    assert.equal(deadKeys(v.data).length, 1)
    assert.match((await cli(['keys', 'nothing'], env)).err, /No app called/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}))

test('AWS is asked about both halves of a key, and never gets the second one', async () => {
  const s = await startServer()
  try {
    const { vault: v } = await createVault(s.url, 'test-code', 'correct horse battery')
    const appId = await v.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [] } as unknown as App)
    const id = (c: string) => `AK${'IA'}${c.repeat(16)}`
    const half = (c: string) => `${c}7/+`.repeat(10)
    const add = async (name: string, all: Record<string, string>) => {
      const env = await v.create({ kind: 'environment', appId, name, type: 'local' } as Environment)
      await setVariables(v, v.get<Environment>(env)!, Object.entries(all).map(([key, value]) => ({ key, value })), { newId })
    }
    await add('good', { AWS_ACCESS_KEY_ID: id('A'), AWS_SECRET_ACCESS_KEY: half('a'), AWS_DEFAULT_REGION: 'eu-west-1', S3_KEY: id('B'), S3_SECRET: half('b'), OTHER_SECRET: half('z') })
    await add('mixed up', { AWS_ACCESS_KEY_ID: id('C'), AWS_SECRET_ACCESS_KEY: half('c') })
    await add('wrong clock', { AWS_ACCESS_KEY_ID: id('D'), AWS_SECRET_ACCESS_KEY: half('d') })
    await add('another company', { AWS_ACCESS_KEY_ID: id('E'), AWS_SECRET_ACCESS_KEY: half('e'), AWS_ENDPOINT_URL: 'https://storage.example.com' })
    await add('china', { AWS_ACCESS_KEY_ID: id('F'), AWS_SECRET_ACCESS_KEY: half('f'), AWS_REGION: 'cn-north-1' })
    await add('half', { AWS_ACCESS_KEY_ID: id('G') })

    const calls: string[] = []
    const no = (code: string, text: string) => new Response(`<Error><Code>${code}</Code><Message>${text}</Message></Error>`, { status: 403 })
    const r = await testKeys(v, v.data.secrets, { fetch: (async (url: string, init: RequestInit) => {
      const sent = JSON.stringify([url, init.headers, init.body])
      calls.push(sent)
      assert.equal(url, 'https://sts.amazonaws.com/')
      if (sent.includes(id('A'))) return new Response('<GetCallerIdentityResponse/>')
      if (sent.includes(id('B'))) return no('InvalidClientTokenId', 'The security token included in the request is invalid.')
      if (sent.includes(id('C'))) return no('SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.')
      return no('SignatureDoesNotMatch', 'Signature expired: 20270102T034758Z is now earlier than 20270102T043258Z')
    }) as typeof fetch })
    assert.equal(calls.length, 4, 'not the other company, China, or half a key')
    for (const c of 'abcdefz') assert.ok(!calls.join().includes(`${c}7/+`), 'the secret half stays here')
    const env = (x: { environmentId: string }) => v.get<Environment>(x.environmentId)!.name
    assert.deepEqual(r.tested.map((t) => `${env(t.secret)} ${t.secret.key} ${t.says}`).sort(), [
      'good AWS_ACCESS_KEY_ID works', 'good AWS_SECRET_ACCESS_KEY works', 'good S3_KEY refused',
      'mixed up AWS_ACCESS_KEY_ID works', 'mixed up AWS_SECRET_ACCESS_KEY refused', 'wrong clock AWS_ACCESS_KEY_ID unsure',
    ])
    assert.deepEqual(deadKeys(v.data).map((k) => k.key).sort(), ['AWS_SECRET_ACCESS_KEY', 'S3_KEY'])
  } finally {
    await s.stop()
  }
})
