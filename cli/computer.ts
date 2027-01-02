import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { CLIENTS } from '../shared/clients.ts'
import type { Computer } from '../shared/model.ts'
import type { Vault } from '../shared/vault.ts'
import { codexServers, gather, isObject, looseJson, serversAt, SKILLS } from './ai.ts'
import { settingsFile } from './connect.ts'
import { computerName } from './files.ts'
import { read } from './needs.ts'

/** The settings of a whole computer hold years of history. */
const OWN_FILE = 50_000_000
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
