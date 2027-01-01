import { chmodSync } from 'node:fs'
import { build } from 'esbuild'

// One file with no dependencies, which the server offers at /cli.mjs.
await build({
  entryPoints: ['cli/main.ts'],
  outfile: 'dist/cli.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  legalComments: 'none',
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
})
chmodSync('dist/cli.mjs', 0o755)
console.log('Built dist/cli.mjs')
