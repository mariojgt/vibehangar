import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { startShared } from '../helpers.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
before(async () => void (ui = await startUi()))
after(() => ui.stop())
const PHONE = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }

test('the page can be put on the home screen, and opens the same vault from there', async () => {
  const shared = await startShared()
  try {
    const p = await ui.page(PHONE)
    const cdp = await p.context().newCDPSession(p)
    for (const at of ['/v/ana/', '/v/bo/']) {
      await p.goto(shared.url + at)
      const { url, data, errors } = await cdp.send('Page.getAppManifest')
      assert.deepEqual(errors, [])
      const m = JSON.parse(data!) as { start_url: string; icons: { src: string; sizes: string }[] }
      assert.equal(new URL(m.start_url, url).pathname, at)
      for (const icon of m.icons) {
        const r = await p.request.get(new URL(icon.src, url).href)
        // The size is written at the start of every PNG.
        const b = await r.body()
        assert.equal(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, icon.sizes)
      }
    }
    await p.close()
  } finally {
    await shared.stop()
    // Nobody made these two vaults, and the page says so.
    ui.problems.length = 0
  }
})

test('on a small phone the open tab is in view', async () => {
  const { url } = await demo(ui)
  const p = await ui.page(PHONE)
  await unlock(p, url)
  for (const tab of ['Tasks', 'Variables', 'Map']) {
    await open(p, `/apps/tidewatch/${tab.toLowerCase()}`)
    const box = (await p.getByRole('navigation', { name: 'App sections' }).getByRole('link', { name: tab }).boundingBox())!
    assert.ok(box.x >= 0 && box.x + box.width <= 360, `${tab} ${JSON.stringify(box)}`)
  }
  assert.deepEqual(ui.problems, [])
})
