/** Makes the key that lets you create invitations, keeps it in a file only you can read, and gives it to your Worker: npm run admin-key */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeNew } from '../cli/files.ts'
import { KEY_FILE } from './invite.ts'

// The one made earlier is used again.
writeNew(KEY_FILE, randomBytes(32).toString('base64url'))
const r = spawnSync('npx', ['wrangler', 'secret', 'put', 'ADMIN_KEY'], { cwd: import.meta.dirname, input: readFileSync(KEY_FILE), stdio: ['pipe', 'inherit', 'inherit'] })
if (r.status) process.exit(r.status)
console.log('Done. Make an invitation with: npm run invite -- https://your-address')
