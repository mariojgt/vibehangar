import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { importScan } from '../cli/folders.ts'
import { scanProject } from '../cli/scan.ts'
import { createVault } from '../shared/auth.ts'
import { appGraph, portfolioGraph } from '../shared/graph.ts'
import type { Scan } from '../shared/import.ts'
import { toData, type App, type Entity } from '../shared/model.ts'
import { guesses, hintAt, relate, relatedTo, sayGuess, setRelated, setUnrelated, together } from '../shared/related.ts'
import { startServer } from './helpers.ts'

const at = { rev: 1, updatedAt: 1, hasSecret: false }
const app = (id: string, name: string, more: Partial<App> = {}) => ({ ...at, id, kind: 'app' as const, name, slug: name.toLowerCase().replace(/\W+/g, '-'), status: 'live' as const, ...more })
const data = (...list: (Entity & { id: string })[]) => toData(list.map((x) => ({ ...at, ...x })) as never)
const said = (file: string, text: string) => ({ envs: [], said: [{ file, text }] })
type D = ReturnType<typeof data>
/** They are sorted by name there. */
const by = (d: D, id: string) => d.apps.find((x) => x.id === id)!
const hint = (d: D, scan: Parameters<typeof hintAt>[3]) => hintAt(d, by(d, 'a'), by(d, 'b'), scan)

test('a link counts from both sides', () => {
  const d = data(app('a', 'Sentinel', { related: ['b', 'gone', 'a'] }), app('b', 'PentestKit'), app('c', 'Third'))
  assert.deepEqual(relatedTo(d, by(d, 'a')).map((x) => x.id), ['b'])
  assert.deepEqual(relatedTo(d, by(d, 'b')).map((x) => x.id), ['a'])
  assert.deepEqual(relatedTo(d, by(d, 'c')), [])
  const e = data(app('a', 'One', { related: ['c'] }), app('b', 'Two'), app('c', 'Three'))
  assert.deepEqual(together(e, ['a', 'b', 'c'].map((id) => by(e, id))).map((x) => x.id), ['a', 'c', 'b'])
})

test('the notes of a project tell which other app it works with', () => {
  const d = data(app('a', 'Sentinel'), app('b', 'PentestKit'))
  assert.deepEqual(hint(d, said('AGENTS.md', 'Its sister is PentestKit. Start pentest-kit first.')), { appId: 'b', how: 'said', from: 'AGENTS.md' })
  assert.equal(hint(d, said('README.md', 'We once read about PentestKit.')), undefined, 'one mention says little')
  assert.equal(hint(d, said('README.md', 'pentestkits and mypentestkit')), undefined, 'only whole words')
  for (const name of ['Next.js', 'Supabase', 'Dashboard', 'Blog', 'Web app']) {
    assert.equal(hint(data(app('a', 'Sentinel'), app('b', name)), said('README.md', `${name}, ${name} and ${name} again`)), undefined, name)
  }
  assert.equal(hint(data(app('a', 'Acme Shop'), app('b', 'Acme')), said('README.md', 'Acme Acme Acme')), undefined, 'its own name')
})

test('the same name with another ending, and an address in a variable', () => {
  assert.equal(hint(data(app('a', 'tidewatch-web'), app('b', 'tidewatch-api')), { envs: [], said: [] })?.how, 'name')
  assert.equal(hint(data(app('a', 'my-app'), app('b', 'my-api')), { envs: [], said: [] }), undefined)
  const d = data(app('a', 'Front'), app('b', 'Motor'), { kind: 'environment', appId: 'b', name: 'production', type: 'production', url: 'https://api.motor.example/' } as never, { kind: 'domain', name: 'front.example', appIds: ['a'], cost: null, autoRenew: true } as never)
  const env = (value: string) => ({ said: [], envs: [{ file: '.env', name: 'local', type: 'local' as const, pairs: [{ key: 'API_URL', value }] }] }) as never
  assert.deepEqual(hint(d, env('https://api.motor.example/v1')), { appId: 'b', how: 'address', from: 'API_URL' })
  assert.deepEqual(hint(d, env('postgres://someone@api.motor.example:5432/x')), { appId: 'b', how: 'address', from: 'API_URL' })
  for (const value of ['https://front.example', 'https://other.example/?x=api.motor.example', 'motor']) assert.equal(hint(d, env(value)), undefined, value)
})

