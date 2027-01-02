import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { olderText } from '../shared/text.ts'
import { Vault } from '../shared/vault.ts'
import { real, writePrivate } from './files.ts'

// The app was called App Tracker before. Its variables and its folder still work.
const env = (name: string) => process.env[`VIBEHANGAR_${name}`] || process.env[`APP_TRACKER_${name}`]
/** The folder of this program, with the login of this computer. */
export const ownFolder = (): string => env('HOME') || join(homedir(), '.vibehangar')
/** Where a file of this program is: in its folder, or in the old one when it is only there. */
export function ownFile(name: string): string {
  const now = join(ownFolder(), name)
  const before = join(homedir(), '.app-tracker', name)
  return !env('HOME') && !existsSync(now) && existsSync(before) ? before : now
}
export const configFile = () => ownFile('config.json')

export interface Config {
  url: string
  token: string
}

const saved = (): Partial<Config> => (existsSync(configFile()) ? (JSON.parse(readFileSync(configFile(), 'utf8')) as Partial<Config>) : {})
/** Where this computer signed in the last time. */
export function lastAddress(): string | undefined {
  const [given, own] = [env('URL'), saved().url]
  // Somebody gave the address of the site, and signing in there said which vault it is.
  return given && !fromVariable() && own?.startsWith(`${given.replace(/\/+$/, '')}/v/`) ? own : given || own
}

/** This computer has no login, which a browser can change. */
export class NotConnected extends Error {}
/** A login from a variable belongs to whoever set it, such as a pipeline. */
export const fromVariable = (): boolean => !!env('TOKEN')

export function loadConfig(): Config {
  const url = lastAddress()
  const token = env('TOKEN') || saved().token
  if (!url || !token) throw new NotConnected('Not connected yet. Run login, and agree in your browser.')
  return { url, token }
}

export function saveConfig(c: Config): void {
  mkdirSync(ownFolder(), { recursive: true, mode: 0o700 })
  writePrivate(real(join(ownFolder(), 'config.json')), JSON.stringify(c, null, 2) + '\n')
}

export async function connect(): Promise<Vault> {
  const c = loadConfig()
  const vault = await Vault.fromToken(c.url, c.token)
  // A pipeline or a container starts with an empty folder every time.
  if (!fromVariable()) await compareWithLast(c.url, vault)
  // Some of it only shows when a value is read. This is said before anything is done with the value.
  let said = false
  vault.onOlder = () => void (said || (said = true, warn(vault)))
  return vault
}

const warn = (vault: Vault) => console.error(`WARNING: ${olderText(vault, 'this computer')}\n`)

/** Keeps how new the vault was, and says so once when the server comes back with an older copy. */
async function compareWithLast(url: string, vault: Vault): Promise<void> {
  const file = ownFile('seen.json')
  let all: Record<string, string> = {}
  try {
    all = { ...(JSON.parse(readFileSync(file, 'utf8')) as typeof all) }
  } catch {
    // The first time.
  }
  await vault.lookBack(all[url])
  if (vault.isOlder) warn(vault)
  try {
    writePrivate(file, JSON.stringify({ ...all, [url]: await vault.memory() }))
  } catch {
    // A folder that cannot be written to. Everything else works.
  }
}
