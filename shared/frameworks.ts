/** What apps are built with. A scan looks for these, and the app shows their logos by name. */
export interface Framework {
  name: string
  /** Names of packages that reveal it. Packages from other languages than JavaScript and PHP start with the language, such as "py:django". */
  pkg?: RegExp
  /** Files or folders in the project that reveal it. */
  files?: string[]
  /** Left out when one of these was found too, because they already say it. */
  partOf?: string[]
}

export const FRAMEWORKS: Framework[] = [
  // Web
  { name: 'Next.js', pkg: /^next$/ }, { name: 'Nuxt', pkg: /^nuxt$/ }, { name: 'SvelteKit', pkg: /^@sveltejs\/kit$/ }, { name: 'Astro', pkg: /^astro$/ }, { name: 'Remix', pkg: /^@remix-run\/react$/ },
  { name: 'React Router', pkg: /^@react-router\/(dev|node|serve)$/ }, { name: 'TanStack Start', pkg: /^@tanstack\/(react|solid)-start$/ }, { name: 'Gatsby', pkg: /^gatsby$/ }, { name: 'Qwik', pkg: /^@(builder\.io\/qwik|qwik\.dev\/core)$/ },
  { name: 'Angular', pkg: /^@angular\/core$/ }, { name: 'Docusaurus', pkg: /^@docusaurus\/core$/ }, { name: 'VitePress', pkg: /^vitepress$/ }, { name: 'Eleventy', pkg: /^@11ty\/eleventy$/ },
  { name: 'Hugo', files: ['hugo.toml', 'hugo.yaml'] }, { name: 'Jekyll', pkg: /^rb:(jekyll|github-pages)$/ },
  // Phones and desktops
  { name: 'Expo', pkg: /^expo$/ }, { name: 'React Native', pkg: /^react-native$/, partOf: ['Expo'] }, { name: 'Ionic', pkg: /^@ionic\/(react|vue|angular|core)$/ }, { name: 'Capacitor', pkg: /^@capacitor\/core$/ },
  { name: 'Flutter', pkg: /^dart:flutter$/ }, { name: 'Tauri', pkg: /^@tauri-apps\/api$|^rs:tauri$/, files: ['src-tauri'] }, { name: 'Electron', pkg: /^electron$/ },
  { name: 'Kotlin', files: ['build.gradle.kts', 'settings.gradle.kts'] }, { name: 'Swift', files: ['Package.swift'] },
  // Libraries that say what the front is made with
  { name: 'React', pkg: /^react$/, partOf: ['Next.js', 'Expo', 'React Native', 'Remix', 'React Router', 'Gatsby', 'TanStack Start', 'Docusaurus'] }, { name: 'Vue', pkg: /^vue$/, partOf: ['Nuxt', 'VitePress'] }, { name: 'Svelte', pkg: /^svelte$/, partOf: ['SvelteKit'] },
  { name: 'Solid', pkg: /^solid-js$/ }, { name: 'Preact', pkg: /^preact$/ }, { name: 'Lit', pkg: /^lit$/ }, { name: 'Alpine.js', pkg: /^alpinejs$/ }, { name: 'htmx', pkg: /^htmx\.org$/ },
  // Servers
  { name: 'Laravel', pkg: /^laravel\/framework$/ }, { name: 'Inertia', pkg: /^inertiajs\/inertia-laravel$|^@inertiajs\// }, { name: 'Filament', pkg: /^filament\/filament$/ }, { name: 'Livewire', pkg: /^livewire\/livewire$/, partOf: ['Filament'] },
  { name: 'Symfony', pkg: /^symfony\/framework-bundle$/ }, { name: 'CodeIgniter', pkg: /^codeigniter4\/framework$/ }, { name: 'WordPress', pkg: /^(johnpbloch|roots)\/wordpress$/, files: ['wp-config.php', 'wp-content'] },
  { name: 'NestJS', pkg: /^@nestjs\/core$/ }, { name: 'Express', pkg: /^express$/, partOf: ['NestJS'] }, { name: 'Fastify', pkg: /^fastify$/ }, { name: 'Hono', pkg: /^hono$/ }, { name: 'Koa', pkg: /^koa$/ }, { name: 'Elysia', pkg: /^elysia$/ }, { name: 'AdonisJS', pkg: /^@adonisjs\/core$/ },
  { name: 'Django', pkg: /^py:django$/, files: ['manage.py'] }, { name: 'FastAPI', pkg: /^py:fastapi$/ }, { name: 'Flask', pkg: /^py:flask$/ }, { name: 'Streamlit', pkg: /^py:streamlit$/ },
  { name: 'Rails', pkg: /^rb:rails$/ }, { name: 'Sinatra', pkg: /^rb:sinatra$/ }, { name: 'Phoenix', pkg: /^ex:phoenix$/ },
  { name: 'Gin', pkg: /^go:github\.com\/gin-gonic\/gin$/ }, { name: 'Echo', pkg: /^go:github\.com\/labstack\/echo/ }, { name: 'Fiber', pkg: /^go:github\.com\/gofiber\/fiber/ },
  { name: 'Axum', pkg: /^rs:axum$/ }, { name: 'Actix', pkg: /^rs:actix-web$/ }, { name: 'Spring Boot', pkg: /^jvm:org\.springframework\.boot/ },
  // Content and shops
  { name: 'Payload', pkg: /^payload$/ }, { name: 'Strapi', pkg: /^@strapi\/strapi$/ }, { name: 'Sanity', pkg: /^(sanity|next-sanity|@sanity\/client)$/ }, { name: 'Medusa', pkg: /^@medusajs\/(medusa|framework)$/ }, { name: 'Ghost', pkg: /^ghost$/ },
  // Games and 3D
  { name: 'Three.js', pkg: /^three$/ }, { name: 'Babylon.js', pkg: /^(@babylonjs\/core|babylonjs)$/ }, { name: 'PixiJS', pkg: /^pixi\.js$/ }, { name: 'Phaser', pkg: /^phaser$/ }, { name: 'Bevy', pkg: /^rs:bevy$/ },
  { name: 'Godot', files: ['project.godot'] }, { name: 'Unity', files: ['ProjectSettings/ProjectVersion.txt'] },
  // Data and sign-in
  { name: 'Prisma', pkg: /^(@prisma\/client|prisma)$/ }, { name: 'Drizzle', pkg: /^drizzle-orm$/ }, { name: 'tRPC', pkg: /^@trpc\/server$/ }, { name: 'GraphQL', pkg: /^graphql$/ }, { name: 'Better Auth', pkg: /^better-auth$/ }, { name: 'Auth.js', pkg: /^(next-auth|@auth\/core)$/ },
  // AI
  { name: 'AI SDK', pkg: /^ai$/ }, { name: 'LangChain', pkg: /^(langchain|@langchain\/core|py:langchain)$/ }, { name: 'MCP', pkg: /^(@modelcontextprotocol\/sdk|py:mcp|py:fastmcp|laravel\/mcp)$/ },
  // Looks
  { name: 'Tailwind', pkg: /^tailwindcss$/ }, { name: 'shadcn/ui', files: ['components.json'] }, { name: 'MUI', pkg: /^@mui\/material$/ }, { name: 'Chakra UI', pkg: /^@chakra-ui\/react$/ }, { name: 'Bootstrap', pkg: /^bootstrap$/ },
  // Languages and tools
  { name: 'TypeScript', pkg: /^typescript$/, files: ['tsconfig.json'] }, { name: 'Python', files: ['pyproject.toml', 'requirements.txt', 'Pipfile', 'manage.py'] }, { name: 'PHP', files: ['composer.json'], partOf: ['Laravel', 'Symfony', 'WordPress', 'CodeIgniter'] },
  { name: 'Ruby', files: ['Gemfile'], partOf: ['Rails', 'Jekyll', 'Expo', 'React Native'] }, { name: 'Go', files: ['go.mod'] }, { name: 'Rust', files: ['Cargo.toml'] }, { name: 'Elixir', files: ['mix.exs'], partOf: ['Phoenix'] },
  { name: 'Java', files: ['pom.xml'] }, { name: 'C/C++', files: ['CMakeLists.txt'] }, { name: 'Deno', files: ['deno.json', 'deno.jsonc'] }, { name: 'Bun', files: ['bun.lock', 'bun.lockb'] },
  { name: 'Turborepo', files: ['turbo.json'] }, { name: 'Nx', files: ['nx.json'] }, { name: 'Vite', pkg: /^vite$/, partOf: ['SvelteKit', 'Astro', 'Nuxt', 'Laravel', 'Remix', 'React Router', 'TanStack Start', 'VitePress', 'Qwik'] }, { name: 'Docker', files: ['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'] },
]

export function findFrameworks(packages: Iterable<string>, hasFile: (path: string) => boolean): string[] {
  const names = [...packages]
  const found = FRAMEWORKS.filter((f) => f.files?.some(hasFile) || (f.pkg && names.some((n) => f.pkg!.test(n))))
  const all = new Set(found.map((f) => f.name))
  return found.filter((f) => !f.partOf?.some((x) => all.has(x))).map((f) => f.name)
}

const lines = (text: string, re: RegExp, lang: string): string[] => [...text.matchAll(re)].map((m) => `${lang}:${m[1]!.toLowerCase()}`)

/** The packages that a project file of another language than JavaScript and PHP asks for. Good enough to recognise names, not a full parser. */
export function packagesIn(file: string, text: string): string[] {
  const name = file.slice(file.lastIndexOf('/') + 1)
  // Empty lines and very long ones say nothing, and would make the patterns below slow.
  text = text.split('\n').filter((l) => l.length < 500 && l.trim()).join('\n')
  if (/^requirements[\w.-]*\.txt$/.test(name)) return lines(text, /^\s*([A-Za-z][\w.-]*)/gm, 'py')
  if (name === 'pyproject.toml' || name === 'Pipfile') return [...lines(text, /^\s*["']([A-Za-z][\w.-]*)[^"'\n]*["']\s*,?\s*(?:#.*)?$/gm, 'py'), ...lines(text, /["']([A-Za-z][\w.-]*)(?:\[[^\]\n]*\])?\s*[<>=~!][^"'\n]*["']/g, 'py'), ...lines(text, /^([A-Za-z][\w.-]*)\s*=\s*["'{]/gm, 'py')]
  if (name === 'Gemfile') return lines(text, /^\s*gem\s+["']([\w-]+)["']/gm, 'rb')
  if (name === 'go.mod') return lines(text, /^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/[\w./-]+)\s+v\d/gm, 'go')
  if (name === 'Cargo.toml') return lines(/^\s*\[(?:workspace\.)?(?:[\w-]+-)?dependencies[^\]]*\][\s\S]*/m.exec(text)?.[0] ?? '', /^\s*(?:\[(?:[\w-]+-)?dependencies\.)?([a-z][\w-]*)(?:\s*=|\])/gm, 'rs')
  if (name === 'pubspec.yaml') return lines(text, /^ {2}([a-z][\w]*):/gm, 'dart')
  if (name === 'mix.exs') return lines(text, /\{:([a-z_]+),/g, 'ex')
  if (name === 'pom.xml') return lines(text, /<groupId>([\w.-]+)<\/groupId>/g, 'jvm')
  if (/^build\.gradle(\.kts)?$/.test(name)) return lines(text, /["']([a-z][\w-]*(?:\.[\w-]+)+)[:"']/g, 'jvm')
  return []
}
