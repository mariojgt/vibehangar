import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { noLocalPaths } from './no-local-paths.ts'
import { buildProgram } from './program.ts'

// The npm package: the program, what it is, and the licenses. Publish only this folder. The project itself is private in
// its package.json, so that npm refuses to publish everything by mistake.
const out = process.argv[2] ?? 'dist/npm'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const { outputs } = await buildProgram(join(out, 'cli.mjs'))

const REPO = 'https://github.com/mariojgt/vibehangar'
writeFileSync(join(out, 'package.json'), `${JSON.stringify({
  name: pkg.name,
  version: pkg.version,
  description: 'Every app you build with its repos, .env keys, services and domains, end-to-end encrypted. Command line and MCP server for AI tools.',
  keywords: ['mcp', 'mcp-server', 'dotenv', 'env', 'secrets', 'secrets-manager', 'end-to-end-encryption', 'self-hosted', 'cli', 'claude', 'cursor', 'codex'],
  homepage: 'https://vibehangar.com',
  bugs: `${REPO}/issues`,
  // npm compares this with the place that publishes, letter by letter.
  repository: { type: 'git', url: `git+${REPO}.git` },
  author: 'THEDEVREALM LIMITED (https://thedevrealm.com)',
  license: pkg.license,
  type: 'module',
  bin: { vibehangar: 'cli.mjs' },
  files: ['cli.mjs', 'THIRD-PARTY.txt'],
  engines: { node: '>=22' },
}, null, 2)}\n`)
copyFileSync('LICENSE', join(out, 'LICENSE'))
copyFileSync('docs/npm-page.md', join(out, 'README.md'))

// What is built in belongs to others, who want their license to go along with it.
const used = new Set(Object.values(outputs).flatMap((o) => Object.entries(o.inputs)).filter(([, x]) => x.bytesInOutput > 0)
  .flatMap(([file]) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0] ?? []))
const parts = [...used].sort().map((folder) => {
  const p = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name: string; version: string; license?: string }
  const file = readdirSync(folder).find((f) => /^licen[cs]e(\.|$)/i.test(f))
  if (!file && !p.license) throw new Error(`${p.name} does not say which license it has.`)
  return `${p.name} ${p.version}\n\n${file ? readFileSync(join(folder, file), 'utf8').trim() : `License: ${p.license}`}\n`
})
writeFileSync(join(out, 'THIRD-PARTY.txt'), `cli.mjs has these packages built in.\n\n${parts.join(`\n${'-'.repeat(80)}\n\n`)}`)
noLocalPaths(out)
console.log(`Built ${out} with vibehangar ${pkg.version}`)
