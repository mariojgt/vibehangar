import { join } from 'node:path'
import { holdsValue } from '../shared/dotenv.ts'
import { looksSensitive } from '../shared/providers.ts'
import type { AiSetup } from '../shared/model.ts'
import { ls, read, texts } from './needs.ts'

/** Reads how AI tools are set up in a project. Only names leave this file: keys that stand in the settings are reported, never kept. */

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
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '"') {
      const start = i++
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      out += text.slice(start, i + 1)
    } else if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i)
      i = end === -1 ? text.length : end - 1
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 1
    } else if (c === '}' || c === ']') out = out.trimEnd().replace(/,$/, '') + c
    else out += c
  }
  try {
    const j: unknown = JSON.parse(out.replace(/^\uFEFF/, ''))
    return isObject(j) ? j : {}
  } catch {
    return {}
  }
}
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/** The servers in Codex's settings. Enough of TOML for what it writes there. */
function codexServers(text: string): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  let into: Record<string, unknown> | undefined
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[mcp_servers\.("[^"]+"|[\w-]+)(?:\.(env|http_headers))?\]/.exec(line)
    if (head) {
      const name = head[1]!.replaceAll('"', '')
      if (name === '__proto__') continue
      const server = (out[name] ??= {})
      into = head[2] ? ((server[head[2]] = {}) as Record<string, unknown>) : server
      continue
    }
    if (/^\s*\[/.test(line)) into = undefined
    const set = into && /^\s*"?([\w-]+)"?\s*=\s*(.+)$/.exec(line)
    if (!set) continue
    const words = [...set[2]!.matchAll(/(?:([\w-]+)\s*=\s*)?"((?:[^"\\]|\\.)*)"/g)]
    into![set[1]!] = set[2]!.startsWith('[') ? words.map((w) => w[2]!) : set[2]!.startsWith('{') ? Object.fromEntries(words.map((w) => [w[1] ?? '', w[2]!])) : (words[0]?.[2] ?? '')
  }
  return out
}

