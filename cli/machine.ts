import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Needs } from '../shared/model.ts'

/** Checks the tools an app needs on this computer. Only ever runs these fixed commands. */
const COMMANDS: Record<string, [file: string, ...args: string[]]> = {
  node: ['node', '--version'], pnpm: ['pnpm', '--version'], yarn: ['yarn', '--version'], bun: ['bun', '--version'], php: ['php', '--version'], composer: ['composer', '--version', '--no-ansi'], rust: ['rustc', '--version'],
  go: ['go', 'version'], python: ['python3', '--version'], flutter: ['flutter', '--version'], ruby: ['ruby', '--version'], cmake: ['cmake', '--version'], docker: ['docker', '--version'], supabase: ['supabase', '--version'],
  eas: ['eas', '--version'], xcode: ['xcodebuild', '-version'],
}

const numbers = (v: string) => (/\d+(\.\d+)*/.exec(v)?.[0] ?? '').split('.').filter(Boolean).map(Number)
const atLeast = (have: number[], want: number[]) => {
  for (let i = 0; i < want.length; i++) if ((have[i] ?? 0) !== want[i]) return (have[i] ?? 0) > want[i]!
  return true
}
/** Understands the usual ways to ask for a version: 22, 22.x, ^8.2, ~3.1, >=20 <23, 18 || 20. */
export function versionFits(have: string, want?: string): boolean {
  if (!want || !numbers(want).length) return true
  const h = numbers(have)
  return want.split(/\|\|?/).some((option) =>
    (option.trim().replace(/([<>]=?|[~^=])\s+/g, '$1').split(/[\s,]+/).filter((r) => /\d/.test(r))).every((rule) => {
      const w = numbers(rule)
      if (rule.startsWith('>')) return atLeast(h, w)
      if (rule.startsWith('<=')) return atLeast(w, h.slice(0, w.length))
      if (rule.startsWith('<')) return !atLeast(h, w)
      // "^0.3", "~3.1", "22" and "22.4" all mean: this series, this version or newer.
      const fixed = rule.startsWith('~') ? Math.max(1, w.length - 1) : w[0] === 0 ? 2 : 1
      return atLeast(h, w) && w.slice(0, fixed).every((n, i) => n === h[i])
    }))
}

export interface ToolCheck {
  name: string
  want?: string
  /** Undefined when the tool is not installed. */
  have?: string
  ok: boolean
}
export const checkTools = (tools: Needs['tools']): Promise<ToolCheck[]> =>
  Promise.all(tools.map((t) => new Promise<ToolCheck>((done) => {
    const base = { name: t.name, want: t.version }
    if (t.id === 'android') {
      const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Library/Android/sdk')
      return done({ ...base, have: existsSync(sdk) ? 'installed' : undefined, ok: existsSync(sdk) })
    }
    const command = COMMANDS[t.id]
    if (!command) return done({ ...base, ok: false })
    execFile(command[0], command.slice(1), { timeout: 15000, cwd: homedir(), shell: process.platform === 'win32' }, (e, out) => {
      const have = e ? undefined : numbers(out).join('.')
      done({ ...base, have: have || undefined, ok: !!have && versionFits(have, t.version) })
    })
  })))
