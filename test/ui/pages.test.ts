import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { after, before, describe, test } from 'node:test'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

const PAGES = ['/', '/apps', '/scan', '/keys', '/needs', '/apps/tidewatch/map', '/apps/tidewatch/needs', '/apps/panela/needs', '/apps/margin-notes/needs', '/apps/tidewatch/releases', '/apps/tidewatch/setup', '/apps/tidewatch/variables', '/apps/tidewatch/services', '/apps/tidewatch/domains', '/apps/panela/files', '/apps/tidewatch/tasks', '/map', '/services', '/tools', '/domains', '/costs', '/releases', '/security', '/accounts', '/connect', '/activity', '/settings', '/help']
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

let ui: Ui
let url: string
before(async () => {
  ui = await startUi()
  url = (await demo(ui)).url
})
after(() => ui.stop())

// Each in a window of its own, so they can run next to each other.
describe('every page', { concurrency: 3 }, () => {
  for (const [name, options] of Object.entries({
    light: { colorScheme: 'light' },
    dark: { colorScheme: 'dark' },
    phone: { colorScheme: 'light', viewport: { width: 320, height: 700 }, hasTouch: true },
  } as const))
    test(`every page fits and is accessible: ${name}`, async () => {
      const p = await ui.page(options)
      const found: string[] = []
      const check = async (page: string) => {
        const r = await p.evaluate(async () => {
          const main = document.querySelector('main')!
          const { violations } = await (window as unknown as { axe: { run: (o: object) => Promise<{ violations: { id: string; nodes: { target: string[]; failureSummary: string }[] }[] }> } }).axe.run({
            runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
          })
          return {
            wide: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth),
            issues: violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.failureSummary.split('\n')[1]?.trim()}`).join(' | ')}`),
          }
        })
        if (r.wide > 0) found.push(`${page} is ${r.wide}px too wide`)
        found.push(...r.issues.map((i) => `${page} ${i}`))
      }
      await p.goto(url)
      await p.getByLabel('Master password').waitFor()
      await p.evaluate(axe)
      await check('unlock')
      await unlock(p, url)
      await p.evaluate(axe)
      for (const page of PAGES) {
        await open(p, page)
        await check(page)
      }
      for (const name of [/^Cloudflare/, /^DigitalOcean/]) {
        await open(p, '/services')
        await p.getByRole('link', { name }).first().click()
        await p.getByRole('heading', { name: 'Account', exact: true }).waitFor()
        await check(`service ${name}`)
      }
      await p.keyboard.press('ControlOrMeta+k')
      await p.getByLabel(/^Find a key/).fill('cloud')
      await check('search')
      assert.deepEqual(found, [])
      assert.deepEqual(ui.problems, [])
    })
})
