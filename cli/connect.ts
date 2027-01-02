import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { addTo, CLIENTS, isIn, OLD_KEY, snippet, type AiClient, type Launch } from '../shared/clients.ts'
import { readText, writeNew } from './files.ts'
import { lasting } from './place.ts'

/**
 * How an AI tool starts this program. Apps opened from the dock do not know the shell's PATH, so both paths are full.
 * The link on the PATH is preferred over the real file, which moves with every Node update.
 */
export function launch(): Launch {
  const real = realpathSync(process.execPath)
  const name = process.platform === 'win32' ? 'node.exe' : 'node'
  const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((d) => join(d, name)).find((f) => existsSync(f) && realpathSync(f) === real)
  return { command: onPath ?? process.execPath, args: [lasting(), 'mcp'] }
}

export function settingsFile(c: AiClient): string | undefined {
  const own = c.homeEnv && process.env[c.homeEnv.name]
  if (own) return join(own, c.homeEnv!.file)
  const list = c.files && ((process.platform === 'win32' ? c.files.win : process.platform === 'darwin' ? c.files.mac : c.files.linux) ?? c.files.mac)
  const all = list?.map((f) => (f.startsWith('Roaming/') ? join(process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'), f.slice(8)) : join(homedir(), f)))
  return all?.find((f) => existsSync(f)) ?? all?.[0]
}

const claude = (...args: string[]) => execFileSync('claude', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, shell: process.platform === 'win32' })

export type State = 'connected' | 'found' | 'missing'
/** Whether the tool is on this computer, and whether it already starts Vibehangar. */
export function stateOf(c: AiClient): State {
  if (c.id === 'claude-code') {
    try {
      claude('--version')
    } catch {
      return 'missing'
    }
    try {
      claude('mcp', 'get', 'vibehangar')
      return 'connected'
    } catch {
      return 'found'
    }
  }
  const file = settingsFile(c)
  if (!file) return 'missing'
  if (isIn(readText(file) ?? '')) return 'connected'
  return existsSync(dirname(file)) ? 'found' : 'missing'
}

export interface Connected {
  /** False when the user has to paste the text. */
  done: boolean
  message: string
  paste?: string
}
export function connectTo(c: AiClient, l: Launch): Connected {
  const byHand = (why: string): Connected => ({ done: false, message: why, paste: snippet(c, l) })
  if (c.id === 'claude-code') {
    const state = stateOf(c)
    if (state === 'missing') return byHand('The claude command was not found. Run this where you use Claude Code:')
    if (state === 'connected') return { done: true, message: `${c.name} is already connected.` }
    claude('mcp', 'add', '--scope', 'user', 'vibehangar', '--', l.command, ...l.args)
    try {
      claude('mcp', 'remove', '--scope', 'user', OLD_KEY)
    } catch {
      // It was never connected under the old name.
    }
    return { done: true, message: `Connected ${c.name}. ${c.then}` }
  }
  const file = settingsFile(c)
  if (!file) return byHand(c.then)
  const old = readText(file) ?? ''
  const text = addTo(c, old, l)
  if (text === null) return byHand(`${file} has comments or a layout this program does not change. Add this to it yourself:`)
  if (text === old) return { done: true, message: `${c.name} is already connected.` }
  mkdirSync(dirname(file), { recursive: true })
  const kept = !!old && writeNew(`${file}.before-vibehangar`, old)
  // The tool may have saved its settings in the meantime, and those must not be lost.
  if ((readText(file) ?? '') !== old) return byHand(`${file} was changed by another program just now. Try again, or add this to it yourself:`)
  if (old) writeFileSync(file, text)
  else writeNew(file, text)
  return { done: true, message: `Connected ${c.name} in ${file}.${kept ? ' A copy of the old file is next to it.' : ''} ${c.then}` }
}

export const connectable = () => CLIENTS.filter((c) => c.files || c.id === 'claude-code')
