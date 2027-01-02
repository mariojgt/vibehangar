import { join } from 'node:path'
import { chromium, type BrowserContextOptions, type Page } from 'playwright-core'
import { addDemoData, PASSWORD } from '../../scripts/demo-data.ts'
import { addDemoLive } from '../../scripts/demo-live.ts'
import { addDemoHistory } from '../../scripts/demo-history.ts'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { startServer } from '../helpers.ts'

const dist = join(import.meta.dirname, '../../dist')

/** The built web app in the Chrome that is installed on this machine. Run `npm run build` first. */
export async function startUi() {
  const servers: Awaited<ReturnType<typeof startServer>>[] = []
  const browser = await chromium.launch({ channel: 'chrome' })
  const problems: string[] = []
  return {
    problems,
    server: async () => {
      const s = await startServer({ webDir: join(dist, 'web'), cliFile: join(dist, 'cli.mjs') })
      servers.push(s)
      return s
    },
    page: async (options: BrowserContextOptions = {}): Promise<Page> => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...options })
      const p = await ctx.newPage()
      p.setDefaultTimeout(10000)
      p.on('pageerror', (e) => problems.push(e.message))
      // A refused password is a 401, which Chrome logs. Anything else in the console is a fault.
      p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.text().includes('401') && problems.push(m.text()))
      return p
    },
    stop: async () => {
      await browser.close()
      await Promise.all(servers.map((s) => s.stop()))
    },
  }
}
export type Ui = Awaited<ReturnType<typeof startUi>>

/** A server filled with the demo apps. */
export async function demo(ui: Ui) {
  const s = await ui.server()
  const { vault } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
  await addDemoData(vault)
  await addDemoLive(vault)
  await addDemoHistory(s.db, vault)
  return { url: s.url, vault, db: s.db }
}

export async function unlock(p: Page, url: string, password = PASSWORD): Promise<void> {
  await p.goto(url)
  await p.getByLabel('Master password').fill(password)
  await p.keyboard.press('Enter')
  await p.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor()
}

export const open = async (p: Page, path: string): Promise<void> => {
  await p.evaluate((h) => void (location.hash = h), path)
  await p.waitForTimeout(250)
}
