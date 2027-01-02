import { chmodSync } from 'node:fs'
import { build } from 'esbuild'
import { noLocalPaths } from './no-local-paths.ts'

// One file with no dependencies, which the server offers at /cli.mjs.
await build({
  entryPoints: ['cli/main.ts'],
  outfile: 'dist/cli.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  legalComments: 'none',
  // Otherwise a linked node_modules writes the path it leads to into the file.
  preserveSymlinks: true,
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
})
noLocalPaths('dist')
chmodSync('dist/cli.mjs', 0o755)
console.log('Built dist/cli.mjs')
