import { spawn } from 'node:child_process'

// API on 7420 with restart on change, UI with hot reload on 7421.
const run = (cmd: string, args: string[], env = {}) => spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } })
const children = [
  run(process.execPath, ['--watch', 'server/index.ts'], { PUBLIC_URL: 'http://localhost:7421' }),
  run(process.execPath, ['node_modules/vite/bin/vite.js']),
]
for (const c of children)
  c.on('exit', () => {
    for (const o of children) o.kill()
  })