/** A value that is written out, not one that is filled in from somewhere else, and not an example. */
function writtenOut(value: string): boolean {
  const v = value.replace(/^(?:Bearer|Basic|token)\s+/i, '').trim()
  return v.length >= 8 && !/\$[A-Za-z{(]|\{\{|\{(?:env|file|input):|^%\w+%$|<[^>]*>|\.\.\.|\*{3}|x{5}/i.test(v) && !/^(?:your|my|insert|replace|change|example|dummy|test|todo|paste)[\s_-]?/i.test(v) && !/^https?:\/\/(?:localhost|127\.0\.0\.1)/.test(v)
}

const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : [])

/** What a server is: the package it starts, or the address it is at. Nothing after the package name is looked at, since keys are often there. */
function whatRuns(s: Record<string, unknown>): string | undefined {
  const url = [s.url, s.serverUrl, s.httpUrl].find((u) => typeof u === 'string') as string | undefined
  if (url) {
    try {
      const host = new URL(url).host
      return HOST.test(host) || /^localhost(:\d+)?$/.test(host) ? host : undefined
    } catch {
      return undefined
    }
  }
  const nested = isObject(s.command) ? s.command : undefined
  const command = Array.isArray(s.command) ? strings(s.command) : [typeof s.command === 'string' ? s.command : String(nested?.path ?? ''), ...strings(s.args ?? nested?.args)]
  const program = command[0]?.split(/[\\/]/).pop()?.replace(/\.(cmd|exe)$/i, '') ?? ''
  const rest = command.slice(1)
  // Someone may have put a key where the name should be.
  const name = (x: string | undefined) => (x && x.length <= 80 && !holdsValue(x) ? x : undefined)
  if (/^(npx|bunx|uvx|pnpx)$/.test(program) || /^(dlx|x|exec|tool)$/.test(rest[0] ?? '')) return name(rest.slice(/^(npx|bunx|uvx|pnpx)$/.test(program) ? 0 : 1).find((a) => /^(@[\w.-]+\/)?[a-z][\w.-]*(@[\w.^~-]+)?$/i.test(a)))?.replace(/(.)@[\w.^~-]+$/, '$1')
  if (/^(docker|podman)$/.test(program)) return name(rest.find((a) => /^[a-z0-9.-]+(\/[\w.-]+)+(:[\w.-]+)?$/.test(a)))?.replace(/:[\w.-]+$/, '')
  return name(/^[\w.-]+$/.test(program) ? program : undefined)
}

/** The names of the keys that are written out in the settings of a server. */
function keysIn(s: Record<string, unknown>): string[] {
  const found: string[] = []
  for (const part of [s.env, s.environment, s.headers, s.http_headers, isObject(s.command) ? s.command.env : undefined, isObject(s.requestInit) ? s.requestInit.headers : undefined])
    for (const [key, value] of Object.entries(texts(part))) if ((looksSensitive(key) || /^(authorization|cookie|x-.*key)$/i.test(key)) && writtenOut(value)) found.push(key)
  const args = [...strings(s.command), ...strings(s.args)]
  args.forEach((a, i) => {
    const m = /^--?([\w-]*(?:token|key|secret|password)[\w-]*)(?:=(.+))?$/i.exec(a)
    if (m && writtenOut(m[2] ?? args[i + 1] ?? '') && !(m[2] ?? args[i + 1]!).startsWith('-')) found.push(`--${m[1]}`)
  })
  for (const u of [s.url, s.serverUrl, s.httpUrl, ...args].filter((x): x is string => typeof x === 'string' && x.includes('://'))) {
    try {
      const url = new URL(u)
      if (url.password && writtenOut(url.password)) found.push('password in an address')
      // Some services give everyone their own address, and whoever knows it is let in.
      if (url.pathname.split('/').some((p) => p.length >= 24 && /\d/.test(p) && /[a-z]/i.test(p) && !/^[a-z]+(-[a-z0-9]{1,12})+$/.test(p))) found.push('a private address')
      for (const [k, v] of url.searchParams) if (/token|key|secret|password/i.test(k) && writtenOut(v)) found.push(k)
    } catch {
      // Not an address after all.
    }
  }
  return found
}

export function findAi(dir: string): AiSetup | undefined {
  const servers = new Map<string, AiSetup['servers'][number]>()
  const exposed = new Map<string, AiSetup['exposed'][number]>()
  const leak = (file: string, what: string) => void exposed.set(`${file} ${what}`, { file, what })
  const look = (file: string, text: string) => {
    for (const [re, what] of KNOWN) {
      const m = re.exec(text)
      // A key that was already reported by the name of its variable is not reported twice.
      if (m && writtenOut(m[0]) && ![...exposed.values()].some((x) => x.file === file)) leak(file, what)
    }
  }
  const add = (file: string, found: unknown) => {
    for (const [name, s] of Object.entries(isObject(found) ? found : {}).slice(0, 60)) {
      if (!isObject(s) || name.length > 80 || holdsValue(name)) continue
      const had = servers.get(name)
      if (had) had.in.push(file)
      else servers.set(name, { name, in: [file], runs: whatRuns(s) })
      for (const k of keysIn(s)) leak(file, k)
    }
  }
  for (const { file, at } of SETTINGS) {
    const text = read(join(dir, file))
    if (!text) continue
    const j = looseJson(text)
    add(file, isObject(j[at]) && at === 'mcp' && isObject(j[at].servers) ? j[at].servers : j[at])
    for (const [key, value] of Object.entries(texts(j.env))) if (looksSensitive(key) && writtenOut(value)) leak(file, key)
    look(file, text)
  }
  const codex = read(join(dir, CODEX))
  if (codex) {
    add(CODEX, codexServers(codex))
    look(CODEX, codex)
  }

  const guides: string[] = []
  const guide = (file: string) => {
    const text = read(join(dir, file))
    if (text === undefined) return
    guides.push(file)
    look(file, text)
  }
  GUIDES.forEach(guide)
  for (const folder of GUIDE_FOLDERS) for (const f of ls(join(dir, folder)).slice(0, 60)) if (f.isFile() && /\.(md|mdc)$/.test(f.name)) guide(`${folder}/${f.name}`)

  const skills: AiSetup['skills'] = []
  for (const { folder, type } of SKILLS)
    for (const f of ls(join(dir, folder)).slice(0, 100)) {
      const file = type === 'skill' ? `${folder}/${f.name}/SKILL.md` : `${folder}/${f.name}`
      if (type === 'skill' ? f.isFile() : !/\.md$/.test(f.name)) continue
      const text = read(join(dir, file))
      if (text === undefined) continue
      const name = type === 'skill' ? f.name : f.name.replace(/(\.prompt|\.agent)?\.md$/, '')
      if (!skills.some((s) => s.type === type && s.name === name)) skills.push({ type, name, file })
      look(file, text)
    }
  const ai: AiSetup = { servers: [...servers.values()], guides, skills, exposed: [...exposed.values()] }
  return ai.servers.length || guides.length || skills.length || exposed.size ? ai : undefined
}
