import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createApp, type Options } from '../server/app.ts'

export async function startServer(opts: Partial<Options> = {}) {
  const app = createApp({ dataDir: ':memory:', setupCode: 'test-code', ...opts })
  const server = createServer(app.handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    app,
    stop: async () => {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      app.close()
    },
  }
}
