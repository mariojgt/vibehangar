import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { startUi } from '../../../test/ui/browser.ts'
import { startCloud } from '../server.ts'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
/** Scrolls until the middle of a step's text is where somebody reads it, and says what the scene shows then. */
const read = async (p: Page, i: number) => {
  await p.evaluate((i) => {
    const r = document.querySelectorAll('.beat')[i]!.getBoundingClientRect()
    scrollTo({ top: scrollY + r.top + r.height / 2 - innerHeight * (innerWidth < 800 ? 0.72 : 0.5), behavior: 'instant' })
  }, i)
  await p.waitForFunction((i) => document.querySelector<HTMLElement>('.stage')!.dataset.step === String(i), i)
}
const shown = (p: Page) => p.evaluate(() => [...document.querySelectorAll('.chip b')].map((x) => x.textContent))

test('the scene on "How it works" follows the steps, both ways, and the keys are locked before they reach the server', async () => {
  const [ui, c] = await Promise.all([startUi(), startCloud()])
  try {
    for (const viewport of [{ width: 1360, height: 820 }, { width: 860, height: 1100 }, { width: 360, height: 640 }]) {
      const p = await ui.page({ viewport })
      await p.goto(`${c.url}/how-it-works`)
      await p.evaluate(axe)
      const plain = await shown(p)
      assert.ok(plain.includes('STRIPE_SECRET_KEY'))
      for (let i = 0; i < 7; i++) {
        await read(p, i)
        if (i === 3) {
          await p.waitForFunction(() => document.querySelector('.chip b')!.textContent!.startsWith('q9Xk'))
          const top = (s: string) => p.locator(s).evaluate((el) => el.getBoundingClientRect().top)
          assert.ok((await top('.bolt')) > (await top('.hangar')) + 20, `${viewport.width}: the lock hangs inside the hangar`)
        }
        const now = await shown(p)
        assert.equal(now.filter((x) => plain.includes(x)).length, i < 3 ? 6 : 0, `step ${i + 1}`)
        // The text that belongs to the scene can be read, and is not under it on a phone.
        const { scene, title } = await p.evaluate((i) => ({ scene: document.querySelector('.stage')!.getBoundingClientRect().toJSON() as DOMRect, title: document.querySelectorAll('.beat h3')[i]!.getBoundingClientRect().toJSON() as DOMRect }), i)
        assert.ok(title.top >= (viewport.width < 800 ? scene.bottom : 0) && title.bottom <= viewport.height, `${viewport.width}: the title of step ${i + 1} can be seen`)
        assert.ok(scene.top >= 0 && scene.bottom <= viewport.height, `${viewport.width}: the scene of step ${i + 1} can be seen`)
      }
      await read(p, 2)
      await p.waitForFunction(() => document.querySelector('.chip b')!.textContent === 'STRIPE_SECRET_KEY')
      assert.deepEqual(await shown(p), plain)
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
      const { violations } = await p.evaluate(() => (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; nodes: { failureSummary: string }[] }[] }> } }).axe.run())
      assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes[0]!.failureSummary}`), [])
      await p.context().close()
    }
    // Without scripts nothing moves, and the picture shows the apps in order.
    const q = await ui.page({ javaScriptEnabled: false })
    await q.goto(`${c.url}/how-it-works`)
    assert.equal(await q.locator('.stage').getAttribute('data-step'), '2')
    assert.equal(await q.locator('.beat h3').count(), 7)
    assert.ok((await q.locator('.beat').first().boundingBox())!.height < 500, 'and there are no gaps between the steps')
    assert.deepEqual(ui.problems, [])
  } finally {
    await Promise.all([ui.stop(), c.stop()])
  }
})
