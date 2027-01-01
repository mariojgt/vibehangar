import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Vault } from '../shared/vault.ts'

const dir = () => process.env.APP_TRACKER_HOME || join(homedir(), '.app-tracker')
export const configFile = () => join(dir(), 'config.json')

export interface Config {
  url: string
  token: string
}

export function loadConfig(): Config {
  const saved = existsSync(configFile()) ? (JSON.parse(readFileSync(configFile(), 'utf8')) as Partial<Config>) : {}
  const url = process.env.APP_TRACKER_URL || saved.url
  const token = process.env.APP_TRACKER_TOKEN || saved.token
  if (!url || !token) throw new Error('Not connected yet. Create a token in App Tracker under Connect AI, then run: app-tracker login')
  return { url, token }
}

export function saveConfig(c: Config): void {
  mkdirSync(dir(), { recursive: true, mode: 0o700 })
  writeFileSync(configFile(), JSON.stringify(c, null, 2) + '\n', { mode: 0o600 })
  chmodSync(configFile(), 0o600)
}

export function connect(): Promise<Vault> {
  const c = loadConfig()
  return Vault.fromToken(c.url, c.token)
}
