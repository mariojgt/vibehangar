import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { importScan } from '../../cli/folders.ts'
import { findProjects, scanProject } from '../../cli/scan.ts'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { createVault, unlock } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import type { App } from '../../shared/model.ts'
import type { Vault } from '../../shared/vault.ts'
import { open, startUi, type Ui } from './browser.ts'

// Built from parts, so that nobody takes them for real ones.
const LIVE = ['sk', 'live', 'made0up0for0this0test0only'].join('_')
const APP = ['base64', 'made0up0for0this0test0only'].join(':')
const MAPS = ['AI', 'za', 'Sy0made0up0for0this0test0only0123456'].join('')

let ui: Ui
let code: string
before(async () => {
  ui = await startUi()
  code = join(realpathSync(mkdtempSync(join(tmpdir(), 'vh-scan-'))), 'code')
  const put = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(code, name)), { recursive: true })
      writeFileSync(join(code, name), text)
    }
  }
  put({
    'shop/package.json': JSON.stringify({ description: 'Sells things', engines: { node: '>=24' }, scripts: { dev: 'next dev' }, dependencies: { next: '16', react: '19', stripe: '20', '@supabase/supabase-js': '3' } }),
    'shop/.env': `STRIPE_SECRET_KEY=${LIVE}\nDATABASE_URL=postgres://localhost/shop\n`,
    'shop/.env.production': 'NEXT_PUBLIC_SITE_URL=https://harbour-shop.app\nRESEND_API_KEY=re_made_up\nEMPTY=\n',
    'shop/.env.example': 'STRIPE_SECRET_KEY=\nSENTRY_DSN=\n',
    'shop/.gitignore': '.env.production\nlocal.json\nnode_modules/\n',
    'shop/local.json': `{"key":"${LIVE}"}`,
    'shop/src/pay.ts': `const key = "${LIVE}"\nconst mail = process.env.POSTMARK_API_TOKEN\n`,
    'shop/src/map.ts': `\n\nconst maps = "${MAPS}"\n`,
    'shop/node_modules/stripe/package.json': '{"name":"stripe"}',
    'shop/android/app/build.gradle': 'android { defaultConfig { applicationId "com.example.shop"\nversionCode 12\nversionName "1.4" } }',
    'shop/android/app/upload.jks': 'not really a key',
    'shop/vercel.json': '{}',
    'shop/CLAUDE.md': '# How to work here',
    'shop/.mcp.json': '{"mcpServers":{"docs":{"command":"npx","args":["-y","docs-server"]}}}',
    'shop/.claude/skills/ship/SKILL.md': '---\nname: ship\n---\n',
    'group/api/composer.json': '{"require":{"laravel/framework":"^13"}}',
    'group/api/.env': `\uFEFFAPP_KEY=${APP}\nMAIL_HOST=smtp.postmarkapp.com\n`,
    // As in a worktree whose repository was not copied along.
    'group/api/.git': 'gitdir: ../../nowhere/.git/worktrees/api\n',
    'other/api/go.mod': 'module example.com/api\n\nrequire github.com/gin-gonic/gin v1.10.0\n',
    'notes/readme.txt': 'nothing here',
  })
  const git = (...args: string[]) => execFileSync('git', ['-C', join(code, 'shop'), '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { stdio: 'ignore' })
  git('init', '-q')
  git('remote', 'add', 'origin', 'git@github.com:example/shop.git')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  // What a browser says about the age of a file has no fractions.
  for (const f of ['shop/.env', 'shop/.env.production', 'group/api/.env']) utimesSync(join(code, f), 1_790_000_000, 1_790_000_000)
})
after(async () => {
  await ui.stop()
  rmSync(dirname(code), { recursive: true, force: true })
})

