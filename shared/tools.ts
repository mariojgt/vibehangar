import type { App, Computer, Data, Rec } from './model.ts'
import { providerOfServer } from './providers.ts'

/** Every MCP server, skill, agent and command, and all the places it is in: one answer to "where is that tool?". */
export type ToolKind = 'server' | 'skill' | 'agent' | 'command'
export const TOOL: Record<ToolKind, string> = { server: 'MCP server', skill: 'Skill', agent: 'Agent', command: 'Command' }

export interface Place {
  app?: Rec<App>
  computer?: Rec<Computer>
  files: string[]
}
export interface Tool {
  id: string
  kind: ToolKind
  name: string
  runs?: string
  provider?: string
  places: Place[]
}

export function toolList(d: Data): Tool[] {
  const all = new Map<string, Tool>()
  const add = (kind: ToolKind, name: string, place: Place, runs?: string) => {
    const id = `${kind} ${name} ${runs ?? ''}`
    const had = all.get(id)
    if (had) had.places.push(place)
    else all.set(id, { id, kind, name, runs, provider: kind === 'server' ? providerOfServer({ name, runs })?.id : undefined, places: [place] })
  }
  const from = (ai: Computer['ai'] | undefined, place: Omit<Place, 'files'>) => {
    for (const s of ai?.servers ?? []) add('server', s.name, { ...place, files: s.in }, s.runs)
    for (const s of ai?.skills ?? []) add(s.type, s.name, { ...place, files: [s.file] })
  }
  for (const computer of d.computers) from(computer.ai, { computer })
  for (const app of d.apps) if (app.status !== 'archived') from(app.needs?.ai, { app })
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
}
export const placeName = (p: Place): string => p.app?.name ?? p.computer?.name ?? ''

/** Settings files with a key written out in them. */
export const writtenOut = (d: Data): { file: string; what: string; app?: Rec<App>; computer?: Rec<Computer> }[] => [
  ...d.computers.flatMap((computer) => computer.ai.exposed.map((x) => ({ ...x, computer }))),
  ...d.apps.flatMap((app) => (app.status === 'archived' ? [] : (app.needs?.ai?.exposed ?? []).map((x) => ({ ...x, app })))),
]
