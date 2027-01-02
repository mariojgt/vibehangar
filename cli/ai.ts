import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { CLIENTS } from '../shared/clients.ts'
import { holdsValue } from '../shared/dotenv.ts'
import type { AiSetup, Computer } from '../shared/model.ts'
import { looksSensitive } from '../shared/providers.ts'
import type { Vault } from '../shared/vault.ts'
import { settingsFile } from './connect.ts'
import { computerName } from './files.ts'
import { ls, read, texts } from './needs.ts'

/** Reads how AI tools are set up, in a project or on this computer. Only names leave this file: keys that stand in the settings are reported, never kept. */

const SETTINGS: { file: string; at: string }[] = [
  { file: '.mcp.json', at: 'mcpServers' }, { file: '.cursor/mcp.json', at: 'mcpServers' }, { file: '.vscode/mcp.json', at: 'servers' },
  { file: '.gemini/settings.json', at: 'mcpServers' }, { file: '.roo/mcp.json', at: 'mcpServers' }, { file: '.kiro/settings/mcp.json', at: 'mcpServers' },
  { file: '.amazonq/mcp.json', at: 'mcpServers' }, { file: '.junie/mcp/mcp.json', at: 'mcpServers' }, { file: '.zed/settings.json', at: 'context_servers' },
  { file: 'opencode.json', at: 'mcp' }, { file: 'opencode.jsonc', at: 'mcp' }, { file: '.claude/settings.json', at: 'mcpServers' }, { file: '.claude/settings.local.json', at: 'mcpServers' },
]
const CODEX = '.codex/config.toml'
const GUIDES = [
  'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', '.cursorrules', '.windsurfrules', '.clinerules', '.goosehints', '.rules', '.github/copilot-instructions.md', '.junie/guidelines.md',
]
const GUIDE_FOLDERS = ['.cursor/rules', '.windsurf/rules', '.clinerules', '.roo/rules', '.kiro/steering', '.github/instructions', '.amazonq/rules', '.claude/rules']
const SKILLS: { folder: string; type: AiSetup['skills'][number]['type'] }[] = [
  { folder: '.claude/skills', type: 'skill' }, { folder: '.agents/skills', type: 'skill' }, { folder: '.codex/skills', type: 'skill' }, { folder: '.cursor/skills', type: 'skill' },
  { folder: '.claude/agents', type: 'agent' }, { folder: '.cursor/agents', type: 'agent' }, { folder: '.opencode/agent', type: 'agent' },
  { folder: '.claude/commands', type: 'command' }, { folder: '.cursor/commands', type: 'command' }, { folder: '.opencode/command', type: 'command' }, { folder: '.github/prompts', type: 'command' },
]

/** Nobody writes a line like this by hand. */
const LONG = 20_000
/** Settings in a project are short. Those of a whole computer hold years of history. */
const PROJECT_FILE = 300_000
const OWN_FILE = 50_000_000

/** Keys that can be told by how they begin. */
const KNOWN: [RegExp, string][] = [
  [/\bsk-ant-[\w-]{20,}/, 'Anthropic key'], [/\b[sr]k_live_\w{16,}/, 'Stripe live key'], [/\b[sr]k_test_\w{16,}/, 'Stripe test key'], [/\bwhsec_[\w+/=]{20,}/, 'Webhook secret'],
  [/\bsk-(?:proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{32,}/, 'AI provider key'], [/\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}/, 'GitHub token'], [/\bglpat-[\w-]{20,}/, 'GitLab token'],
  [/\bsbp_[a-z0-9]{30,}|\bsb_secret_\w{20,}/, 'Supabase key'], [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'AWS access key'], [/\bAIza[\w-]{35}/, 'Google API key'], [/\bxox[abeprs]-[\w-]{20,}/, 'Slack token'],
  [/\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}/, 'Resend key'], [/\bnpm_[A-Za-z0-9]{36}/, 'npm token'], [/\bSG\.[\w-]{20,}\.[\w-]{30,}/, 'SendGrid key'], [/\bntn_[A-Za-z0-9]{40,}/, 'Notion token'], [/\blin_api_\w{30,}/, 'Linear key'],
  [/\bfigd_[\w-]{30,}/, 'Figma token'], [/\bhf_[A-Za-z0-9]{30,}/, 'Hugging Face token'], [/\bdop_v1_[a-f0-9]{40,}/, 'DigitalOcean token'], [/\b(?:vhgr|apptrk)_[0-9a-f]{20}_/, 'Vibehangar token'], [/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/, 'Private key'],
]

