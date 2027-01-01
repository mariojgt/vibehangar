/** Makes an invitation link for your Vibehangar on Cloudflare: npm run invite -- https://your-address [how many vaults] [days it works] */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const KEY_FILE = join(import.meta.dirname, '.admin-key')

const stop = (text: string): never => {
  console.error(text)
  process.exit(1)
}

if (import.meta.main) {
  const [address = '', uses = '1', days = '14'] = process.argv.slice(2)
  const url = URL.parse(address) ?? stop('Say where it runs, for example: npm run invite -- https://app.example.com 5 30')
  // The key opens the door for anyone who hears it, so it never travels unencrypted.
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') stop('Use the https:// address.')
  const key = process.env.ADMIN_KEY || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8').trim() : stop('Make the admin key first: npm run admin-key'))
  const res = await fetch(`${url.origin}/api/invites`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ uses: Number(uses), days: Number(days) }),
  }).catch(() => stop(`Could not reach ${url.origin}.`))
  const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string }
  if (!res.ok || !body.code) stop(body.error ?? `The server answered with ${res.status}.`)
  console.log(`${url.origin}/login#/new/${body.code}\n\nWorks for ${uses} ${uses === '1' ? 'vault' : 'vaults'}, for ${days} days.`)
}
