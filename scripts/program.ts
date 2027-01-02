import { chmodSync } from 'node:fs'
import { build, type Metafile } from 'esbuild'

/** The command-line program as one file with no dependencies. The server offers it at /cli.mjs, and npm gets the same one. */
export async function buildProgram(outfile: string): Promise<Metafile> {
  const { metafile } = await build({
    entryPoints: ['cli/main.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    legalComments: 'none',
    // Otherwise a linked node_modules writes the path it leads to into the file.
    preserveSymlinks: true,
    banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'warning',
    metafile: true,
  })
  chmodSync(outfile, 0o755)
  return metafile
}
