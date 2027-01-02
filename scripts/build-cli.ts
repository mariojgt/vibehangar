import { noLocalPaths } from './no-local-paths.ts'
import { buildProgram } from './program.ts'

await buildProgram('dist/cli.mjs')
noLocalPaths('dist')
console.log('Built dist/cli.mjs')
