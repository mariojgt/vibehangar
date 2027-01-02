import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import { findProjects, scanProject } from '../cli/scan.ts'

/** Names that end with a slash are folders. */
function tree(t: TestContext, files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vh-find-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(name.endsWith('/') ? path : dirname(path), { recursive: true })
    if (!name.endsWith('/')) writeFileSync(path, text)
  }
  return root
}

test('projects are found in folders of folders, and a repository inside a project is one of its own', (t) => {
  const root = tree(t, {
    'shop/package.json': '{}', 'shop/apps/web/package.json': '{"dependencies":{"next":"1"}}',
    'work/clients/2026/ana/package.json': '{}', 'work/a/b/c/too-deep/package.json': '{}',
    'suite/.git/': '', 'suite/.env': 'SUITE_TOKEN=a', 'suite/projects/one/.git/': '', 'suite/projects/one/.env': 'STRIPE_SECRET_KEY=b', 'suite/projects/one/index.js': 'process.env.ONLY_ONE',
    'suite/module/.git': 'gitdir: ../.git/modules/module', 'suite/module/.env': 'MODULE_TOKEN=c', 'suite/node_modules/x/.git/': '',
    'suite/a/b/c/d/far/.git/': '', 'suite/a/b/c/d/far/.env': 'FAR_TOKEN=d',
    'notes/readme.txt': '',
  })
  symlinkSync(root, join(root, 'notes/again'))
  assert.deepEqual(findProjects(root).map((x) => relative(root, x)).sort(), ['shop', 'suite', 'suite/a/b/c/d/far', 'suite/projects/one', 'work/clients/2026/ana'])
  // Asked for by its name, a repository is only itself.
  assert.deepEqual(findProjects(join(root, 'suite')), [join(root, 'suite')])
  assert.deepEqual(findProjects(join(root, 'nowhere')), [])
  // And what belongs to the one inside is not counted for the outer one.
  const suite = scanProject(join(root, 'suite'))
  assert.deepEqual(suite.envs.map((e) => e.file), ['.env', 'module/.env'])
  assert.deepEqual(suite.providers, [])
  assert.ok(!JSON.stringify(suite.needs).includes('ONLY_ONE'))
  assert.deepEqual(scanProject(join(root, 'suite/projects/one')).providers, ['stripe'])
})

test('the home folder is not a project itself, and folders without projects are left alone there', (t) => {
  const home = tree(t, {
    'package.json': '{}', '.git/': '', 'Library/Cache/x/package.json': '{}', 'Music/app/package.json': '{}', '.hidden/app/package.json': '{}',
    'Documents/code/shop/package.json': '{}', 'Documents/a/b/c/deep/package.json': '{}', 'site/index.html': '', 'site/.git/': '',
  })
  const before = process.env.HOME
  process.env.HOME = home
  try {
    assert.deepEqual(findProjects(home).map((x) => relative(home, x)).sort(), ['Documents/a/b/c/deep', 'Documents/code/shop', 'site'])
    assert.deepEqual(findProjects(join(home, 'Music')).map((x) => relative(home, x)), ['Music/app'], 'unless somebody asks for it')
  } finally {
    process.env.HOME = before
  }
})

test('what a project is made with is also found one folder down, and not in its tests', (t) => {
  const root = tree(t, {
    'shop/server/go.mod': 'module shop', 'shop/site/astro.config.mjs': '', 'shop/site/package.json': '{"dependencies":{"astro":"5"}}', 'shop/examples/Gemfile': '', 'shop/a/b/c/Cargo.toml': '',
    'form/form.php': '<?php\n/**\n * Plugin Name: Form\n */', 'form/inc/a.php': '', 'look/style.css': '/*\nTheme Name: Look\n*/', 'look/index.php': '<?php', 'plain/index.php': '<?php echo "Plugin Name";',
  })
  const stack = (name: string) => scanProject(join(root, name)).stack
  assert.deepEqual(stack('shop'), ['Astro', 'Go'])
  assert.deepEqual(stack('form'), ['WordPress plugin'])
  assert.deepEqual(stack('look'), ['WordPress theme'])
  assert.deepEqual(stack('plain'), ['PHP'])
})
