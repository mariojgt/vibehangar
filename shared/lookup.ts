import type { Data, Environment, Rec, Secret } from './model.ts'

/** What belongs to what. Pages and reports ask this for every app, and a vault can have thousands of variables. */
interface Lookup {
  environments: Map<string, Rec<Environment>[]>
  byEnvironment: Map<string, Rec<Secret>[]>
  byApp: Map<string, Rec<Secret>[]>
}
const group = <T>(list: T[], by: (x: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>()
  for (const x of list) {
    const key = by(x)
    const mine = out.get(key)
    if (mine) mine.push(x)
    else out.set(key, [x])
  }
  return out
}
// A change in the vault makes new data, so what was worked out for the old one is never used for it.
const made = new WeakMap<Data, Lookup>()
function lookup(d: Data): Lookup {
  let x = made.get(d)
  if (!x) made.set(d, (x = { environments: group(d.environments, (e) => e.appId), byEnvironment: group(d.secrets, (s) => s.environmentId), byApp: group(d.secrets, (s) => s.appId) }))
  return x
}

/** These lists are shared, so nobody may change them. */
export const environmentsOf = (d: Data, appId: string): readonly Rec<Environment>[] => lookup(d).environments.get(appId) ?? []
/** The variables of one environment. */
export const variables = (d: Data, environmentId: string): readonly Rec<Secret>[] => lookup(d).byEnvironment.get(environmentId) ?? []
/** The variables of all environments of an app. */
export const variablesOf = (d: Data, appId: string): readonly Rec<Secret>[] => lookup(d).byApp.get(appId) ?? []
