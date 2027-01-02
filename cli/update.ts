import { execFileSync } from 'node:child_process'
import { chmodSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { Api } from '../shared/api.ts'
import { isNewer } from '../shared/text.ts'
import type { Vault } from '../shared/vault.ts'
import { lastAddress, ownFile } from './config.ts'
import { writePrivate } from './files.ts'

const program = () => realpathSync(process.argv[1]!)
/** The one file that the server hands out. Anything else is the code itself, or belongs to a container. */
const isOneFile = () => program().endsWith('.mjs')

/** Replaces this program with the one of the server it is connected to. Only when somebody asks for it. */
export async function update(version: string): Promise<string> {
  const vault = lastAddress()
  if (!vault) throw new Error('Not connected yet, so there is no server to get it from. Run login first.')
  if (!isOneFile()) throw new Error('This is not the single file that the server hands out. Update it the way you installed it.')
  const now = (await new Api(vault).json<{ version: string }>('GET', '/status')).version
  if (!isNewer(now, version)) return `This is the newest one that your server has, ${version}.`
  const from = `${vault.replace(/\/v\/[^/]+$/, '')}/cli.mjs`
  const r = await fetch(from, { redirect: 'error' }).catch(() => null)
  const text = r?.ok ? await r.text() : ''
  if (!text.startsWith('#!/usr/bin/env node\n')) throw new Error(`${from} did not answer with the program. Nothing was changed.`)
  const file = program()
  const next = `${file}.${process.pid}.mjs`
  try {
    writeFileSync(next, text, { flag: 'wx', mode: 0o755 })
    // It has to start before it takes the place of one that works.
    if (execFileSync(process.execPath, [next, '--version'], { encoding: 'utf8', timeout: 20000 }).trim() !== now) throw new Error('The new program says that it is another version. Nothing was changed.')
    chmodSync(next, 0o755)
    renameSync(next, file)
  } finally {
    rmSync(next, { force: true })
  }
  return `Updated from ${version} to ${now}. Restart your AI tools, so that they use it too.`
}

const DAY = 86400000
/** What to say when the server is ahead: once a day, or `always` when something did not work and this may be why. */
export function oldProgram(vault: Vault, version: string, always = false): string | undefined {
  if (!isNewer(vault.serverVersion, version) || !isOneFile()) return undefined
  const file = ownFile('told.json')
  try {
    if (!always && Date.now() - Number(JSON.parse(readFileSync(file, 'utf8'))) < DAY) return undefined
  } catch {
    // The first time.
  }
  try {
    writePrivate(file, String(Date.now()))
  } catch {
    // Then it is said again the next time.
  }
  return `This program is ${version}, and your server has ${vault.serverVersion}. Get the new one with: node ${/[^\w./-]/.test(program()) ? JSON.stringify(program()) : program()} update`
}