/** Everything in a vault, by name instead of by id, and with the values. */
async function all(v: Vault) {
  const d = v.data
  const name = new Map<string | undefined, string>([...d.apps.map((a) => [a.id, a.name] as const), ...d.environments.map((e) => [e.id, e.envFile ?? e.name] as const), ...d.services.map((s) => [s.id, s.provider] as const)])
  const values = await v.readSecrets(d.secrets.map((s) => s.id))
  const sorted = <T>(list: T[]): T[] => list.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
  return {
    apps: d.apps.map(({ id, rev, updatedAt, needs, copies, ...a }) => ({ ...a, needs: { ...needs, at: 0 } })),
    environments: sorted(d.environments.map((e) => [name.get(e.appId), e.name, e.type, e.envFile, e.url])),
    secrets: sorted(d.secrets.map((s) => [name.get(s.appId), name.get(s.environmentId), s.key, values.get(s.id), name.get(s.serviceId)])),
    services: d.services.map((s) => [s.name, s.appIds.map((x) => name.get(x)).sort()]),
    domains: d.domains.map((x) => [x.name, x.appIds.map((y) => name.get(y)), name.get(x.environmentId)]),
    files: await Promise.all(d.files.map(async (f) => [name.get(f.appId), f.path, f.purpose, new TextDecoder().decode(await v.downloadFile(f.id))])),
  }
}
const start = async (options: { picker: boolean }) => {
  const s = await ui.server()
  const { vault } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  const p = await ui.page()
  if (!options.picker) await p.addInitScript(() => void delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker)
  await p.goto(s.url)
  await p.getByLabel('Master password').fill(PASSWORD)
  await p.keyboard.press('Enter')
  await p.getByRole('button', { name: 'Scan a folder' }).click()
  await p.getByRole('heading', { name: 'Where do you keep your projects?' }).waitFor()
  return { p, vault, url: s.url }
}
const row = (p: Page, name: string) => p.getByRole('listitem').filter({ has: p.getByRole('checkbox', { name, exact: true }) })

test('a scan in the page saves the same as one on the command line', async () => {
  const { p, vault } = await start({ picker: false })
  await p.getByLabel('Folder', { exact: true }).setInputFiles(code)
  await p.getByRole('heading', { name: '3 projects' }).waitFor()
  await row(p, 'shop').getByText('5 variables in 2 files').waitFor()
  await row(p, 'shop').getByText('3 places where others may see a key').waitFor()
  assert.ok(!(await p.content()).includes(LIVE), 'values are never shown')
  await p.getByRole('alert').filter({ hasText: 'Git could not be read in 1 project' }).getByText('Keys in the repository of group/api may be missing here.').waitFor()
  await p.getByText('A page cannot look into older versions of your files').waitFor()
  await vault.sync()
  assert.equal(vault.data.apps.length, 0, 'nothing is saved before somebody says so')
  await p.getByLabel('Name of this computer').fill('Test-Mac')
  await p.getByLabel('Where the folder “code” is').fill(`${code}/`)
  await p.getByRole('button', { name: 'Save 3 apps' }).click()
  await p.getByText('3 apps saved').waitFor()

  const s = await ui.server()
  const { vault: cli } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  for (const dir of findProjects(code)) {
    const scan = scanProject(dir)
    await importScan(cli, scan.name === 'api' ? { ...scan, name: `${dirname(dir).split('/').pop()}/api` } : scan, { files: true })
  }
  await vault.sync()
  const [here, there] = [await all(vault), await all(cli)]
  assert.deepEqual(here, there)
  assert.ok(here.secrets.some((x) => x[3] === LIVE))
  assert.deepEqual([here.domains.length, here.files.length, here.secrets.length], [1, 1, 7])
  assert.deepEqual(vault.data.apps.find((a) => a.name === 'shop')!.needs!.leaks!.map((x) => `${x.where} ${x.file}`), ['repo .env', 'repo android/app/upload.jks', 'code src/pay.ts'])
  const copies = vault.data.apps.map((a) => a.copies!.map((c) => [c.computer, c.path, !!c.worked]))
  assert.deepEqual(copies, [[['Test-Mac', `${code}/group/api`, false]], [['Test-Mac', `${code}/other/api`, false]], [['Test-Mac', `${code}/shop`, true]]])
  assert.deepEqual(ui.problems, [])
})

