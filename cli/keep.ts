import { basename } from 'node:path'
import { parseDotenv } from '../shared/dotenv.ts'
import { utf8 } from '../shared/crypto.ts'
import { variables } from '../shared/lookup.ts'
import { looksSensitive } from '../shared/providers.ts'
import type { App, Environment, Rec } from '../shared/model.ts'
import type { Vault } from '../shared/vault.ts'

/**
 * A .env file may hold the only copy of a value, such as a key that somebody put there by hand. So before one is
 * written over, the whole file is saved in the app, encrypted. That is not needed when the vault has every old value,
 * now or in an earlier version, which is the normal case. Of short values it only knows that there was one, which is
 * enough for a setting and not for a password. `next` is what the file will have.
 */
export async function keepReplaced(v: Vault, app: Rec<App>, env: Rec<Environment>, path: string, text: string, next: Map<string, string>): Promise<{ keys: string[]; saved: boolean } | undefined> {
  const keys: string[] = []
  for (const { key, value } of parseDotenv(text)) {
    if (!value || !next.has(key) || next.get(key) === value || keys.includes(key)) continue
    if (!(await v.hasValue(value, variables(v.data, env.id).find((s) => s.key === key)?.id, looksSensitive(key)))) keys.push(key)
  }
  if (!keys.length) return undefined
  if (!v.scopes.write) return { keys, saved: false }
  const now = new Date().toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })
  await v.uploadFile({ appId: app.id, name: basename(path), purpose: `Old values of ${env.name}, replaced on ${now}`, notes: `It was at ${path}. Saved because ${keys.join(', ')} had a value that was nowhere in Vibehangar.` }, utf8(text))
  return { keys, saved: true }
}
