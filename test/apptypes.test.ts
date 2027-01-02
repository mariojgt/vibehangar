import assert from 'node:assert/strict'
import { test } from 'node:test'
import { categoriesOf, guessTypes, hasCategory, readCategories, sayTypes, TYPE_NAME, typesOf, unsaid } from '../shared/apptypes.ts'
import { find, findable } from '../shared/find.ts'
import { findFrameworks } from '../shared/frameworks.ts'
import { mend } from '../shared/mend.ts'
import { APP_TYPES, toData, type App, type AppType, type Needs, type Rec } from '../shared/model.ts'

const app = (x: Partial<App>): App => ({ kind: 'app', name: 'X', slug: 'x', status: 'live', ...x })
const needs: Needs = { at: 1, tools: [], local: [], keys: [], optional: [], commands: [], files: [], phones: {} }

test('the code says what an app is', () => {
  for (const [stack, want, more] of [
    [['Next.js', 'Tailwind', 'TypeScript'], 'web'], [['Laravel', 'Vue', 'Inertia'], 'web'], [['laravel'], 'web'], [['HTML'], 'web'], [['JavaScript', 'HTML'], 'web'],
    [['Expo', 'React Native'], 'android ios'], [['Flutter'], 'android', { phones: { android: { id: 'a.b' } } }], [['Next.js', 'Capacitor'], 'web android', { phones: { android: {} } }], [['Kotlin'], 'android', { phones: { android: {} } }],
    [['Swift'], 'ios'], [['Swift'], 'desktop', { needs }], [['Swift'], 'ios', { needs, phones: { ios: { id: 'a.b' } } }],
    [['Tauri', 'React', 'Rust'], 'desktop'], [['Electron', 'Next.js', 'Hono'], 'desktop server'], [['Browser extension', 'Svelte'], 'extension'], [['Unity', '.NET'], 'game'], [['Godot'], 'android game', { phones: { android: {} } }],
    [['NestJS', 'Prisma'], 'server'], [['Next.js', 'FastAPI'], 'web server'], [['Python', 'Docker'], 'server'], [['Discord bot', 'TypeScript'], 'tool'], [['MCP', 'React'], 'web'], [['Python'], 'tool'], [['Go'], 'tool'],
    [[], ''], [['Something else'], ''], [['Prisma'], ''],
  ] as [string[], string, Partial<App>?][]) assert.equal(guessTypes(app({ stack, ...more })).join(' '), want, stack.join(', '))
  assert.deepEqual(findFrameworks([], () => false, ['index.html', 'app.js', 'more.js']), ['JavaScript', 'HTML'])
  assert.deepEqual(findFrameworks([], () => false, ['app.js', 'test/report/index.html']), ['JavaScript'])
})

test('no framework is forgotten: those that say nothing about the type are known', () => {
  // A new framework fails here until somebody decided which type it is, or that it does not say.
  assert.deepEqual(unsaid(), [
    'Sanity', 'Three.js', 'Babylon.js', 'PixiJS', 'React Three Fiber', 'Prisma', 'Drizzle', 'tRPC', 'GraphQL', 'Better Auth', 'Auth.js', 'AI SDK', 'LangChain', 'LangGraph', 'LlamaIndex', 'Mastra', 'CrewAI', 'Pydantic AI',
    'Claude Agent SDK', 'OpenAI Agents', 'PyTorch', 'TensorFlow', 'Tailwind', 'shadcn/ui', 'MUI', 'Chakra UI', 'Bootstrap', 'Ant Design', 'Mantine', 'HeroUI', 'Vuetify', 'Quasar', 'Solana', 'Solidity', 'Terraform', 'Turborepo', 'Nx', 'Docker',
  ])
  assert.deepEqual(Object.keys(TYPE_NAME), APP_TYPES)
})

test('what the user says counts more, and categories are their own', () => {
  const a = app({ stack: ['Next.js'], types: ['tool', 'server'], labels: ['Work', 'work ', 'Side projects'] })
  assert.deepEqual([typesOf(a), sayTypes(a), typesOf({ ...a, types: [] })], [['server', 'tool'], 'Backend, Tool', ['web']])
  assert.deepEqual(readCategories(' Work, work,, Side projects , '), ['work', 'Side projects'])
  assert.deepEqual(categoriesOf([app({ labels: ['Work'] }), app({ labels: ['work', 'Art'] }), app({})]), [{ name: 'Art', count: 1 }, { name: 'Work', count: 2 }])
  assert.deepEqual([hasCategory(a, 'WORK'), hasCategory(a, 'Wor')], [true, false])

  // What another program saved cannot break the page, and a type of a newer version is left out.
  const odd = mend({ kind: 'app', name: 'X', slug: 'x', status: 'live', types: ['web', 'hologram', 4] as AppType[], labels: ['Work', 7] as string[] }) as App
  assert.deepEqual([odd.types, odd.labels], [['web'], ['Work']])

  const d = toData([{ ...app({ name: 'Panela', stack: ['Expo'], labels: ['Kitchen'] }), id: 'a', rev: 1, updatedAt: 1, hasSecret: false }, { ...app({ name: 'Shop', slug: 'shop', stack: ['Astro'] }), id: 'b', rev: 1, updatedAt: 1, hasSecret: false }] as Rec<App>[])
  for (const [q, want] of [['android', 'Panela'], ['phone app', 'Panela'], ['kitchen', 'Panela'], ['website', 'Shop']]) assert.equal(find(findable(d), q!, 5)[0]?.title, want, q)
})
