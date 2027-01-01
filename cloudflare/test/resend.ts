import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Takes emails like Resend does, and keeps them here. */
export async function fakeResend() {
  const mails: { from: string; to: string[]; subject: string; text: string; html: string }[] = []
  const state = { down: false }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c: Buffer) => (body += c.toString())).on('end', () => {
      const fine = req.method === 'POST' && req.url === '/emails' && req.headers.authorization === 'Bearer re_only_for_tests' && !!req.headers['user-agent']
      if (fine && !state.down) mails.push(JSON.parse(body) as (typeof mails)[number])
      res.writeHead(state.down ? 500 : fine ? 200 : 403, { 'Content-Type': 'application/json' }).end('{"id":"1"}')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, mails, state,
    /** The code in the newest email to this address. Waits for it: the server does not. */
    code: async (to: string, after = 0): Promise<string> => {
      for (let i = 0; i < 100; i++) {
        const m = mails.slice(after).findLast((x) => x.to[0] === to)
        if (m) return /^(\d{6}) is your/.exec(m.subject)![1]!
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error(`No email to ${to}`)
    },
    stop: async () => {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
    },
  }
}
