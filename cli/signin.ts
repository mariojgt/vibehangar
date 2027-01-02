import { ApiError } from '../shared/api.ts'
import { shortName, type AiClient } from '../shared/clients.ts'
import type { Vault } from '../shared/vault.ts'
import { connect, fromVariable, NotConnected, saveConfig } from './config.ts'
import { askBrowser, type Asked, Cancelled, hasBrowser } from './login.ts'

/**
 * For AI tools: when this computer is not connected, or its access ended, the browser opens and the owner agrees there, so
 * nobody has to find a terminal. The first call says so at once, with the code to compare. The next ones wait for the owner.
 */
export function signingIn(wait = 40000): (by?: AiClient) => Promise<Vault> {
  let open: { asked: Asked; ended: Promise<unknown> } | undefined
  let no = false

  const start = (by?: AiClient) =>
    new Promise<Asked>((done, fail) => {
      const name = by ? shortName(by) : 'your AI tool'
      const ended = askBrowser(undefined, {
        by: by?.id,
        asked: (asked) => {
          open = { asked, ended }
          done(asked)
        },
        done: (login) => (saveConfig(login), `Go back to ${name} and go on there. You can close this tab.`),
      }).catch((e: unknown) => {
        // Asking again and again would only teach people to agree.
        no ||= e instanceof Cancelled
        fail(e)
      }).finally(() => (open = undefined))
    })

  return async (by) => {
    try {
      // Also after a change by another program, such as login in a terminal.
      return await connect()
    } catch (e) {
      const ended = e instanceof ApiError && e.status === 401
      if (!ended && !(e instanceof NotConnected)) throw e
      if (fromVariable() || !hasBrowser()) throw e
      if (no) throw new Error('The owner chose Cancel in the browser, so you have no access to Vibehangar. Go on without it. If they change their mind, they can restart this tool.')
      if (!open) {
        const a = await start(by)
        throw new Error(
          `${ended ? 'The access of this computer to Vibehangar has ended.' : 'This computer is not connected to Vibehangar yet.'} A page on ${a.site} just opened in the browser of the owner, to ask them. ` +
          `Tell them now: sign in there, check that the page shows the code ${a.code}, and choose Connect. If no page opened, they can open ${a.link} themselves, which works once. Do not open it for them. ` +
          'Then call this again. It waits until they are done.',
        )
      }
      const { asked, ended: end } = open
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = await Promise.race([end.then(() => false), new Promise<boolean>((done) => (timer = setTimeout(done, wait, true)))])
      clearTimeout(timer)
      if (late) throw new Error(`The owner has not agreed yet. The page in their browser shows the code ${asked.code}. Call this again when they say that they are done.`)
      return connect()
    }
  }
}