test('a folder from the browser\'s own question: some projects only, and a second time it updates them', async () => {
  const { p, vault, url } = await start({ picker: true })
  // The browser's window cannot be used from here, so the page gets a folder that the browser keeps for it.
  const files: [string, string][] = []
  const gather = (at: string) => {
    for (const e of readdirSync(join(code, at), { withFileTypes: true })) {
      const path = at ? `${at}/${e.name}` : e.name
      if (e.isDirectory()) (path !== 'shop/.git/objects' && path !== 'shop/.git/hooks') && gather(path)
      else if (statSync(join(code, path)).size < 1e6) files.push([path, readFileSync(join(code, path)).toString('base64')])
    }
  }
  gather('')
  await p.evaluate(async (files) => {
    const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('code', { create: true })
    for (const [path, data] of files) {
      const parts = path.split('/')
      let dir = top
      for (const x of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(x, { create: true })
      const w = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable()
      await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))
      await w.close()
    }
    Object.assign(window, { showDirectoryPicker: async () => top })
  }, files)
  await p.getByRole('button', { name: 'Choose folder' }).click()
  await p.getByRole('heading', { name: '3 projects' }).waitFor()
  await p.getByRole('button', { name: 'Choose none' }).click()
  assert.ok(await p.getByRole('button', { name: 'Save 0 apps' }).isDisabled())
  await row(p, 'shop').getByRole('checkbox').check()
  await p.getByLabel('Also save 1 signing key or similar file').uncheck()
  await p.getByRole('button', { name: 'Save 1 app' }).click()
  await p.getByText('1 app saved').waitFor()
  await vault.sync()
  assert.deepEqual([vault.data.apps.map((a) => a.name), vault.data.files.length, vault.data.secrets.length], [['shop'], 0, 5])
  assert.equal(vault.data.apps[0]!.localPath, undefined, 'nobody said where it is')

  // Something that only the command line can find out stays.
  const a = vault.data.apps[0]!
  await vault.patch(a.id, { description: 'My own words', needs: { ...a.needs!, leaks: [...a.needs!.leaks!, { where: 'history', file: 'old/.env', what: ['STRIPE_SECRET_KEY'] }] } })
  await p.reload()
  await p.evaluate(() => navigator.storage.getDirectory().then((d) => d.getDirectoryHandle('code')).then((top) => void Object.assign(window, { showDirectoryPicker: async () => top })))
  await p.getByLabel('Master password').fill(PASSWORD)
  await p.keyboard.press('Enter')
  await p.getByRole('button', { name: 'Choose folder' }).click()
  await row(p, 'shop').getByText('Updates shop').waitFor()
  await row(p, 'group/api').getByText('New').waitFor()
  await p.getByRole('button', { name: 'Save 3 apps' }).click()
  await p.getByText('3 apps saved').waitFor()
  const v = await unlock(url, PASSWORD)
  const shop = v.data.apps.filter((x) => x.name === 'shop')
  assert.equal(shop.length, 1)
  assert.equal(shop[0]!.description, 'My own words')
  assert.deepEqual(shop[0]!.needs!.leaks!.filter((x) => x.where === 'history').length, 1)
  assert.deepEqual(ui.problems, [])
  await open(p, '/')
  await p.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor()
})

test('a folder that is dropped on the page, and what happens with one that has nothing in it', async () => {
  const { p } = await start({ picker: true })
  const cdp = await p.context().newCDPSession(p)
  const drop = async (path: string) => {
    const box = (await p.getByRole('button', { name: 'Choose folder' }).boundingBox())!
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: box.x, y: box.y, data: { items: [], files: [path], dragOperationsMask: 1 } })
  }
  await drop(join(code, 'shop/package.json'))
  await p.getByText('That is not a folder.').waitFor()
  await drop(join(code, 'notes'))
  await p.getByRole('heading', { name: 'No projects in notes' }).waitFor()
  await drop(code)
  await p.getByRole('heading', { name: '3 projects' }).waitFor()
  await row(p, 'shop').getByText('5 variables in 2 files').waitFor()
  await row(p, 'group/api').getByText('2 variables in .env').waitFor()
  assert.deepEqual(ui.problems, [])
})

test('only a part of a repository is chosen: what was found in the repository before stays', async () => {
  const { p, vault } = await start({ picker: false })
  const top = mkdtempSync(join(tmpdir(), 'vh-part-'))
  try {
    mkdirSync(join(top, '.git'), { recursive: true })
    mkdirSync(join(top, 'web'), { recursive: true })
    writeFileSync(join(top, 'web/package.json'), '{"name":"web"}')
    writeFileSync(join(top, 'web/.env'), `STRIPE_SECRET_KEY=${LIVE}\n`)
    const leak = { where: 'repo' as const, file: '.env', what: ['STRIPE_SECRET_KEY'] }
    const id = await vault.create({ kind: 'app', name: 'web', slug: 'web', status: 'live', needs: { ...scanProject(join(code, 'other/api')).needs, leaks: [leak] } })
    await p.getByLabel('Folder', { exact: true }).setInputFiles(join(top, 'web'))
    await row(p, 'web').getByText('Updates web').waitFor()
    assert.equal(await p.getByText('Git could not be read').count(), 0, 'nothing is wrong, and nothing can be done about it')
    await p.getByRole('button', { name: 'Save 1 app' }).click()
    await p.getByText('1 app saved').waitFor()
    await vault.sync()
    assert.deepEqual(vault.get<App>(id)!.needs!.leaks, [leak])
    assert.deepEqual(ui.problems, [])
  } finally {
    rmSync(top, { recursive: true, force: true })
  }
})

test('on a phone it says where to do this', async () => {
  const s = await ui.server()
  await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  const p = await ui.page({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await p.goto(s.url)
  await p.getByLabel('Master password').fill(PASSWORD)
  await p.keyboard.press('Enter')
  await p.getByRole('button', { name: 'Scan a folder' }).click()
  await p.getByText('Open this page on your computer').waitFor()
})