/** JSON as editors write it: with comments, and commas after the last item. */
export function looseJson(text: string): Record<string, unknown> {
  let out = ''
  // A comma and the space after it wait here until it is clear that something follows.
  let comma = ''
  const put = (x: string) => {
    out += comma + x
    comma = ''
  }
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '"') {
      const start = i++
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      put(text.slice(start, i + 1))
    } else if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i)
      i = end === -1 ? text.length : end - 1
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 1
    } else if (c === ',') {
      put('')
      comma = ','
    } else if (c === '}' || c === ']') {
      comma = ''
      out += c
    } else if (comma && /\s/.test(c)) comma += c
    else put(c)
  }
  try {
    const j: unknown = JSON.parse(out)
    return isObject(j) ? j : {}
  } catch {
    return {}
  }
}
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/** An object without anything in it. A name such as "constructor" in a file is then only a name. */
const bare = <T>() => Object.create(null) as Record<string, T>

/** The servers in Codex's settings. Enough of TOML for what it writes there. */
function codexServers(text: string): Record<string, Record<string, unknown>> {
  const out = bare<Record<string, unknown>>()
  let into: Record<string, unknown> | undefined
  for (const line of text.split(/\r?\n/)) {
    if (line.length > LONG) continue
    const head = /^\s*\[mcp_servers\.("[^"]+"|[\w-]+)(?:\.(env|http_headers))?\]/.exec(line)
    if (head) {
      const server = (out[head[1]!.replaceAll('"', '')] ??= bare())
      into = head[2] ? ((server[head[2]] = bare()) as Record<string, unknown>) : server
      continue
    }
    if (/^\s*\[/.test(line)) into = undefined
    const set = into && /^\s*"?([\w-]+)"?\s*=\s*(.+)$/.exec(line)
    if (!set) continue
    const words = [...set[2]!.matchAll(/(?:(?<![\w-])([\w-]+)\s*=\s*)?"((?:[^"\\]|\\.)*)"/g)]
    into![set[1]!] = set[2]!.startsWith('[') ? words.map((w) => w[2]!) : set[2]!.startsWith('{') ? Object.fromEntries(words.map((w) => [w[1] ?? '', w[2]!])) : (words[0]?.[2] ?? '')
  }
  return out
}

/** A value that is written out, not one that is filled in from somewhere else, and not an example. */
function writtenOut(value: string): boolean {
  const v = value.replace(/^(?:Bearer|Basic|token)\s+/i, '').trim()
  return v.length >= 8 && !/\$[A-Za-z{(]|\{\{|\{(?:env|file|input):|^%\w+%$|<[^<>]*>|\.\.\.|\*{3}|x{5}/i.test(v) && !/^(?:your|my|insert|replace|change|example|dummy|test|todo|paste)[\s_-]?/i.test(v) && !/^https?:\/\/(?:localhost|127\.0\.0\.1)/.test(v)
}

const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : [])
/** A name to show, or something general when it could be a value that somebody put in the wrong place. */
const nameOr = (x: string, other = 'a key'): string => (/^-{0,2}[\w.-]{1,60}$/.test(x) && !holdsValue(x) ? x : other)

/** The command of a server, word for word. Some people write all of it in one string. */
function wordsOf(s: Record<string, unknown>): string[] {
  const nested = isObject(s.command) ? s.command : undefined
  const args = strings(s.args ?? nested?.args)
  const command = Array.isArray(s.command) ? strings(s.command) : [typeof s.command === 'string' ? s.command : String(nested?.path ?? '')]
  // A space can also be a part of the path of a known program.
  const first = /^(?:[a-z]:)?[\\/][^=]*[\\/](?:node|npx|bunx?|uvx?|python3?|docker|podman|deno|p?npm)(?:\.\w+)?$/i.test(command[0] ?? '') && !/\s-/.test(command[0]!) ? [command[0]!] : (command[0] ?? '').trim().split(/\s+/)
  return [...first, ...command.slice(1), ...args].slice(0, 200)
}

/** Options that stand alone, and options with a word after them. */
const ALONE = /=|^(?:-y|--yes|-q|--quiet|--silent|--bun|--no-install|--prefer-(?:online|offline)|--isolated|--refresh|--rm|-[itd]{1,3}|--init|--interactive|--tty|--detach|--privileged)$/
const WITH_ONE = /^(?:-p|--package|--from|--with|--python|-e|--env|--env-file|-v|--volume|--mount|--name|--network|--net|--publish|-w|--workdir|-u|--user|--entrypoint|--add-host|--platform|--pull|-m|--memory|--cpus)$/
/** The first word that is not an option. After an option nobody knows, the next word could be its value, and that could be a key. */
function firstName(words: string[]): string | undefined {
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    if (!w.startsWith('-')) return w
    if (WITH_ONE.test(w)) i++
    else if (!ALONE.test(w)) return undefined
  }
  return undefined
}

/** The address without the part that only one customer has, since whoever knows that is often let in. */
function hostOf(url: string): string | undefined {
  try {
    const { host } = new URL(url)
    if (/^localhost(:\d+)?$/.test(host)) return host
    if (!HOST.test(host)) return undefined
    const parts = host.split('.')
    const own = parts.findLastIndex((x) => holdsValue(x) || (x.length >= 20 && !x.includes('-')) || (x.length >= 14 && /\d/.test(x) && /[a-z]/i.test(x) && !x.includes('-')))
    const left = parts.slice(own + 1)
    return left.length > 1 ? left.join('.') : undefined
  } catch {
    return undefined
  }
}

/** What a server is: the package it starts, or the address it is at. Nothing after that name is looked at, since keys are often there. */
function whatRuns(s: Record<string, unknown>, words = wordsOf(s)): string | undefined {
  const url = [s.url, s.serverUrl, s.httpUrl].find((u) => typeof u === 'string') as string | undefined
  if (url) return hostOf(url)
  const program = words[0]?.split(/[\\/]/).pop()?.replace(/\.(cmd|exe)$/i, '') ?? ''
  let rest = words.slice(1)
  if (program === 'cmd' && /^\/c$/i.test(rest[0] ?? '')) return whatRuns({}, rest.slice(1))
  const name = (x: string | undefined, like: RegExp) => (x && x.length <= 80 && like.test(x) && !holdsValue(x) ? x : undefined)
  const starts = /^(npx|bunx|uvx|pnpx)$/.test(program)
  if (starts || /^(dlx|x|exec|tool)$/.test(rest[0] ?? '')) {
    if (!starts) rest = rest.slice(rest[0] === 'tool' && rest[1] === 'run' ? 2 : 1)
    return name(firstName(rest), /^(@[\w.-]+\/)?[a-z][\w.-]*(@[\w.^~-]+)?$/i)?.replace(/(.)@[\w.^~-]+$/, '$1')
  }
  if (/^(docker|podman)$/.test(program)) {
    const image = /^[a-z0-9.-]+(\/[\w.-]+)+(:[\w.-]+)?$/
    const found = name(rest[0] === 'run' ? firstName(rest.slice(1)) : undefined, image)
    // Two in a row: the first may be a value that somebody wrote after "-e NAME".
    return found && !image.test(rest[rest.indexOf(found) + 1] ?? '') ? found.replace(/:[\w.-]+$/, '') : program
  }
  return name(program, /^[\w.-]+$/)
}

/** The names of the keys that are written out in the settings of a server. */
function keysIn(s: Record<string, unknown>): string[] {
  const found: string[] = []
  for (const part of [s.env, s.environment, s.headers, s.http_headers, isObject(s.command) ? s.command.env : undefined, isObject(s.requestInit) ? s.requestInit.headers : undefined])
    for (const [key, value] of Object.entries(texts(part))) if ((looksSensitive(key) || /^(authorization|cookie|x-.*key)$/i.test(key)) && writtenOut(value)) found.push(nameOr(key))
  const args = wordsOf(s).flatMap((a) => a.split(/\s+/)).slice(0, 500)
  args.forEach((a, i) => {
    const option = /^--?([\w-]*(?:token|key|secret|password)[\w-]*)(?:=(.+))?$/i.exec(a)
    const value = option && (option[2] ?? args[i + 1] ?? '')
    if (option && writtenOut(value!) && !value!.startsWith('-')) found.push(nameOr(`--${option[1]}`))
    const set = /^([A-Za-z]\w*)=(.+)$/.exec(a)
    if (set && looksSensitive(set[1]!) && writtenOut(set[2]!)) found.push(nameOr(set[1]!))
  })
  for (const u of [s.url, s.serverUrl, s.httpUrl, ...args].filter((x): x is string => typeof x === 'string' && x.includes('://'))) {
    try {
      const url = new URL(u)
      if (url.password && writtenOut(url.password)) found.push('password in an address')
      // Some services give everyone their own address, and whoever knows it is let in.
      if (url.pathname.split('/').some((p) => p.length >= 24 && /\d/.test(p) && /[a-z]/i.test(p) && !/^[a-z]+(-[a-z0-9]{1,12})+$/.test(p))) found.push('a private address')
      for (const [k, v] of url.searchParams) if (/token|key|secret|password/i.test(k) && writtenOut(v)) found.push(nameOr(k))
    } catch {
      // Not an address after all.
    }
  }
  return found
}

/** Gathers what is in several files. `at` turns a name into the place on disk, and only the name is kept. */
function gather(at: (file: string) => string) {
  const servers = new Map<string, AiSetup['servers'][number]>()
  const exposed = new Map<string, AiSetup['exposed'][number]>()
  const guides: string[] = []
  const skills: AiSetup['skills'] = []
  const leak = (file: string, what: string) => void exposed.set(`${file} ${what}`, { file, what })
  /** Looks for keys anywhere in a text. */
  const look = (file: string, text: string) => {
    for (const [re, what] of KNOWN) {
      const m = re.exec(text)
      // A key that was already reported by the name of its variable is not reported twice.
      if (m && writtenOut(m[0]) && ![...exposed.values()].some((x) => x.file === file)) leak(file, what)
    }
  }
  const add = (file: string, found: unknown) => {
    for (const [name, s] of Object.entries(isObject(found) ? found : {}).slice(0, 100)) {
      if (!isObject(s) || name.length > 80 || holdsValue(name)) continue
      const runs = whatRuns(s)
      const had = servers.get(`${name} ${runs}`)
      if (!had) servers.set(`${name} ${runs}`, { name, in: [file], runs })
      else if (!had.in.includes(file)) had.in.push(file)
      for (const k of keysIn(s)) leak(file, k)
    }
  }
  const variables = (file: string, env: unknown) => {
    for (const [key, value] of Object.entries(texts(env))) if (looksSensitive(key) && writtenOut(value)) leak(file, nameOr(key))
  }
  const guide = (file: string) => {
    const text = read(at(file))
    if (text === undefined) return
    guides.push(file)
    look(file, text)
  }
  const skillsIn = (folder: string, type: AiSetup['skills'][number]['type']) => {
    for (const f of ls(at(folder)).slice(0, 200)) {
      const file = type === 'skill' ? `${folder}/${f.name}/SKILL.md` : `${folder}/${f.name}`
      if (f.name.startsWith('.') || (type === 'skill' ? f.isFile() : !/\.md$/.test(f.name))) continue
      const text = read(at(file))
      if (text === undefined) continue
      const name = type === 'skill' ? f.name : f.name.replace(/(\.prompt|\.agent)?\.md$/, '')
      if (!skills.some((s) => s.type === type && s.name === name)) skills.push({ type, name, file })
      look(file, text)
    }
  }
  return { add, look, variables, guide, skillsIn, done: (): AiSetup => ({ servers: [...servers.values()], guides, skills, exposed: [...exposed.values()] }) }
}
/** The servers in a settings file, which not every tool puts directly in the same place. */
const serversAt = (j: Record<string, unknown>, path: string[]): unknown => {
  const found = path.reduce<unknown>((x, k) => (isObject(x) ? x[k] : undefined), j)
  return isObject(found) && path.at(-1) === 'mcp' && isObject(found.servers) ? found.servers : found
}

export function findAi(dir: string): AiSetup | undefined {
  const at = (file: string) => join(dir, file)
  const g = gather(at)
  for (const { file, at: key } of SETTINGS) {
    const text = read(at(file), PROJECT_FILE)
    if (!text) continue
    const j = looseJson(text)
    g.add(file, serversAt(j, [key]))
    g.variables(file, j.env)
    g.look(file, text)
  }
  const codex = read(at(CODEX), PROJECT_FILE)
  if (codex) {
    g.add(CODEX, codexServers(codex))
    g.look(CODEX, codex)
  }
  GUIDES.forEach(g.guide)
  for (const folder of GUIDE_FOLDERS) for (const f of ls(at(folder)).slice(0, 60)) if (f.isFile() && /\.(md|mdc)$/.test(f.name)) g.guide(`${folder}/${f.name}`)
  for (const { folder, type } of SKILLS) g.skillsIn(folder, type)
  const ai = g.done()
  return ai.servers.length || ai.guides.length || ai.skills.length || ai.exposed.length ? ai : undefined
}

const SYSTEM: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

/** The AI tools on this computer, with their servers, skills and instructions. Reads only their own settings, and only when asked to. */
export function findComputer(): Computer {
  const home = homedir()
  const short = (file: string) => (file.startsWith(home + sep) ? `~/${file.slice(home.length + 1).replaceAll('\\', '/')}` : file)
  const g = gather((file) => (file.startsWith('~/') ? join(home, file.slice(2)) : file))
  const clients: Computer['clients'] = []
  for (const c of CLIENTS) {
    if (c.id === 'claude-code') {
      const text = read(join(home, '.claude.json'), OWN_FILE)
      if (!text && !existsSync(join(home, '.claude'))) continue
      clients.push({ id: c.id, file: '~/.claude.json' })
      const j = looseJson(text ?? '')
      g.add('~/.claude.json', j.mcpServers)
      // Servers that were added for one project only.
      for (const p of Object.values(isObject(j.projects) ? j.projects : {})) if (isObject(p)) g.add('~/.claude.json', p.mcpServers)
      g.variables('~/.claude/settings.json', looseJson(read(join(home, '.claude/settings.json')) ?? '').env)
      continue
    }
    const file = settingsFile(c)
    if (!file || !existsSync(dirname(file))) continue
    const text = read(file)
    // The folder alone is enough for a tool that has a folder to itself.
    if (text === undefined && !/^\.|claude|zed|devin/i.test(basename(dirname(file)))) continue
    clients.push({ id: c.id, file: text === undefined ? undefined : short(file) })
    if (text) g.add(short(file), c.format === 'toml' ? codexServers(text) : serversAt(looseJson(text), c.at ?? []))
  }
  for (const f of ['~/.claude/CLAUDE.md', '~/.codex/AGENTS.md', '~/.gemini/GEMINI.md', '~/.config/opencode/AGENTS.md']) g.guide(f)
  for (const { folder, type } of SKILLS) if (!folder.startsWith('.github')) g.skillsIn(`~/${folder}`, type)
  g.skillsIn('~/.codex/prompts', 'command')
  g.skillsIn('~/.config/opencode/agent', 'agent')
  g.skillsIn('~/.config/opencode/command', 'command')
  return { kind: 'computer', name: computerName(), os: SYSTEM[process.platform], at: Date.now(), clients, ai: g.done() }
}

export async function importComputer(vault: Vault, c: Computer): Promise<string> {
  const had = vault.data.computers.find((x) => x.name === c.name)
  await vault.commit([{ id: had?.id, put: c }])
  return had ? 'updated' : 'added'
}
