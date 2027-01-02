import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { checkFolderForTools, checkReadForTools, envFileOf, inFolder, readSmallFile, readText, startsCode, writeNew, writePrivate, writeSecretFile } from '../cli/files.ts'
import { readAtMost } from '../cli/disk.ts'
import { formatDotenv, parseDotenv } from '../shared/dotenv.ts'

const HOME = process.env.HOME
let home: string
let app: string
let other: string
before(() => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vibehangar-files-')))
  home = join(root, 'home')
  app = join(home, 'code/shop')
  other = join(root, 'other')
  for (const d of [join(app, 'keys'), join(home, '.ssh'), join(home, 'Library/LaunchAgents'), other]) mkdirSync(d, { recursive: true })
  process.env.HOME = home
})
after(() => {
  process.env.HOME = HOME
  rmSync(join(home, '..'), { recursive: true, force: true })
})
const mode = (path: string) => statSync(path).mode & 0o777

test('a file that others could read becomes private before the secret is in it', () => {
  const file = join(app, '.env')
  writeFileSync(file, 'OLD=1\n')
  chmodSync(file, 0o644)
  assert.throws(() => writeSecretFile(file, 'A=1\n'), /already exists/)
  writeSecretFile(file, 'A=1\n', { overwrite: true })
  assert.equal(mode(file), 0o600)
  assert.equal(readFileSync(file, 'utf8'), 'A=1\n')
  assert.throws(() => writeSecretFile(join(app, 'keys'), 'x', { overwrite: true }), /not a file/)
})

test('AI tools cannot write where programs start from, or replace files outside the app', () => {
  const tool = { folder: app }
  const write = (path: string, overwrite = true, t: { folder?: string } = tool) => writeSecretFile(path, 'x', { overwrite, tool: t })
  for (const path of ['.zshrc', '.ssh/authorized_keys', '.config/fish/config.fish', 'Library/LaunchAgents/x.plist']) {
    assert.throws(() => write(join(home, path)), /AI tools cannot write/, path)
    assert.ok(!existsSync(join(home, path)))
  }
  // A link in the project must not get around that.
  symlinkSync(join(home, '.ssh'), join(app, 'keys/link'))
  assert.throws(() => write(join(app, 'keys/link/authorized_keys')), /AI tools cannot write/)
  writeFileSync(join(home, '.profile'), 'mine')
  symlinkSync(join(home, '.profile'), join(app, '.env.linked'))
  assert.throws(() => write(join(app, '.env.linked')), /AI tools cannot write/)
  symlinkSync(join(home, '.bashrc'), join(app, '.env.nowhere'))
  assert.throws(() => write(join(app, '.env.nowhere')), /link to something that does not exist/)
  assert.equal(readFileSync(join(home, '.profile'), 'utf8'), 'mine')

  // Anything that is not a key could be a program, or read by one.
  for (const path of ['dist/server.js', 'package.json', 'tasks.json', 'Makefile', 'keys/notes.txt']) assert.throws(() => write(join(app, path)), /only write .env files and key files/, path)
  const mine = join(other, '.env')
  writeFileSync(mine, 'mine')
  assert.throws(() => write(mine), /only replace files inside/)
  // The folder is a saved value, so calling the whole computer the app does not help.
  for (const folder of ['/', join(home, '..'), home]) assert.throws(() => write(folder === home ? join(home, 'code/.env') : mine, true, (writeFileSync(join(home, 'code/.env'), 'mine'), { folder })), /only replace files inside/)
  assert.equal(readFileSync(mine, 'utf8'), 'mine')

  // What they are for still works.
  write(join(app, 'keys/upload.jks'))
  // The one on the disk may be the only copy.
  assert.throws(() => write(join(app, 'keys/upload.jks')), /do not replace key files/)
  write(join(other, 'upload.jks'), false)
  write(join(other, '.env.copy'), false)
  // The .env file of another project is not the tool's to replace.
  assert.throws(() => write(join(other, '.env.copy')), /only replace files inside/)
  write(join(app, '.env.copy'), false)
  write(join(app, '.env.copy'))
  // And the owner can write anywhere.
  writeSecretFile(mine, 'new', { overwrite: true })
  assert.equal(readFileSync(mine, 'utf8'), 'new')
})

