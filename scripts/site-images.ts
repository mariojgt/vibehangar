/** Draws the pictures of the public site: the ones for shared links, and those of the app with its demo data. Run `npm run build` and then `node scripts/site-images.ts`. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demo, open, startUi, unlock } from '../test/ui/browser.ts'

const root = join(import.meta.dirname, '..')
const font = readFileSync(join(root, 'node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2')).toString('base64')
const logo = readFileSync(join(root, 'site/site/logo.svg')).toString('base64')
const arch = '<path d="M0 540H1200V630H0Z" fill="#23272b"/><path d="M700 540V344A210 210 0 0 1 1120 344V540M784 540V344A126 126 0 0 1 1036 344V540" fill="none" stroke="#f1f2ee" stroke-width="50"/><path d="M845 540V344A65 65 0 0 1 975 344V540Z" fill="#ffc61a"/><path d="M910 540V552A34 34 0 0 1 876 586H0" fill="none" stroke="#ffc61a" stroke-width="10"/>'
const cards: [file: string, title: string, text: string][] = [
  ['home.png', "Every app you've built, parked in one place.", 'Keys, domains and costs, encrypted.'],
  ['how-it-works.png', 'How Vibehangar works', 'Locked on your computer, ready for your AI.'],
]
mkdirSync(join(root, 'site/og'), { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
for (const [file, title, text] of cards) {
  const p = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await p.setContent(`<style>@font-face{font-family:A;src:url(data:font/woff2;base64,${font});font-weight:100 900;font-stretch:62% 125%}*{margin:0}body{position:relative;width:1200px;height:630px;overflow:hidden;background:#16181b;color:#f1f2ee;font-family:A}svg,img,div{position:absolute}svg{inset:0}img{left:64px;top:56px;width:330px}div{left:64px;bottom:126px;width:600px}h1{font-size:68px;font-weight:800;font-stretch:125%;letter-spacing:-.035em;line-height:.98;text-wrap:balance}p{margin-top:22px;font-size:29px;font-weight:550;color:#c9cdcb}</style><svg viewBox="0 0 1200 630">${arch}</svg><img src="data:image/svg+xml;base64,${logo}"><div><h1>${title}</h1><p>${text}</p></div>`)
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({ path: join(root, 'site/og', file) })
}
await browser.close()

const ui = await startUi()
try {
  const { url } = await demo(ui)
  const p = await ui.page({ colorScheme: 'dark' })
  await unlock(p, url)
  const cdp = await p.context().newCDPSession(p)
  for (const [name, height] of [['dashboard', 1000], ['keys', 900], ['needs', 900], ['connect', 900], ['tools', 900]] as const) {
    await p.setViewportSize({ width: 1440, height })
    await open(p, `/${name === 'dashboard' ? '' : name}`)
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(400)
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'webp', quality: 82 })
    writeFileSync(join(root, `site/site/${name}.webp`), Buffer.from(data, 'base64'))
  }
} finally {
  await ui.stop()
}
