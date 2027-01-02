import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { after, before, describe, test } from 'node:test'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

const PAGES = ['/', '/apps', '/scan', '/keys', '/needs', '/apps/tidewatch', '/apps/margin-notes', '/apps/tidewatch/map', '/apps/tidewatch/needs', '/apps/panela/needs', '/apps/margin-notes/needs', '/apps/tidewatch/releases', '/apps/tidewatch/activity', '/apps/tidewatch/visitors', '/apps/panela/visitors', '/apps/tidewatch/setup', '/apps/tidewatch/variables', '/apps/tidewatch/services', '/apps/tidewatch/domains', '/apps/panela/files', '/apps/tidewatch/tasks', '/map', '/services', '/tools', '/domains', '/costs', '/releases', '/security', '/accounts', '/connect', '/activity', '/settings', '/help']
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
      const check = async (page: string, at = p) => {
        const r = await at.evaluate(async () => {
          const main = document.querySelector('main')!
          // Until the next frame a colour that changes is still the old one, on a background that may be the new one.
          do await new Promise(requestAnimationFrame)
          while (document.getAnimations().some((a) => a.playState === 'running'))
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
      for (const [page, button, title] of [
        ['/apps/tidewatch/map', 'Edit', 'Edit app'], ['/apps/tidewatch/needs', 'Add 3 missing keys', 'Missing keys of Tidewatch'], ['/apps/tidewatch/variables', 'Paste', /./],
        ['/services', 'Add service', 'Add service'], ['/domains', 'Add domain', 'Add domain'], ['/settings', 'Show the steps', /^Move to/],
      ] as const) {
        await open(p, page)
        await p.locator('main').getByRole('button', { name: button, exact: true }).first().click()
        const dialog = p.getByRole('dialog', { name: title })
        await dialog.waitFor()
        // Every field is in sight when Tab goes to it, or at least the line to write on. The last ones used to be under the bar with the buttons.
        for (let i = 0; i < 40; i++) {
          await p.keyboard.press('Tab')
          const under = await p.evaluate(() => {
            const e = document.activeElement as HTMLElement
            const r = e.getBoundingClientRect()
            const top = e.closest('dialog') && document.elementFromPoint(r.x + r.width / 2, Math.min(r.bottom - 4, r.top + 30))
            return top && top.closest('.sticky') && !e.closest('.sticky') ? e.getAttribute('aria-label') ?? e.closest('label')?.textContent ?? e.tagName : ''
          })
          if (under) found.push(`${page}, ${button}: ${under} is under the buttons`)
        }
        await p.locator('.dialog-body').evaluate((e) => e.scrollTo(0, e.scrollHeight))
        await check(`${page}, ${button}`)
        await p.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
      }
      await open(p, '/apps')
      await p.getByRole('group', { name: 'Show as' }).getByRole('button', { name: 'List' }).click()
      await check('/apps as a list')
      await open(p, '/')
      await p.getByRole('button', { name: 'Customize' }).click()
      await check('arranging the dashboard')
      await p.getByRole('button', { name: 'Change Money' }).click()
      await check('the menu of a widget')
      await p.keyboard.press('Escape')
      await p.getByRole('button', { name: 'Move Money' }).focus()
      await p.keyboard.press('Enter')
      await p.keyboard.press('ArrowRight')
      await check('a widget that is picked up')
      await p.keyboard.press('Escape')
      await p.getByRole('button', { name: 'Ready-made' }).click()
      await check('the ready-made dashboards')
      for (const topic of ['Spending', 'Income', 'Projects', 'Releases', 'Security', 'Days and notes']) {
        await p.getByRole('dialog').getByRole('button', { name: topic, exact: true }).click()
        await check(`the gallery, ${topic}`)
      }
      await p.keyboard.press('Escape')
      await p.keyboard.press('ControlOrMeta+k')
      await check('search before typing')
      await p.getByLabel(/^Find a key/).fill('cloud')
      await check('search')
      // The first minutes: nothing in the vault, and then one app that has only a name.
      const s = await ui.server()
      const { vault } = await createVault(s.url, 'test-code', PASSWORD, TERMS_VERSION)
      const q = await ui.page(options)
      for (const step of ['empty', 'one app']) {
        if (step === 'one app') await vault.create({ kind: 'app', name: 'First app', slug: 'first-app', status: 'idea' })
        await q.goto(s.url)
        await q.getByLabel('Master password').fill(PASSWORD)
        await q.keyboard.press('Enter')
        await q.getByRole('heading', { name: step === 'empty' ? 'Welcome' : 'Dashboard', exact: true }).waitFor()
        await q.evaluate(axe)
        for (const page of ['/', '/apps', '/keys', '/needs', '/map', '/services', '/domains', '/costs', '/tools', ...(step === 'empty' ? [] : ['/apps/first-app'])]) {
          await open(q, page)
          await check(`${step}: ${page}`, q)
        }
        await q.goto('about:blank')
      }
      assert.deepEqual(found, [])
      assert.deepEqual(ui.problems, [])
    })

  test('a phone neither zooms in on a field nor corrects what is typed there, and no browser sends it away', async () => {
    const p = await ui.page({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
    const found = new Set<string>()
    const check = async (where: string) => {
      for (const x of await p.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('input:not([type=checkbox], [type=radio], [type=file], .sr-only), textarea, select')].flatMap((e) => {
        const name = e.getAttribute('aria-label') ?? e.closest('label')?.textContent ?? e.placeholder
        const literal = e.matches('select, [type=date], [type=number]') || (!e.spellcheck && (e.matches('textarea:not(.font-mono)') || (e.getAttribute('autocorrect') === 'off' && e.getAttribute('autocapitalize') === 'none')))
        return [...(parseFloat(getComputedStyle(e).fontSize) < 16 ? [`${name}: small text`] : []), ...(literal ? [] : [`${name}: may be corrected`])]
      }))) found.add(`${where}, ${x}`)
    }
    await p.goto(url)
    await p.getByLabel('Master password').waitFor()
    await check('unlock')
    await unlock(p, url)
    for (const page of ['/apps', '/keys', '/needs', '/tools', '/accounts', '/connect', '/settings', '/apps/tidewatch/tasks']) {
      await open(p, page)
      await check(page)
    }
    for (const [page, button] of [['/apps/tidewatch/map', 'Edit'], ['/apps/tidewatch/needs', 'Add 3 missing keys'], ['/apps/tidewatch/variables', 'Paste'], ['/apps/tidewatch/variables', 'Add variable'], ['/services', 'Add service'], ['/domains', 'Add domain']] as const) {
      await open(p, page)
      await p.locator('main').getByRole('button', { name: button, exact: true }).first().click()
      await p.getByRole('dialog').waitFor()
      await check(`${page}, ${button}`)
      await p.keyboard.press('Escape')
      await p.getByRole('dialog').first().waitFor({ state: 'detached' })
    }
    assert.deepEqual([...found], [])
  })

  // Takes away what iOS 16.4 does not have. The newest functions are in the browser of whoever builds this, but not in everybody's.
  test('every page works in the browser of an older phone', async () => {
    const p = await ui.page({ viewport: { width: 390, height: 800 }, hasTouch: true })
    await p.addInitScript(() => {
      const newer: [object, string[]][] = [
        [URL, ['parse', 'canParse']], [Promise, ['withResolvers', 'try']], [Object, ['groupBy']], [Map, ['groupBy']], [RegExp, ['escape']], [AbortSignal, ['any']], [ArrayBuffer.prototype, ['transfer', 'transferToFixedLength']],
        [Set.prototype, ['union', 'intersection', 'difference', 'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom']], [Uint8Array, ['fromBase64', 'fromHex']], [Uint8Array.prototype, ['toBase64', 'toHex', 'setFromBase64', 'setFromHex']],
        [Object.getPrototypeOf(Object.getPrototypeOf([].values())), ['map', 'filter', 'take', 'drop', 'flatMap', 'reduce', 'toArray', 'forEach', 'some', 'every', 'find']],
        [HTMLElement.prototype, ['showPopover', 'hidePopover', 'togglePopover', 'popover']], [Element.prototype, ['checkVisibility', 'setHTMLUnsafe', 'moveBefore']], [HTMLDialogElement.prototype, ['requestClose', 'closedBy']], [Document.prototype, ['startViewTransition']],
        [DataTransferItem.prototype, ['getAsFileSystemHandle']], [window, ['requestIdleCallback', 'cancelIdleCallback', 'scheduler', 'trustedTypes', 'Iterator', 'showOpenFilePicker', 'showDirectoryPicker', 'showSaveFilePicker', 'navigation']],
      ]
      for (const [on, names] of newer) for (const n of names) delete (on as Record<string, unknown>)[n]
      const { matches } = Element.prototype
      Element.prototype.matches = function (this: Element, selector: string) {
        if (/:popover-open|:open\b/.test(selector)) throw new SyntaxError(`'${selector}' is not a valid selector`)
        return matches.call(this, selector)
      } as typeof matches
    })
    await unlock(p, url)
    assert.equal(await p.evaluate(() => 'parse' in URL || 'showPopover' in document.body || 'map' in [].values()), false)
    for (const page of PAGES) {
      await open(p, page)
      await p.locator('main h1').first().waitFor()
    }
    // A message at the bottom of the page.
    await open(p, '/keys')
    await p.getByRole('button', { name: /^Copy login of/ }).first().click()
    await p.getByText('Login copied').waitFor()
    await p.keyboard.press('ControlOrMeta+k')
    await p.getByRole('dialog').getByLabel(/^Find a key/).fill('cloud')
    await p.getByRole('dialog').getByText('Cloudflare').first().waitFor()
    assert.deepEqual(ui.problems, [])
  })
})
