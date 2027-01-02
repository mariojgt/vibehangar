import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'

const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.svg', '.txt', '.xml'])

/** Build tools like to write down where a file came from. What people download must not tell the name of whoever built it. */
export function noLocalPaths(folder: string, home = homedir()): void {
  // A home folder such as /root says nothing about anyone.
  const name = home.replace(/^([A-Za-z]:)?[\\/]+/, '').replaceAll('\\', '/')
  if (!name.includes('/')) return
  const found = (readdirSync(folder, { recursive: true }) as string[]).filter((f) => TEXT.has(extname(f)) && readFileSync(join(folder, f), 'utf8').replaceAll('\\', '/').includes(name))
  if (found.length) throw new Error(`The path of your home folder is in ${found.join(', ')}. Install the packages in this folder itself (npm ci) and build again.`)
}
