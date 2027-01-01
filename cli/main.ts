import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import { newId } from '../shared/crypto.ts'
import { parseDotenv } from '../shared/dotenv.ts'
import { findApp, findEnvironment, readVariables, renderDotenv, setVariables } from '../shared/ops.ts'
import { PROVIDER } from '../shared/providers.ts'
import { appLive } from '../shared/live.ts'
import { appMonthly, costReport, money } from '../shared/report.ts'
import { Vault } from '../shared/vault.ts'
import { configFile, connect, saveConfig } from './config.ts'
import { expand, writeSecretFile } from './files.ts'
import { runMcp } from './mcp.ts'
import { syncAccounts } from './sync.ts'
import { findProjects, importScan, scanProject } from './scan.ts'

const VERSION = '0.2.0'
const HELP = `App Tracker ${VERSION}

  login [url]                     Connect with a token from the web app (Connect AI)
  status                          Check the connection
  apps                            List apps with their monthly cost
  scan [folder]                   Show what is in your projects. Saves nothing.
  scan [folder] --save            Save it, encrypted. Add --files for signing keys too
  env pull <app> <environment>    Write the .env file. Options: -o <file>, --overwrite
  env push <app> <environment>    Save a .env file. Options: -f <file>, --replace
  run <app> <environment> -- cmd  Run a command with the variables set, without a .env file
  sync [account] [--now]          Read GitHub, Vercel, Netlify, AWS and Sentry again when it is time
  live                            Releases, builds, alerts and errors of each app
  mcp                             Start the MCP server for AI tools

Settings are in ${configFile()}. APP_TRACKER_URL and APP_TRACKER_TOKEN override them.
`

async function askToken(): Promise<string> {
  if (!process.stdin.isTTY) return readFileSync(0, 'utf8').trim()
  process.stdout.write('Token (hidden): ')
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, cb) => cb() }), terminal: true })
  const t = await rl.question('')
  rl.close()
  process.stdout.write('\n')
  return t.trim()
}

const need = (v: Vault, appRef?: string, envRef?: string) => {
  if (!appRef || !envRef) throw new Error('Say which app and environment, e.g. env pull my-app production')
  const app = findApp(v.data, appRef) ?? findApp(v.data, expand(appRef))
  if (!app) throw new Error(`No app called "${appRef}".`)
  const env = findEnvironment(v.data, app.id, envRef)
  if (!env) throw new Error(`${app.name} has no environment called "${envRef}".`)
  return { app, env }
}

