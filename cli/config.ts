import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Vault } from '../shared/vault.ts'

// The app was called App Tracker before. Its variables and its folder still work.
const env = (name: string) => process.env[`VIBEHANGAR_${name}`] || process.env[`APP_TRACKER_${name}`]
const dir = () => env('HOME') || join(homedir(), '.vibehangar')
/** Where a file of this program is: in its folder, or in the old one when it is only there. */
export function ownFile(name: string): string {
  const now = join(dir(), name)
  const before = join(homedir(), '.app-tracker', name)
  return !env('HOME') && !existsSync(now) && existsSync(before) ? before : now
}
export const configFile = () => ownFile('config.json')

export interface Config {
  url: string
  token: string
}

export function loadConfig(): Config {
  const saved = existsSync(configFile()) ? (JSON.parse(readFileSync(configFile(), 'utf8')) as Partial<Config>) : {}
  const url = env('URL') || saved.url
  const token = env('TOKEN') || saved.token
  if (!url || !token) throw new Error('Not connected yet. Create a token in Vibehangar under Connect AI, then run: vibehangar login')
  return { url, token }
}

export function saveConfig(c: Config): void {
  mkdirSync(dir(), { recursive: true, mode: 0o700 })
  const file = join(dir(), 'config.json')
  writeFileSync(file, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
}

export function connect(): Promise<Vault> {
  const c = loadConfig()
  return Vault.fromToken(c.url, c.token)
}