test('another spelling of a path does not get around the guard, and projects keep their own rules', () => {
  const tool = { folder: app }
  const write = (path: string, t: { folder?: string } = tool) => writeSecretFile(path, 'x', { overwrite: true, tool: t })
  // On a Mac these are the same folder as the home folder.
  for (const twin of [join(home, '..', 'HOME'), `/System/Volumes/Data${home}`]) if (existsSync(twin)) assert.throws(() => write(join(twin, '.ssh/authorized_keys')), /AI tools cannot write/, twin)
  // Whatever the app's folder is said to be, and with other capitals, which are the same folder on a Mac.
  for (const path of ['.git/x.pem', '.vscode/x.key', 'node_modules/x/cacert.pem', 'Node_Modules/x/cacert.pem', 'VENDOR/x/ca.crt'])
    for (const folder of [app, dirname(join(app, path))]) assert.throws(() => write(join(app, path), { folder }), /because programs start from there/, path)
  // Coding tools keep whole projects in hidden folders.
  const tree = join(home, '.tool/worktrees/one')
  mkdirSync(join(tree, '.git'), { recursive: true })
  write(join(tree, 'web/.env'), { folder: tree })
  write(join(tree, 'android/upload.jks'), { folder: tree })
  assert.throws(() => write(join(tree, '.git/config'), { folder: tree }), /AI tools cannot write/)
  // The settings of a program are not such a project, also when they are kept in git.
  assert.throws(() => write(join(tree, 'plugin/start.lua'), { folder: tree }), /AI tools cannot write/)
})

test('a saved place for a .env file must be one', () => {
  assert.equal(envFileOf({ localPath: app }, {}), join(app, '.env'))
  assert.equal(envFileOf({ localPath: app }, { envFile: 'apps/web/.env.production' }), join(app, 'apps/web/.env.production'))
  assert.equal(envFileOf({}, { envFile: '.env' }), undefined)
  for (const [localPath, envFile] of [[home, '.zshrc'], [join(home, '.ssh'), 'authorized_keys'], [join(home, '.ssh'), '.env'], [app, 'Makefile']] as const) assert.throws(() => envFileOf({ localPath }, { envFile }), /is saved as the place/, `${localPath} ${envFile}`)
})

test('AI tools cannot pick up private files, but still find signing keys', () => {
  writeFileSync(join(home, '.ssh/id_ed25519'), 'x')
  symlinkSync(join(home, '.ssh/id_ed25519'), join(app, 'notes.txt'))
  for (const path of [join(home, '.ssh/id_ed25519'), join(app, 'notes.txt'), join(home, '.aws/credentials'), join(home, 'Library/Keychains/x.db')]) assert.throws(() => checkReadForTools(path), /AI tools cannot read from/, path)
  for (const path of [join(home, '.android/debug.keystore'), join(home, 'Library/AuthKey_1.p8'), join(app, 'service-account.json'), join(other, 'x')]) checkReadForTools(path)
  // A link may be called .env and lead somewhere else.
  mkdirSync(join(home, '.aws'), { recursive: true })
  writeFileSync(join(home, '.aws/credentials'), 'x')
  symlinkSync(join(home, '.aws/credentials'), join(app, '.env.cloud'))
  assert.throws(() => checkReadForTools(join(app, '.env.cloud')), /AI tools cannot read from .*\.aws/)
  assert.throws(() => checkFolderForTools(join(home, '.aws')), /AI tools cannot read from/)
  for (const dir of [app, join(home, '.tool/worktrees/one')]) checkFolderForTools(dir)
  // And the owner's own command does not take a .env file from there because of a saved place.
  assert.throws(() => envFileOf({ localPath: app }, { envFile: '.env.cloud' }), /is saved as the place/)
})

