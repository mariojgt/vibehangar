/** Makes an invitation for a hosted Vibehangar: node server/invite.ts [how many vaults] [days it works] */
import { join } from 'node:path'
import { createInvite } from './hosted.ts'

const [uses = 1, days = 14] = process.argv.slice(2).map(Number)
if (![uses, days].every((n) => Number.isInteger(n) && n > 0 && n <= 10000)) {
  console.error('Use whole numbers, for example: node server/invite.ts 5 30')
  process.exit(1)
}
// On Cloudflare there is no command line: cloudflare/invite.ts asks the server for one.
const code = createInvite(process.env.DATA_DIR || join(import.meta.dirname, '../data'), uses, days)
const url = (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 7420}`).replace(/\/+$/, '')
console.log(`${url}/#/new/${code}\n\nWorks for ${uses} ${uses === 1 ? 'vault' : 'vaults'}, for ${days} days.`)
