import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { newId } from '../shared/crypto.ts'
import { onlyInFile, updateDotenv, type EnvPair } from '../shared/dotenv.ts'
import { partFor, readPasted } from '../shared/paste.ts'
import { variables } from '../shared/lookup.ts'
import { findApp, findEnvironment, readVariables, renderDotenv, setVariables } from '../shared/ops.ts'
import { find, findable, FOUND } from '../shared/find.ts'
import { PROVIDER, sayTag } from '../shared/providers.ts'
import { allVisits, appLive } from '../shared/live.ts'
import { testKeys, type Tested } from '../shared/alive.ts'
import { sayTypes } from '../shared/apptypes.ts'
import { relate, sayGuess } from '../shared/related.ts'
import type { App, Environment } from '../shared/model.ts'
import { lookedUp, lookUpAll } from '../shared/registry.ts'
import { appMonthly, costReport, daysUntil, findIssues, incomeReport, lastWorked, money, since } from '../shared/report.ts'
import { leftOf } from '../shared/stripe.ts'
import { Vault } from '../shared/vault.ts'
import { configFile, connect, saveConfig } from './config.ts'
import { fromNpm, lasting, VERSION } from './place.ts'
import { signingIn } from './signin.ts'
import { oldProgram, update } from './update.ts'
import { askBrowser, askToken, hasBrowser, MINUTES, vaultAddress } from './login.ts'
import { checkWrite, computerName, envFileOf, expand, folderOf, startsCode, writeSecretFile } from './files.ts'
import { keepReplaced } from './keep.ts'
import { runMcp } from './mcp.ts'
import { callTool, listTools } from './call.ts'
import { connectable, connectTo, launch, stateOf } from './connect.ts'
import { httpKey, serveHttp } from './http.ts'
import { syncAccounts } from './sync.ts'
import { checkApp, importScan } from './folders.ts'
import { giveIcon } from './icon.ts'
import { iconOf, saveIcon } from '../shared/icon.ts'
import { findProjects, scanProject } from './scan.ts'
import { guardOff, guardOn, keysInCommit, repoOf, type Caught } from './guard.ts'
import type { Scan } from '../shared/import.ts'
import { findComputer, importComputer } from './computer.ts'
import { runBackup, setUpBackup } from './backup.ts'
import { LEAK_TEXT, sayLeak, sayUnseen } from '../shared/leaks.ts'
import { allNeeds } from '../shared/needs.ts'
import { CLIENTS, findClient, shortName, snippet } from '../shared/clients.ts'
import { plural } from '../shared/text.ts'
import { calendarFile, datesAhead, sayDate } from '../shared/calendar.ts'