async function main(argv: string[]): Promise<void> {
  const split = argv.indexOf('--')
  const command = split === -1 ? [] : argv.slice(split + 1)
  const { positionals: p, values: o } = parseArgs({
    args: split === -1 ? argv : argv.slice(0, split),
    allowPositionals: true,
    options: {
      save: { type: 'boolean' }, files: { type: 'boolean' }, now: { type: 'boolean' }, overwrite: { type: 'boolean' }, replace: { type: 'boolean' },
      output: { type: 'string', short: 'o' }, file: { type: 'string', short: 'f' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    },
  })
  const say = (s = '') => console.log(s)
  if (o.version) return say(VERSION)
  if (o.help || !p.length) return say(HELP)

  switch (p[0]) {
    case 'mcp':
      return runMcp(VERSION)

    case 'login': {
      const url = (p[1] ?? 'http://localhost:7420').replace(/\/+$/, '')
      const { protocol, hostname } = new URL(url)
      if (protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname))
        console.error('Warning: this address is not HTTPS. Your data stays encrypted, but someone on the network could read the sign-in header and download or change the encrypted records.')
      const token = await askToken()
      const v = await Vault.fromToken(url, token)
      saveConfig({ url, token })
      return say(`Connected to ${url}. ${v.data.apps.length} apps, ${v.scopes.write ? 'can edit' : 'read-only'}, secrets: ${v.scopes.secrets}.`)
    }

    case 'status': {
      const v = await connect()
      return say(`Connected to ${v.api.base}. ${v.data.apps.length} apps, ${v.scopes.write ? 'can edit' : 'read-only'}, secrets: ${v.scopes.secrets}.`)
    }

    case 'apps': {
      const { data } = await connect()
      const r = costReport(data)
      for (const a of data.apps) say(`${a.name.padEnd(28)} ${a.status.padEnd(10)} ${money(appMonthly(r, a.id), r.currency).padStart(10)}/mo`)
      return say(`${'Total'.padEnd(39)} ${money(r.monthly, r.currency).padStart(10)}/mo`)
    }

    case 'sync': {
      const lines = await syncAccounts(await connect(), { account: p[1], now: o.now })
      for (const l of lines) say(l)
      if (lines.some((l) => l.includes(': failed'))) process.exitCode = 1
      return
    }

    case 'live': {
      const { data } = await connect()
      const rows = data.apps.map((a) => ({ a, x: appLive(data, a.id) })).filter(({ x }) => x.rows.length)
      if (!rows.length) return say('Nothing to show. Connect an account in the web app under Accounts.')
      const word = { ok: 'fine', failed: 'FAILED', running: 'running', unknown: '-' }
      say(`${'App'.padEnd(26)} ${'State'.padEnd(9)} ${'Alerts'.padStart(6)} ${'Errors'.padStart(7)} ${'Pulls'.padStart(6)}`)
      for (const { a, x } of rows) say(`${a.name.padEnd(26)} ${word[x.state].padEnd(9)} ${String(x.alerts).padStart(6)} ${String(x.errors).padStart(7)} ${String(x.pulls).padStart(6)}`)
      return
    }

    case 'scan': {
      const projects = findProjects(expand(p[1] ?? '.'))
      if (!projects.length) throw new Error('No projects found there.')
      const vault = o.save ? await connect() : null
      for (const dir of projects) {
        const s = scanProject(dir)
        say(`\n${s.name}  ${s.stack.join(', ')}`)
        say(`  Repository   ${s.repo ?? 'none'}`)
        if (s.providers.length) say(`  Services     ${s.providers.map((x) => PROVIDER.get(x)!.name).join(', ')}`)
        if (s.domains.length) say(`  Domains      ${s.domains.map((x) => x.name).join(', ')}`)
        for (const e of s.envs) say(`  ${e.file.padEnd(12)} ${e.pairs.map((x) => x.key).join(', ') || 'empty'}`)
        if (s.files.length) say(`  Key files    ${s.files.map((f) => f.path).join(', ')}`)
        if (s.missing.length) say(`  Not set      ${s.missing.join(', ')}`)
        if (vault) for (const l of await importScan(vault, s, { files: o.files })) say(`  > ${l}`)
      }
      return say(`\n${projects.length} ${projects.length === 1 ? 'project' : 'projects'}. ${vault ? 'Saved.' : 'Nothing was saved. Add --save to store this, encrypted.'}`)
    }

    case 'env': {
      const v = await connect()
      const { app, env } = need(v, p[2], p[3])
      if (p[1] === 'pull') {
        const target = o.output ? expand(o.output) : app.localPath ? join(app.localPath, env.envFile ?? '.env') : undefined
        if (!target) throw new Error('This app has no folder saved. Say where to write with -o <file>.')
        writeSecretFile(target, await renderDotenv(v, app, env), o.overwrite)
        return say(`Wrote ${target}`)
      }
      if (p[1] === 'push') {
        const source = o.file ? expand(o.file) : app.localPath ? join(app.localPath, env.envFile ?? '.env') : undefined
        if (!source || !existsSync(source)) throw new Error('No .env file found. Say which one with -f <file>.')
        const r = await setVariables(v, env, parseDotenv(readFileSync(source, 'utf8')), { replace: o.replace, newId })
        return say(`${r.added.length} added, ${r.changed.length} changed, ${r.unchanged.length} the same, ${r.removed.length} removed`)
      }
      throw new Error('Use env pull or env push.')
    }

    case 'run': {
      if (!command.length) throw new Error('Say what to run, e.g. run my-app local -- npm run dev')
      const v = await connect()
      const { env } = need(v, p[1], p[2])
      const vars = Object.fromEntries((await readVariables(v, env.id)).map((x) => [x.key, x.value]))
      const child = spawn(command[0]!, command.slice(1), { stdio: 'inherit', env: { ...process.env, ...vars } })
      for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => child.kill(s))
      process.exitCode = await new Promise<number>((done, fail) => {
        child.on('error', fail)
        child.on('exit', (code) => done(code ?? 1))
      })
      return
    }

    default:
      throw new Error(`Unknown command "${p[0]}". Run with --help to see them all.`)
  }
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
})
