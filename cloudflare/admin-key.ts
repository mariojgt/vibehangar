/** Makes the key that lets you create invitations, keeps it in a file only you can read, and gives it to your Worker: npm run admin-key */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { KEY_FILE } from './invite.ts'

if (!existsSync(KEY_FILE)) writeFileSync(KEY_FILE, randomBytes(32).toString('base64url'), { mode: 0o600 })
const r = spawnSync('npx', ['wrangler', 'secret', 'put', 'ADMIN_KEY'], { cwd: import.meta.dirname, input: readFileSync(KEY_FILE), stdio: ['pipe', 'inherit', 'inherit'] })
if (r.status) process.exit(r.status)
console.log('Done. Make an invitation with: npm run invite -- https://your-address')
