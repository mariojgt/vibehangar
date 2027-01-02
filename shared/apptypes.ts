import { FRAMEWORKS } from './frameworks.ts'
import { APP_TYPES, type App, type AppType } from './model.ts'

/** What each type is called. */
export const TYPE_NAME: Record<AppType, string> = { web: 'Website', android: 'Android', ios: 'iPhone and iPad', desktop: 'Computer', server: 'Backend', extension: 'Extension', game: 'Game', tool: 'Tool' }

const words = (names: string) => names.split(', ')
/** What an app that is made with this is. Libraries such as Prisma or Tailwind do not say. */
const SAYS: Partial<Record<AppType | 'phones', string[]>> = {
  web: words('Next.js, Nuxt, SvelteKit, Astro, Remix, React Router, TanStack Start, Gatsby, Qwik, Angular, Docusaurus, VitePress, Eleventy, Hugo, Jekyll, SolidStart, Analog, RedwoodJS, Ember, Starlight, Leptos, Yew, Dioxus, React, Vue, Svelte, Solid, Preact, Lit, Alpine.js, htmx, Laravel, Inertia, Filament, Livewire, Symfony, CodeIgniter, CakePHP, Yii, WordPress, Django, Rails, Phoenix, Streamlit, Gradio, Statamic, Craft CMS, Drupal, Wagtail, Payload, Ghost, Vite, HTML'),
  phones: words('Expo, React Native, Flutter, Capacitor, Ionic, NativeScript'),
  desktop: words('Tauri, Electron, Wails'),
  server: words('NestJS, Express, Fastify, Hono, Koa, Elysia, AdonisJS, FastAPI, Flask, Sinatra, Gin, Echo, Fiber, Axum, Actix, Spring Boot, Rocket, Ktor, Quarkus, Celery, Strapi, Keystone, Medusa'),
  extension: words('Browser extension, VS Code extension, Raycast extension, Obsidian plugin, Figma plugin, WordPress plugin, WordPress theme'),
  game: words('Phaser, Bevy, Godot, Unity, PlayCanvas, Pygame, Unreal, GameMaker'),
  tool: words('Discord bot, Telegram bot, MCP'),
}
const BY_NAME = new Map(Object.entries(SAYS).flatMap(([type, names]) => names.map((n) => [n.toLowerCase(), type as AppType | 'phones'] as const)))
/** A language alone says that it is a program, and no more. */
const LANGUAGE = new Set(words('TypeScript, JavaScript, Python, PHP, Ruby, Go, Rust, Elixir, Java, C/C++, Deno, Bun, .NET, Dart, Scala, Zig, Lua, Shell, Kotlin, Swift').map((x) => x.toLowerCase()))

/** What the code says an app is, from the names of what it is made with and its settings for Android and iPhone. Nothing when that is not clear. */
export function guessTypes({ stack = [], phones, needs }: Pick<App, 'stack' | 'phones' | 'needs'>): AppType[] {
  const names = stack.map((s) => s.toLowerCase())
  const says = new Set(names.flatMap((n) => BY_NAME.get(n) ?? []))
  const out = new Set<AppType>()
  if (phones?.android) out.add('android')
  if (phones?.ios) out.add('ios')
  const onPhones = out.size > 0
  if (says.has('phones') && !onPhones) out.add('android').add('ios')
  // Before anybody read the code, Swift most likely means an iPhone. After that it is a program for the Mac.
  if (names.includes('swift') && !out.size) out.add(needs ? 'desktop' : 'ios')
  for (const t of ['desktop', 'extension', 'game', 'server'] as const) if (says.has(t)) out.add(t)
  // The same libraries draw the inside of apps for phones, computers and browsers. Those with Capacitor usually have a website too.
  const inside = says.has('desktop') || says.has('extension') || says.has('game') || names.some((n) => ['expo', 'react native', 'flutter', 'nativescript'].includes(n))
  if (says.has('web') && !inside) out.add('web')
  if (!out.size && says.has('tool')) out.add('tool')
  if (!out.size && names.some((n) => LANGUAGE.has(n))) out.add(names.includes('docker') ? 'server' : 'tool')
  return APP_TYPES.filter((t) => out.has(t))
}
/** What the user said it is, or else what the code says. */
export const typesOf = (a: App): AppType[] => (a.types?.length ? APP_TYPES.filter((t) => a.types!.includes(t)) : guessTypes(a))
export const sayTypes = (a: App): string => typesOf(a).map((t) => TYPE_NAME[t]).join(', ')

/** All categories that the user made, by name. Two that only differ in capital letters are one. */
export function categoriesOf(apps: App[]): { name: string; count: number }[] {
  const all = new Map<string, { name: string; count: number }>()
  for (const a of apps) for (const name of new Set(a.labels)) {
    const same = all.get(name.toLowerCase())
    if (same) same.count++
    else all.set(name.toLowerCase(), { name, count: 1 })
  }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
}
export const hasCategory = (a: App, name: string): boolean => !!a.labels?.some((l) => l.toLowerCase() === name.toLowerCase())
/** From a line such as "Work, Side projects", without doubles. */
export const readCategories = (text: string): string[] => [...new Map(text.split(',').map((s) => s.trim().slice(0, 40)).filter(Boolean).map((s) => [s.toLowerCase(), s])).values()].slice(0, 20)

/** Frameworks that say nothing about the type, for a test that no new one is forgotten. */
export const unsaid = (): string[] => FRAMEWORKS.map((f) => f.name).filter((n) => !BY_NAME.has(n.toLowerCase()) && !LANGUAGE.has(n.toLowerCase()))
