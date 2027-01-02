import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { noLocalPaths } from '../scripts/no-local-paths.ts'

test('a build that names the home folder of whoever made it is refused', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'build-'))
  t.after(() => rmSync(dir, { recursive: true }))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'cli.mjs'), '// node_modules/ajv/code.js')
  writeFileSync(join(dir, 'picture.png'), '/Users/ana/')
  assert.doesNotThrow(() => noLocalPaths(dir, '/Users/ana'))
  writeFileSync(join(dir, 'assets/a.js'), '// ../../../Users/ana/code/app/node_modules/ajv/code.js')
  assert.throws(() => noLocalPaths(dir, '/Users/ana'), /home folder is in assets\/a\.js\. Install/)
  writeFileSync(join(dir, 'assets/a.js'), '"C:\\\\Users\\\\ana\\\\code"')
  assert.doesNotThrow(() => noLocalPaths(dir, '/root'), 'nobody is called root')
})