test('each pair is asked about once, and never again after an answer', () => {
  const hints = (id: string) => [{ appId: id, how: 'said' as const, from: 'README.md' }]
  const both = data(app('a', 'One', { hints: hints('b') }), app('b', 'Two', { hints: hints('a') }))
  assert.equal(guesses(both).length, 1)
  assert.equal(sayGuess(guesses(both)[0]!), 'README.md of One mentions Two.')
  assert.equal(guesses(data(app('a', 'One', { hints: hints('b') }), app('b', 'Two', { related: ['a'] }))).length, 0)
  assert.equal(guesses(data(app('a', 'One', { hints: hints('b') }), app('b', 'Two', { notNeeded: ['related:a'] }))).length, 0)
  assert.equal(guesses(data(app('a', 'One', { hints: hints('b') }), app('b', 'Two', { status: 'archived' }))).length, 0)
  assert.equal(guesses(data(app('a', 'One', { hints: hints('gone') }))).length, 0)
})

test('the maps show what belongs together', () => {
  const d = data(app('a', 'Alpha'), app('x', 'Between'), app('b', 'Gamma', { related: ['a'] }))
  const one = appGraph(d, by(d, 'a'))
  assert.ok(one.nodes.some((n) => n.id === 'app:b' && n.type === 'app'))
  assert.ok(one.edges.some((e) => e.from === 'app:a' && e.to === 'app:b' && e.label === 'works with'))
  const all = portfolioGraph(d)
  assert.deepEqual(all.edges.map((e) => [e.from, e.to].sort().join()), ['a,b'])
  const y = (id: string) => all.nodes.find((n) => n.id === id)!.y
  assert.ok(Math.abs(y('a') - y('b')) < Math.abs(y('a') - y('x')), 'next to each other')
})

test('scanning a website and its backend finds the pair, and keeps the answer', async (t) => {
  const s = await startServer()
  const root = mkdtempSync(join(tmpdir(), 'related-'))
  t.after(() => (s.stop(), rmSync(root, { recursive: true, force: true })))
  const files: Record<string, string> = {
    'lighthouse/package.json': '{"dependencies":{"next":"16"}}', 'lighthouse/AGENTS.md': 'The website. Its sister repo, HarbourKit, does the work.\nHarbourKit runs on Fly.io.', 'lighthouse/.env.example': 'WORKER_URL=\n',
    'harbourkit/requirements.txt': 'fastapi', 'harbourkit/README.md': 'Words that only this file has: marmalade.', 'harbourkit/fly.worker.toml': 'app = "harbour-worker"\n[env]\n', 'harbourkit/fly.access.toml': "app = 'harbour-access'\n",
    'third/package.json': '{}', 'third/README.md': 'Something else.',
  }
  for (const [name, text] of Object.entries(files)) (mkdirSync(join(root, name, '..'), { recursive: true }), writeFileSync(join(root, name), text))
  const { vault } = await createVault(s.url, 'test-code', 'pw')
  const scanAll = async () => {
    const saved = new Map<string, Scan>()
    for (const x of ['lighthouse', 'harbourkit', 'third']) await importScan(vault, scanProject(join(root, x)), { saved })
    return (await relate(vault, saved)).map(sayGuess)
  }
  const one = (name: string) => vault.data.apps.find((a) => a.name === name)!
  const asks = ['AGENTS.md of lighthouse mentions harbourkit.']
  assert.deepEqual(await scanAll(), asks)
  assert.deepEqual(one('harbourkit').needs?.hosted, [{ provider: 'fly', id: 'harbour-access' }, { provider: 'fly', id: 'harbour-worker' }])
  assert.ok(vault.data.services.some((x) => x.provider === 'fly'))
  assert.ok(!JSON.stringify(vault.data).includes('marmalade'), 'the text of the files is not saved')
  const before = JSON.stringify(vault.data)
  assert.deepEqual(await relate(vault, new Map()), [])
  assert.equal(JSON.stringify(vault.data), before)

  await setUnrelated(vault, one('harbourkit').id, one('lighthouse').id)
  assert.deepEqual(await scanAll(), [], 'a no counts from both sides')
  await setRelated(vault, one('lighthouse').id, [one('harbourkit').id])
  assert.deepEqual(relatedTo(vault.data, one('harbourkit')).map((a) => a.name), ['lighthouse'])
  assert.deepEqual(await scanAll(), [])
  // Taken away from the side that does not hold the link, next to a new one.
  await setRelated(vault, one('harbourkit').id, [one('third').id])
  assert.deepEqual([relatedTo(vault.data, one('lighthouse')), relatedTo(vault.data, one('third')).map((a) => a.name)], [[], ['harbourkit']])
})