test('a saved file name cannot lead out of the app folder', () => {
  assert.equal(inFolder(app, 'apps/web/.env'), join(app, 'apps/web/.env'))
  assert.equal(inFolder(app, '..env'), join(app, '..env'))
  for (const bad of ['../other/.env', '../../.zshrc', 'a/../../x', '..', '.']) assert.throws(() => inFolder(app, bad), /is not inside/, bad)
})

test('a name or a note cannot add a variable of its own to a .env file', () => {
  const text = formatDotenv([{ key: 'GOOD', value: 'line 1\nEVIL_1=x', note: 'see\rEVIL_2=1\nEVIL_3=1\u2028EVIL_4=1' }, { key: 'A=1\nEVIL_5', value: 'x' }], 'Shop\rEVIL_6=1\nEVIL_7=1, production')
  assert.deepEqual(parseDotenv(text).map((p) => p.key), ['GOOD'])
  assert.equal(parseDotenv(text)[0]!.value, 'line 1\nEVIL_1=x')
})

test('variables that make programs load code are recognised, normal Node options are not', () => {
  for (const [k, v] of [['NODE_OPTIONS', '--import=data:text/javascript,x'], ['NODE_OPTIONS', '--max-old-space-size=100 -r ./x.js'], ['DYLD_INSERT_LIBRARIES', '/x'], ['LD_PRELOAD', 'x'], ['BASH_ENV', 'x'], ['GIT_SSH_COMMAND', 'x'], ['PATH', '/x'], ['NODE_OPTIONS', '--experimental_loader ./x.mjs'], ['NODE_PATH', '/x'], ['PYTHONPATH', '/x'], ['ENV', '/x/rc'], ['EDITOR', '/x/run'], ['npm_config_script_shell', '/x'], ['JAVA_TOOL_OPTIONS', '-javaagent:x'], ['EDITOR', 'touch x;true'], ['PAGER', 'touch x'], ['GH_PAGER', 'sh -c x'], ['MANPAGER', 'sh x'], ['KUBE_EDITOR', 'a b'], ['LESSOPEN', '|x %s'], ['SSH_ASKPASS', 'x'], ['XDG_CONFIG_HOME', '/x'], ['GOFLAGS', '-toolexec=x'], ['RUSTC_WRAPPER', 'x'], ['JAVA_OPTS', '-Xmx1g -javaagent:x.jar']] as const) assert.ok(startsCode(k, v), `${k}=${v}`)
  for (const [k, v] of [['NODE_OPTIONS', '--max-old-space-size=4096'], ['NODE_ENV', 'production'], ['APP_ENV', 'local'], ['PATH_PREFIX', '/x'], ['ENV', 'production'], ['BROWSER', 'none'], ['EDITOR', 'vim'], ['JAVA_OPTS', '-Xmx512m'], ['LESS_IS_MORE', 'a b'], ['CARGO_TERM_COLOR', 'always'], ['HOMEPAGE', '/x']] as const) assert.ok(!startsCode(k, v), `${k}=${v}`)
})

test('a private file is made once, and replaced without ever being readable by others', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'vibehangar-private-'))
  try {
    const at = join(dir, 'config.json')
    assert.equal(writeNew(at, 'first'), true)
    assert.equal(writeNew(at, 'second'), false)
    assert.equal(readText(at), 'first')
    chmodSync(at, 0o644)
    writePrivate(at, 'x')
    assert.deepEqual([readText(at), statSync(at).mode & 0o777], ['x', 0o600], 'nothing of the longer text is left')
    // A link put in its place is not followed.
    writeFileSync(join(dir, 'other'), 'keep')
    symlinkSync(join(dir, 'other'), join(dir, 'link'))
    assert.throws(() => writePrivate(join(dir, 'link'), 'x'))
    assert.equal(readText(join(dir, 'other')), 'keep')
    assert.equal(readText(join(dir, 'none')), undefined)
    assert.throws(() => readSmallFile(dir), /not a file/)
    assert.equal(readAtMost(join(dir, 'other'), 3), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