const HELP = `Vibehangar ${VERSION}

  login [address]                 Connect this computer and your AI tools. Your browser opens, and
                                  you choose there
  login <address> --token         The same with a token, for a computer without a browser
  connect                         Show the AI tools on this computer
  connect <tool>                  Connect one, e.g. connect cursor. --print only shows what to paste
  connect --all                   Connect every AI tool found here
  status                          Check the connection
  update                          Get the newest version of this program from your server
  apps                            List apps with their monthly cost
  todo [app]                      What needs attention now: dead keys, failed releases, domains
                                  about to end, security alerts, leaks, and your open tasks
  scan [folder]                   Show what is in your projects. Saves nothing.
  scan [folder] --save            Save it, encrypted. Add --files for signing keys too
  guard on [folder]               Stop commits with a key in them, in every repository there.
                                  guard off [folder] ends that, guard looks at the next commit now
  computer                        Show the AI tools, MCP servers and skills on this computer
  computer --save                 Save that list, encrypted
  check [app]                     What your apps still need, and whether this computer can run one
  icon <app> [file or address]    Give an app its picture. Without a file or web address it looks in
                                  the project folder, then on the app's own website. --letter
                                  goes back to the letter, and icon --all does every app without one
  env pull <app> <environment>    Write the .env file. Options: -o <file>, --overwrite
  env update <app> <environment>  Put new values into the .env file that is there, and leave the
                                  rest of it alone. Option: -o <file>
  env push <app> <environment>    Save a .env file. Options: -f <file>, --replace, and
                                  --part <name> for a text with several environments
                                  JSON, YAML and tables work too, and -f - reads what another
                                  program prints
  keys [app]                      Ask each service whether your keys still work, and save the
                                  answer. A key goes only to the company that made it
  run <app> <environment> -- cmd  Run a command with the variables set, without a .env file
  find <words>                    Where something is: a key, login, file, domain or app
  where [app]                     Where each app is: folder on every computer, code, address, host.
                                  --path prints only the folder, e.g. cd "$(vibehangar where shop --path)"
  dates [-o dates.ics]            What renews, expires or is due in the next 12 months. With -o, also
                                  as a file for your own calendar. Options: --overwrite
  domains                         Your domains, where you bought them and when they end
  domains --now                   Ask their registries first, and save the right dates
  sync [account] [--now]          Read the connected accounts again when it is time
  backup                          Save an encrypted backup, and remove the ones that are too old
  backup login <url> [folder]     Set that up, with a token from the web app (Settings)
  live                            Releases, builds, alerts and errors of each app
  income                          What each app earns, when Stripe is connected
  mcp                             Start the MCP server. AI tools do this themselves
  mcp --http [--port 7421]        The same over HTTP, for tools that cannot start a program
  tools [name]                    List the AI tools' functions, or how to call one
  call <name> '<json>'            Call one, for an AI that can only run commands

Settings are in ${configFile()}. VIBEHANGAR_URL and VIBEHANGAR_TOKEN override them.
`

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
      http: { type: 'boolean' }, port: { type: 'string' }, all: { type: 'boolean' }, letter: { type: 'boolean' }, print: { type: 'boolean' },
      save: { type: 'boolean' }, files: { type: 'boolean' }, now: { type: 'boolean' }, path: { type: 'boolean' }, overwrite: { type: 'boolean' }, replace: { type: 'boolean' }, 'allow-http': { type: 'boolean' },
      output: { type: 'string', short: 'o' }, file: { type: 'string', short: 'f' }, part: { type: 'string' }, token: { type: 'boolean' }, browser: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    },
  })
  // Names of files and projects may come from somebody else, and a terminal takes orders.
  const say = (s = '') => console.log(s.replace(/[^\P{Cc}\n\t]/gu, '?'))
  if (o.version) return say(VERSION)
  if (o.help || !p.length) return say(HELP)

  const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1e6).toFixed(1)} MB`)
  switch (p[0]) {
    case 'mcp': {
      if (!o.http) return runMcp(VERSION)
      const port = Number(o.port ?? 7421)
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('The port is a number up to 65535.')
      const { url } = await serveHttp(signingIn(), VERSION, port).catch((e: NodeJS.ErrnoException) => {
        throw e.code === 'EADDRINUSE' ? new Error(`Port ${port} is in use. Choose another with --port.`) : e
      })
      say(`MCP server running. Press Ctrl+C to stop it.\n\n  Address   ${url}\n  Header    Authorization: Bearer ${httpKey()}\n`)
      return say('From a Docker container on this computer, use host.docker.internal instead of 127.0.0.1.\nAnyone with this key can do what your token allows, so treat it like a password.')
    }

    case 'connect': {
      if (o.all) {
        const l = launch()
        const found = connectable().filter((c) => stateOf(c) !== 'missing')
        if (!found.length) throw new Error('No AI tools were found on this computer. Run connect to see the names, then connect one.')
        for (const c of found) {
          try {
            const r = connectTo(c, l)
            say(`${r.message}${r.paste ? `\n\n${r.paste}` : ''}\n`)
          } catch (e) {
            console.error(`${c.name}: ${e instanceof Error ? e.message : e}\n`)
            process.exitCode = 1
          }
        }
        return
      }
      if (!p[1]) {
        const word = { connected: 'connected', found: 'found, not connected', missing: '' }
        for (const c of CLIENTS) say(`  ${c.id.padEnd(15)} ${c.name.padEnd(34)} ${connectable().includes(c) ? word[stateOf(c)] : 'paste it yourself'}`)
        return say('\nConnect one with connect <name>, or everything found here with connect --all.')
      }
      const c = findClient(p[1])
      if (!c) throw new Error(`No AI tool called "${p[1]}". Run connect to see the names, or connect other for one that is not listed.`)
      const l = launch()
      if (o.print) return say(snippet(c, l))
      const r = connectTo(c, l)
      return say(`${r.message}${r.paste ? `\n\n${r.paste}` : ''}`)
    }

    case 'tools':
      return say(await listTools(VERSION, p[1]))

    case 'call': {
      if (!p[1]) throw new Error("Say which one, e.g. call get_app '{\"app\": \"my-app\"}'. Run tools to see them all.")
      const r = await callTool(VERSION, p[1], p[2] === '-' ? readFileSync(0, 'utf8') : (p[2] ?? '{}'))
      if (r.failed) throw new Error(r.text)
      return say(r.text)
    }

    case 'backup': {
      if (p[1] === 'login') {
        const folder = await setUpBackup(await vaultAddress(p[2], o['allow-http']), await askToken(), p[3] ?? '~/vibehangar-backups')
        const r = await runBackup()
        say(`The first backup is in ${r.path} (${size(r.bytes)}, ${r.items} items).`)
        if (process.platform === 'win32') return say(`\nTo make one every day, run this once:\n\n  schtasks /create /tn "Vibehangar backup" /sc daily /st 12:00 /tr "'${process.execPath}' '${lasting()}' backup"`)
        return say(`\nTo make one every day, run this once:\n\n  (crontab -l 2>/dev/null; echo '0 12 * * * "${process.execPath}" "${lasting()}" backup >/dev/null') | crontab -\n\nIt keeps the last two weeks, and one of each month for a year. Put ${folder} in what you already copy to another place.`)
      }
      if (p[1]) throw new Error(`Run backup, or backup login <url> [folder]. There is no backup ${p[1]}.`)
      const r = await runBackup()
      if (r.warning) console.error(r.warning)
      return say(`Saved ${r.path} (${size(r.bytes)}, ${r.items} items).${r.removed ? ` Removed ${r.removed} old ${r.removed === 1 ? 'backup' : 'backups'}.` : ''}`)
    }

    case 'login': {
      // What is piped in is a token, as in a script.
      const withToken = o.token || (!o.browser && !process.stdin.isTTY)
      if (!withToken && !o.browser && !hasBrowser()) console.error('There is no browser on this computer, so this needs a token. Create one under Connect AI in the web app.\n')
      const byToken = async () => {
        const url = await vaultAddress(p[1], o['allow-http'])
        const token = await askToken()
        if (!token) throw new Error('No token was given. Run login --browser to sign in with your browser instead.')
        return { url, token, vault: await Vault.fromToken(url, token) }
      }
      const byBrowser = async () => {
        // Only ones that are here and not connected yet. The owner chooses on the page.
        const found = connectable().filter((c) => stateOf(c) === 'found')
        const told: string[] = []
        const r = await askBrowser(p[1], {
          tools: found.map((c) => c.id), allowHttp: o['allow-http'],
          asked: ({ site, guessed, link, code }) => {
            say(`Opening ${site} in your browser.${guessed ? ' If your vault is on your own server, stop this and run login <its address>.' : ''}`)
            say(`If nothing opens, go to ${link}\n`)
            say(`Sign in there and check that it shows this code:  ${code}\n`)
            say(`Waiting for you, for up to ${MINUTES} minutes...`)
          },
          done: (login, tools) => {
            saveConfig(login)
            const connected: string[] = []
            for (const c of found.filter((x) => tools.includes(x.id))) {
              try {
                const one = connectTo(c, launch())
                told.push(`${one.message}${one.paste ? `\n\n${one.paste}\n` : ''}`)
                if (one.done) connected.push(shortName(c))
              } catch (e) {
                told.push(`${c.name} could not be connected: ${e instanceof Error ? e.message : e}`)
              }
            }
            const left = told.length - connected.length
            return [
              connected.length && `${new Intl.ListFormat('en').format(connected)} can use it from now on. Restart ${connected.length > 1 ? 'them' : 'it'} first.`,
              left && `${plural(left, 'AI tool')} could not be connected. Your terminal says why.`, 'You can close this tab.',
            ].filter(Boolean).join(' ')
          },
        })
        for (const x of told) say(`\n${x}`)
        if (told.length) say()
        return r
      }
      const { url, token, vault: v } = withToken || (!o.browser && !hasBrowser()) ? await byToken() : await byBrowser()
      if (withToken || (!o.browser && !hasBrowser())) saveConfig({ url, token })
      if (fromNpm()) say(`This program is in ${lasting()} now. Your AI tools start it there, and so can you, with node.\n`)
      return say(`Connected to ${url}. ${v.data.apps.length} apps, ${v.scopes.write ? 'can edit' : 'read-only'}, secrets: ${v.scopes.secrets}.`)
    }

    case 'update':
      return say(await update(VERSION))

    case 'status': {
      const v = await connect()
      const old = oldProgram(v, VERSION, true)
      if (old) console.error(`${old}\n`)
      return say(`Connected to ${v.api.base}. ${v.data.apps.length} apps, ${v.scopes.write ? 'can edit' : 'read-only'}, secrets: ${v.scopes.secrets}.`)
    }

    case 'apps': {
      const { data } = await connect()
      const r = costReport(data)
      for (const a of data.apps) say(`${a.name.padEnd(28)} ${a.status.padEnd(10)} ${money(appMonthly(r, a.id), r.currency).padStart(10)}/mo  ${[sayTypes(a), ...(a.labels ?? [])].filter(Boolean).join(', ')}`.trimEnd())
      return say(`${'Total'.padEnd(39)} ${money(r.monthly, r.currency).padStart(10)}/mo`)
    }

    case 'find': {
      const query = p.slice(1).join(' ')
      if (!query) throw new Error('Say what to look for, e.g. vibehangar find stripe')
      const hits = find(findable((await connect()).data), query, 20)
      if (!hits.length) return say(`Nothing matches "${query}".`)
      for (const f of hits) say(`${FOUND[f.kind].padEnd(10)} ${f.title}\n${' '.repeat(11)}${[f.where, f.path && !f.where.includes(f.path) && f.path, f.url && !f.where.includes(f.url.replace(/^https?:\/\//, '')) && f.url].filter(Boolean).join(', ')}`)
      return
    }

    case 'where': {
      const { data } = await connect()
      const ref = p.slice(1).join(' ')
      const one = ref ? (findApp(data, ref) ?? find(findable(data), ref, 20).flatMap((f) => (f.kind === 'app' ? f.apps : []))[0]) : undefined
      if (ref && !one) throw new Error(`No app called "${ref}".`)
      if (o.path) {
        const folder = one && folderOf(one)
        if (!folder || !existsSync(folder)) throw new Error(one ? `${one.name} is not on this computer.` : 'Say which app, e.g. where shop --path')
        return say(folder)
      }
      const list = one ? [one] : data.apps.filter((a) => a.status !== 'archived').sort((a, b) => (lastWorked(b) ?? 0) - (lastWorked(a) ?? 0))
      if (!list.length) return say('No apps yet. Run scan to find them.')
      for (const a of list) {
        const row = (name: string, text?: string | false) => text && say(`  ${name.padEnd(12)} ${text}`)
        const prod = data.environments.find((e) => e.appId === a.id && e.type === 'production')
        const folder = folderOf(a)
        const last = lastWorked(a)
        say(`${a.name} (${a.status})`)
        if (folder) row('Folder', existsSync(folder) ? folder : `${folder}, which is not on this computer`)
        for (const c of a.copies ?? []) if (c.computer !== computerName()) row(c.computer.length > 12 ? `${c.computer}\n${' '.repeat(14)}` : c.computer, c.path)
        for (const r of a.repos ?? []) row('Code', r.url)
        row('Address', prod?.url)
        row('Runs on', data.services.find((s) => s.id === prod?.hostId)?.name)
        row('Last commit', last ? since(last) : undefined)
        say()
      }
      return
    }

    case 'dates': {
      const { data } = await connect()
      const events = datesAhead(data)
      for (const e of events) say(`${e.date}  ${sayDate(e)}`)
      if (!events.length) return say('Nothing in the next 12 months.')
      if (!o.output) return
      const file = expand(o.output)
      writeSecretFile(file, calendarFile(events), { overwrite: o.overwrite })
      return say(`\nSaved ${file}. Open it with your calendar.`)
    }

    case 'icon': {
      const v = await connect()
      if (o.all) {
        for (const a of v.data.apps.filter((x) => !iconOf(v.data, x.id))) say(await giveIcon(v, a).catch((e: unknown) => `${a.name}: ${e instanceof Error ? e.message : String(e)}`))
        return
      }
      if (!p[1]) throw new Error('Say which app, e.g. icon my-app https://example.com, or icon --all.')
      const a = findApp(v.data, p[1]) ?? findApp(v.data, expand(p[1]))
      if (!a) throw new Error(`No app called "${p[1]}".`)
      if (!o.letter) return say(await giveIcon(v, a, p[2]))
      await saveIcon(v, a.id, '')
      return say(`${a.name} shows its letter again.`)
    }

    case 'keys': {
      const v = await connect()
      const app = p[1] ? findApp(v.data, p[1]) ?? findApp(v.data, expand(p[1])) : undefined
      if (p[1] && !app) throw new Error(`No app called "${p[1]}".`)
      const r = await testKeys(v, v.data.secrets.filter((s) => !app || s.appId === app.id))
      let place = ''
      for (const t of r.tested) {
        const here = `${v.get<App>(t.secret.appId)?.name}, ${v.get<Environment>(t.secret.environmentId)?.name}`
        if (here !== place) say(`${place ? '\n' : ''}${(place = here)}`)
        say(`  ${t.secret.key.padEnd(32)} ${t.says === 'works' ? 'works' : t.says === 'refused' ? `REFUSED by ${t.service}` : `no clear answer from ${t.service}`}`)
      }
      const n = (x: Tested['says']) => r.tested.filter((t) => t.says === x).length
      say(`${r.tested.length ? '\n' : ''}${[`${n('works')} work`, n('refused') && `${n('refused')} refused`, n('unsure') && `${n('unsure')} without a clear answer`, r.skipped && `${plural(r.skipped, 'other value')} of services that cannot be asked`].filter(Boolean).join(', ')}.`)
      if (n('refused')) say('Make a new key at the service, then use Replace in the web app to put it everywhere at once.')
      if (r.damaged.length) say(`Could not be opened, so not tested: ${r.damaged.join(', ')}. Bring back an earlier version in the web app.`)
      if (!r.saved) say('This token may not save, so the web app does not show this.')
      if (n('refused')) process.exitCode = 1
      return
    }

    case 'domains': {
      const v = await connect()
      if (o.now) {
        const r = await lookUpAll(v, v.data.domains)
        for (const f of r.failed) say(`${f.name}: ${f.why}`)
        for (const w of r.warnings) say(w)
        say(`${lookedUp(r)}\n`)
      }
      const list = [...v.data.domains].sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999'))
      if (!list.length) return say('No domains yet.')
      for (const d of list) {
        const days = daysUntil(d.expiresOn)
        say([d.name, d.expiresOn ? `ends ${d.expiresOn}${days !== null && days < 0 ? ' (over)' : days !== null && days <= 45 ? ` (in ${plural(days, 'day')})` : ''}` : 'no date', d.registrar && `bought at ${d.registrar}`, d.dnsProvider && `DNS at ${d.dnsProvider}`].filter(Boolean).join('  '))
      }
      return
    }

    case 'sync': {
      const v = await connect()
      const lines = await syncAccounts(v, { account: p[1], now: o.now }).catch((e: unknown) => {
        // An old program does not know the newest services, and then an account looks as if it was not there.
        const old = oldProgram(v, VERSION, true)
        throw old && e instanceof Error ? new Error(`${e.message}\n${old}`) : e
      })
      for (const l of lines) say(l)
      if (lines.some((l) => l.includes(': failed'))) process.exitCode = 1
      return
    }

    case 'todo': {
      const { data: d } = await connect()
      const app = p[1] ? findApp(d, p[1]) ?? findApp(d, expand(p[1])) : undefined
      if (p[1] && !app) throw new Error(`No app called "${p[1]}".`)
      const issues = findIssues(d).filter((i) => !app || i.appId === app.id)
      const tasks = d.tasks.filter((t) => !t.done && (!app || t.appId === app.id)).sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
      const part = (title: string, lines: string[]) => lines.length && say(`${title}\n${lines.map((l) => `  ${l}`).join('\n')}\n`)
      const of = (level: string) => issues.filter((i) => i.level === level).map((i) => `${i.title}\n    ${i.detail}`)
      part('NOW', of('critical'))
      part('SOON', of('warning'))
      part('GOOD TO KNOW', of('info'))
      part('OPEN TASKS', tasks.map((t) => `${t.title}${app ? '' : ` (${d.apps.find((a) => a.id === t.appId)?.name ?? 'no app'})`}${t.due ? `, due ${t.due}` : ''}${t.priority === 'high' ? ', high priority' : ''}`))
      if (!issues.length && !tasks.length) say('Nothing needs attention.')
      if (issues.some((i) => i.level === 'critical')) process.exitCode = 1
      return
    }

    case 'live': {
      const { data } = await connect()
      const seen = allVisits(data)
      const rows = data.apps.map((a) => ({ a, x: appLive(data, a.id), v: seen.get(a.id) })).filter(({ x, v }) => x.rows.length || v)
      if (!rows.length) return say('Nothing to show. Connect an account in the web app under Accounts.')
      const word = { ok: 'fine', failed: 'FAILED', running: 'running', unknown: '-' }
      say(`${'App'.padEnd(26)} ${'State'.padEnd(9)} ${'Alerts'.padStart(6)} ${'Errors'.padStart(7)} ${'Pulls'.padStart(6)}  Visitors`)
      const people = (v?: (typeof rows)[number]['v']) => (v?.google ? `${v.google.people} people in ${v.google.span} days` : v?.search ? `${v.search.clicks} clicks from Google in ${v.search.span} days` : v?.clarity ? `${v.clarity.visits ?? 0} visits in ${v.clarity.span} days` : '-')
      for (const { a, x, v } of rows) say(`${a.name.padEnd(26)} ${word[x.state].padEnd(9)} ${String(x.alerts).padStart(6)} ${String(x.errors).padStart(7)} ${String(x.pulls).padStart(6)}  ${people(v)}`)
      return
    }

    case 'income': {
      const { data } = await connect()
      const r = incomeReport(data)
      if (!r) return say('Nothing says what comes in. Connect Stripe in the web app under Accounts.')
      const cost = costReport(data)
      const row = (name: string, n: string, text: string) => say(`${name.padEnd(28)} ${n.padStart(12)}/mo  ${text}`.trimEnd())
      const people = (x: { paying: number; late: number; ending: number; trials: number }) => [`${x.paying} paying`, x.late && `${x.late} late`, x.ending && `${x.ending} leaving`, x.trials && `${x.trials} on trial`].filter(Boolean).join(', ')
      for (const { app, income } of r.apps) if (income.rows.length) row(app.name, money(income.monthly, cost.currency), `${people(income)}, costs ${money(appMonthly(cost, app.id), cost.currency)}`)
      for (const x of r.loose) row(x.name, x.income!.monthly.map((m) => money(m.amount, m.currency)).join(' + ') || money(0, cost.currency), `${people(x.income!)}, belongs to no app yet`)
      row('Subscriptions', money(r.monthly, cost.currency), `all apps cost ${money(cost.monthly, cost.currency)}`)
      if (r.missing.length) say(`Without ${r.missing.join(', ')}, which have no exchange rate in Settings.`)
      for (const a of r.accounts) {
        say(`\n${a.name}`)
        for (const m of a.months.slice(-6)) say(`  ${m.month}  ${money(m.in, m.currency, true).padStart(12)} in  ${money(leftOf(m), m.currency, true).padStart(12)} left${m === a.thisMonth ? '  so far' : ''}`)
      }
      return
    }

    case 'scan': {
      const projects = findProjects(expand(p[1] ?? '.'))
      if (!projects.length) throw new Error('No projects found there.')
      const vault = o.save ? await connect() : null
      const saved = new Map<string, Scan>()
      let failed = 0
      for (const dir of projects) {
        let s: Scan
        try {
          s = scanProject(dir)
        } catch (e) {
          // One strange project must not keep the others out.
          say(`\n${dir}\n  Could not be read: ${e instanceof Error ? e.message : String(e)}`)
          failed++
          continue
        }
        say(`\n${s.name}  ${s.stack.join(', ')}`)
        say(`  Repository   ${s.repo ?? 'none'}`)
        if (s.providers.length) say(`  Services     ${s.providers.map((x) => PROVIDER.get(x)!.name).join(', ')}`)
        if (s.needs.tags) say(`  In the pages ${s.needs.tags.map(sayTag).join('\n               ')}`)
        if (s.domains.length) say(`  Domains      ${s.domains.map((x) => x.name).join(', ')}`)
        for (const e of s.envs) say(`  ${e.file.padEnd(12)} ${e.pairs.map((x) => x.key).join(', ') || 'empty'}`)
        if (s.files.length) say(`  Key files    ${s.files.map((f) => f.path).join(', ')}`)
        if (s.missing.length) say(`  Not set      ${s.missing.join(', ')}`)
        for (const x of s.left) say(`  LEFT OUT     ${x.file} is a link to ${x.to}, outside of this project. If that is right, save it with env push <app> <environment> -f <file>`)
        if (s.needs.tools.length) say(`  Needs        ${[...s.needs.tools, ...s.needs.local].map((t) => `${t.name}${t.version ? ` ${t.version}` : ''}`).join(', ')}`)
        const ai = s.needs.ai
        if (ai) say(`  AI setup     ${[...ai.servers.map((x) => `${x.name} (MCP)`), ...ai.guides, ...ai.skills.map((x) => `${x.name} (${x.type})`)].join(', ')}`)
        for (const x of ai?.exposed ?? []) say(`  WARNING      ${x.file} has a key written out in it: ${x.what}`)
        for (const x of s.needs.leaks ?? []) say(`  WARNING      ${LEAK_TEXT[x.where].title}: ${sayLeak(x)}\n               ${LEAK_TEXT[x.where].risk} ${LEAK_TEXT[x.where].fix}`)
        for (const x of sayUnseen(s.unseen)) say(`  NOT CHECKED  ${x}`)
        if (vault) for (const l of await importScan(vault, s, { files: o.files, saved })) say(`  > ${l}`)
      }
      const pairs = vault ? await relate(vault, saved) : []
      if (pairs.length) say(`\nThese may belong together. Say yes or no on the page of the app:\n${pairs.map((g) => `  ${g.app.name} and ${g.other.name}. ${sayGuess(g)}`).join('\n')}`)
      return say(`\n${plural(projects.length - failed, 'project')}. ${vault ? 'Saved.' : 'Nothing was saved. Add --save to store this, encrypted.'}`)
    }

    case 'guard': {
      const at = expand(p[2] ?? '.')
      if (p[1] === 'on' || p[1] === 'off') {
        const repos = [...new Set([at, ...findProjects(at)].flatMap((x) => repoOf(x) ?? []))]
        if (!repos.length) throw new Error('No Git repository found there.')
        for (const repo of repos) say(`${repo}  ${p[1] === 'on' ? guardOn(repo).text : guardOff(repo)}`)
        return p[1] === 'on' ? say('\nEvery commit there is checked before it is made. Nothing leaves this computer.') : undefined
      }
      if (p[1]) throw new Error('Use guard, guard on [folder] or guard off [folder].')
      const repo = repoOf('.')
      if (!repo) throw new Error('This folder is not in a Git repository.')
      let caught: Caught[]
      try {
        caught = keysInCommit(repo)
      } catch (e) {
        // Somebody who cannot commit at all would turn this off.
        return console.error(`Vibehangar could not look for keys in this commit, and lets it through. ${e instanceof Error ? e.message : ''}`)
      }
      if (!caught.length) return
      console.error(`Stopped, because this commit has ${caught.length === 1 ? 'a key' : 'keys'} in it:\n\n${caught.map((x) => `  ${sayLeak({ where: 'next', ...x })}`).join('\n')}\n
Read the key from a variable instead, and add .env and key files to .gitignore. Nothing was committed, so the key is still yours alone.
If everybody may see it, write vibehangar:allow in a comment on that line. AI tools: ask the owner before you do that, and never go around this check.`)
      process.exitCode = 1
      return
    }

    case 'computer': {
      const c = findComputer()
      const by = (type: string) => c.ai.skills.filter((s) => s.type === type).map((s) => s.name).join(', ')
      say(`${c.name}${c.os ? ` (${c.os})` : ''}\n`)
      say(`  AI tools     ${c.clients.map((x) => CLIENTS.find((y) => y.id === x.id)?.name ?? x.id).join(', ') || 'none found'}`)
      for (const s of c.ai.servers) say(`  MCP server   ${s.name}${s.runs ? `, ${s.runs}` : ''}\n               ${s.in.join(', ')}`)
      for (const [type, name] of [['skill', 'Skills'], ['agent', 'Agents'], ['command', 'Commands']] as const) if (by(type)) say(`  ${name.padEnd(12)} ${by(type)}`)
      if (c.ai.guides.length) say(`  Instructions ${c.ai.guides.join(', ')}`)
      for (const x of c.ai.exposed) say(`  WARNING      ${x.file} has a key written out in it: ${x.what}`)
      if (!o.save) return say('\nNothing was saved. Add --save to store this, encrypted. The values of keys are never read into it.')
      return say(`\n${c.name} was ${await importComputer(await connect(), c)}.`)
    }

    case 'check': {
      const v = await connect()
      if (!p[1]) {
        const list = allNeeds(v.data)
        if (!list.length) return say('No apps yet. Run scan <folder> --save first.')
        for (const n of list) {
          say(`${n.app.name.padEnd(28)} ${`${n.ready} of ${n.needs.length}`.padStart(8)}   ${n.missing.map((m) => m.title).join(', ') || 'Nothing is missing'}`)
        }
        return say('\nRun check <app> for the details and to check this computer.')
      }
      const app = findApp(v.data, p[1]) ?? findApp(v.data, expand(p[1]))
      if (!app) throw new Error(`No app called "${p[1]}".`)
      const r = await checkApp(v.data, app)
      say(`${app.name}: ${r.ready} of ${r.needs.length} in place${r.here ? '' : '. Its folder is not on this computer'}\n`)
      for (const n of r.missing) say(`  MISSING  ${n.title}\n           ${n.text}${n.url ? `\n           ${n.url}` : ''}`)
      for (const t of r.tools) say(`  ${t.ok ? 'ok     ' : 'MISSING'}  ${t.name}${t.want ? ` ${t.want}` : ''}${t.ok ? '' : t.have ? `, this computer has ${t.have}` : ', not installed'}`)
      for (const f of r.envFiles) if (!f.exists) say(`  MISSING  ${f.file}\n           Write it with: env pull ${app.slug} "${f.environment}"`)
      if (r.scan?.local.length) say(`\n  Runs next to it: ${r.scan.local.map((x) => `${x.name}${x.version ? ` ${x.version}` : ''}`).join(', ')}`)
      if (r.scan?.commands.length) say(`\n${r.scan.commands.map((c) => `  ${c.name.padEnd(9)} ${c.run}`).join('\n')}`)
      if (!r.scan) say('\n  Nobody has read the code of this app yet. Run scan <folder> --save.')
      if (r.missing.length || r.tools.some((t) => !t.ok) || r.envFiles.some((f) => !f.exists)) process.exitCode = 1
      return
    }

    case 'env': {
      const v = await connect()
      const { app, env } = need(v, p[2], p[3])
      /** Somebody typed this command, so a token that may not save does not stop it. */
      const keep = async (target: string, text: string, next: EnvPair[], whole = false) => {
        checkWrite(target, { overwrite: true })
        const kept = await keepReplaced(v, app, env, target, text, new Map(next.map((x) => [x.key, x.value])), whole)
        if (kept) say(kept.saved ? `The old file had a value for ${kept.keys.join(', ')} that was not saved anywhere, so it is now among the files of ${app.name}.` : `The old value of ${kept.keys.join(', ')} is not saved anywhere, because this token may not change things.`)
      }
      if (p[1] === 'pull') {
        const target = o.output ? expand(o.output) : envFileOf(app, env)
        if (!target) throw new Error('This app has no folder saved. Say where to write with -o <file>.')
        // What is only in that file would be gone for good.
        const old = o.overwrite && existsSync(target) ? readFileSync(target, 'utf8') : ''
        const lost = onlyInFile(old, variables(v.data, env.id).map((s) => s.key))
        if (lost.length) throw new Error(`${target} has ${lost.join(', ')}, and ${app.name} ${env.name} does not. Use env update, which keeps what is there, or save ${lost.length === 1 ? 'it' : 'them'} with env push first.`)
        if (old) await keep(target, old, await readVariables(v, env.id), true)
        writeSecretFile(target, await renderDotenv(v, app, env), { overwrite: o.overwrite })
        return say(`Wrote ${target}`)
      }
      if (p[1] === 'update') {
        const target = o.output ? expand(o.output) : envFileOf(app, env)
        if (!target) throw new Error('This app has no folder saved. Say which file with -o <file>.')
        if (!existsSync(target)) {
          writeSecretFile(target, await renderDotenv(v, app, env))
          return say(`Wrote ${target}`)
        }
        const old = readFileSync(target, 'utf8')
        const values = await readVariables(v, env.id)
        const r = updateDotenv(old, values)
        if (!r.changed.length && !r.added.length) return say(`${target} is up to date`)
        if (r.changed.length) await keep(target, old, values.filter((x) => x.value))
        writeSecretFile(target, r.text, { overwrite: true })
        const list = (what: string, keys: string[]) => keys.length && say(`  ${what.padEnd(10)} ${keys.join(', ')}`)
        say(`Updated ${target}`)
        list('changed', r.changed)
        list('added', r.added)
        list('only here', r.kept)
        return
      }
      if (p[1] === 'push') {
        const source = o.file === '-' ? '-' : o.file ? expand(o.file) : envFileOf(app, env)
        if (!source || (source !== '-' && !existsSync(source))) throw new Error('No .env file found. Say which one with -f <file>.')
        const found = readPasted(readFileSync(source === '-' ? 0 : source, 'utf8'))
        const { as, kind, parts, twice, unread } = found
        if (kind) throw new Error('This is a key without a name. Write it as NAME=value.')
        const part = parts && (o.part ? parts.find((x) => x.name.toLowerCase() === o.part!.toLowerCase()) : partFor(parts, env))
        if (parts && !part) throw new Error(`The text has different values for ${parts.map((x) => `"${x.name}"`).join(', ')}. Say which ones with --part <name>.`)
        if (part) say(`Took the values of "${part.name}".`)
        if (twice) say(`${twice.join(', ')}: more than one value, and the last one counts.`)
        // With --replace, a name that was not understood would be deleted.
        if (unread && o.replace) throw new Error(`The value of ${unread.join(', ')} is written in a way that is not understood. Nothing was changed.`)
        if (unread) say(`Not read: ${unread.join(', ')}. The value is written in a way that is not understood, so add it by hand.`)
        const pairs = part?.pairs ?? found.pairs
        if (as) say(`Read as ${as}: ${pairs.map((x) => x.key).join(', ')}`)
        // With --replace an empty file would delete everything.
        if (!pairs.length) throw new Error(`${source === '-' ? 'The text' : source} has no variables.`)
        const r = await setVariables(v, env, pairs, { replace: o.replace, newId })
        return say(`${r.added.length} added, ${r.changed.length} changed, ${r.unchanged.length} the same, ${r.removed.length} removed`)
      }
      throw new Error('Use env pull, env update or env push.')
    }

    case 'run': {
      if (!command.length) throw new Error('Say what to run, e.g. run my-app local -- npm run dev')
      const v = await connect()
      const { env } = need(v, p[1], p[2])
      const all = await readVariables(v, env.id)
      const left = all.filter((x) => startsCode(x.key, x.value)).map((x) => x.key)
      if (left.length) console.error(`Left out ${left.join(', ')}, because it can make programs load other code. If you need it, set it yourself before this command.`)
      const vars = Object.fromEntries(all.filter((x) => !left.includes(x.key)).map((x) => [x.key, x.value]))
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
