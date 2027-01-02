import { ApiError } from './api.ts'
import type { Entity, Rec, Secret } from './model.ts'
import type { Vault } from './vault.ts'

/**
 * Saving what a person typed in a form. An AI tool or another device may have changed the same item while the form was
 * open, so only what the person changed is saved, on top of what the item is now.
 */

const LABEL: Record<string, string> = {
  appIds: 'apps', autoRenew: 'renewal', cost: 'price', description: 'what it does', dashboardUrl: 'dashboard', deploy: 'how to deploy', dnsProvider: 'DNS', due: 'due date', envFile: '.env file', environmentId: 'what it points to', expiresOn: 'expiry date', hostId: 'where it runs',
  purpose: 'what it is for', path: 'place in the project', localPath: 'folder', copies: 'folders on your computers', phones: 'Android and iPhone', renewsOn: 'renewal date', repos: 'repositories', serviceId: 'service', setup: 'how to set it up', url: 'address', account: 'login',
}
/** The same things were changed somewhere else. Saving again with these in `accept` keeps what the person typed. */
export class Conflict extends Error {
  fields: string[]
  constructor(fields: string[]) {
    super(`While this form was open, something else changed: ${fields.map((f) => LABEL[f] ?? f).join(', ')}. Save again to keep what you typed here. The other version stays under Earlier versions.`)
    this.fields = fields
  }
}

type Fields = Record<string, unknown>
const empty = (x: unknown) => x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length)
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b) || (empty(a) && empty(b))) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same((a as Fields)[k], (b as Fields)[k]))
}
const words = (x: unknown): string[] | null => (empty(x) ? [] : Array.isArray(x) && x.every((i) => typeof i === 'string') ? x : null)

/** What the person changed, put together with what the item is `now`. */
export function changedFields(before: Fields, after: Fields, now: Fields, accept: string[] = []): { fields: Fields; clash: string[] } {
  const fields: Fields = {}
  const clash: string[] = []
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (['id', 'rev', 'updatedAt', 'hasSecret', 'kind', 'fp', 'was'].includes(k) || same(before[k], after[k])) continue
    const [a, b, c] = [words(before[k]), words(after[k]), words(now[k])]
    if (a && b && c && Array.isArray(before[k] ?? after[k])) {
      // A list of names, such as the apps that use a service: what was added and removed here, on the list as it is now.
      fields[k] = [...c.filter((x) => b.includes(x) || !a.includes(x)), ...b.filter((x) => !a.includes(x) && !c.includes(x))]
      continue
    }
    if (!same(now[k], before[k]) && !same(now[k], after[k]) && !accept.includes(k)) clash.push(k)
    fields[k] = after[k]
  }
  // It follows from the name.
  return { fields, clash: clash.filter((k) => k !== 'slug') }
}

/** Another device saved something in between, so the version this was based on is old. */
const outdated = (e: unknown) => e instanceof ApiError && e.status === 409

/** Saves an item that a form changed. `value` is for a variable, and only sent when it was changed. Without `before` the person typed a new one without looking at the old. */
export async function saveChanges(vault: Vault, id: string, before: Entity, after: Entity, o: { value?: { before?: string; after: string }; accept?: string[] } = {}): Promise<void> {
  for (let tries = 0; ; tries++) {
    const now = vault.get(id)
    if (!now) throw new Error('This was deleted somewhere else while the form was open. You can restore it from the trash under Activity.')
    const { fields, clash } = changedFields(before as unknown as Fields, after as unknown as Fields, now as unknown as Fields, o.accept)
    const secret = o.value && o.value.after !== o.value.before ? o.value.after : undefined
    const seen = o.value?.before
    // The date goes with the value. The form empties it when somebody types a new one.
    if (secret !== undefined && after.kind === 'secret') fields.expiresOn = after.expiresOn
    if (secret !== undefined && seen !== undefined && !o.accept?.includes('value')) {
      const saved = (await vault.readSecrets([id])).get(id) ?? ''
      if (saved !== seen && saved !== secret) clash.push('value')
    }
    if (clash.length) throw new Conflict(clash)
    if (!Object.keys(fields).length && secret === undefined) return
    try {
      await vault.commit([{ id, put: { ...now, ...fields, ...(secret !== undefined && { changedAt: Date.now() } satisfies Partial<Rec<Secret>>) } as Entity, ...(secret !== undefined && { secret }) }])
      return
    } catch (e) {
      if (!outdated(e) || tries === 3) throw e
      await vault.sync()
    }
  }
}

/** Saves a new item under an id that was chosen when its form opened. When the answer to the first try got lost, the second one does not add it twice. */
export async function saveNew(vault: Vault, id: string, put: Entity): Promise<void> {
  try {
    await vault.commit([{ id, put }])
  } catch (e) {
    if (!outdated(e)) throw e
    await vault.sync()
    if (!vault.get(id)) throw e
    await vault.commit([{ id, put }])
  }
}
