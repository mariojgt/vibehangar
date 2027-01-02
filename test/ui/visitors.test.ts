import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { createVault } from '../../shared/auth.ts'
import type { App } from '../../shared/model.ts'
import { open, startUi } from './browser.ts'

test('connect Google with its key file and Clarity with a token, and see who visits each app', async () => {
  const ui = await startUi()
  try {
    const s = await ui.server()
    const { vault } = await createVault(s.url, 'test-code', 'a long enough password')
    const tags = [{ provider: 'google-analytics', id: 'G-1A2B3C4D5E', from: 'index.html' }]
    await vault.create({ kind: 'app', name: 'Tide', slug: 'tide', status: 'live', needs: { at: 1, tools: [], local: [], keys: [], optional: [], commands: [], files: [], phones: {}, tags } } as App)
    const fox = await vault.create({ kind: 'app', name: 'Fox', slug: 'fox', status: 'live' } as App)
    await vault.create({ kind: 'environment', appId: fox, name: 'production', type: 'production', url: 'https://fox.example' })
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
    const file = (text: string) => ({ name: 'my-project-1234.json', mimeType: 'application/json', buffer: Buffer.from(text) })
    const good = JSON.stringify({ type: 'service_account', client_email: 'looker@my-project.iam.gserviceaccount.com', private_key: privateKey, private_key_id: 'k' })

    const p = await ui.page()
    const ours: string[] = []
    p.on('request', (r) => r.url().startsWith(s.url) && ours.push(`${r.url()} ${r.postData() ?? ''}`))
    // Stands in for Google and Microsoft. What the page may not ask is stopped by its own rules before it gets here.
    await p.route(/googleapis\.com|clarity\.ms/, (route) => {
      const r = route.request()
      const url = r.url()
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const value = (...x: string[]) => x.map((v) => ({ value: v }))
      const json = url.endsWith('/token') ? { access_token: 'pass' }
        : url.includes('accountSummaries') ? { accountSummaries: [{ propertySummaries: [{ property: 'properties/1', displayName: 'Tide site' }] }] }
          : url.includes('dataStreams') ? { dataStreams: [{ webStreamData: { measurementId: 'G-1A2B3C4D5E' } }] }
            : url.includes('batchRunReports') ? { reports: [{}, { rows: [{ dimensionValues: value('now'), metricValues: value('1234', '2000', '5000') }, { dimensionValues: value('before'), metricValues: value('1000', '1', '1') }] }] }
              : url.includes('clarity.ms') ? [{ metricName: 'Traffic', information: [{ totalSessionCount: '86', Url: 'https://fox.example/' }] }, { metricName: 'ScriptErrorCount', information: [{ sessionsWithMetricPercentage: 14 }] }] : {}
      return route.fulfill({ headers, json })
    })
    await p.goto(s.url)
    await p.getByLabel('Master password').fill('a long enough password')
    await p.keyboard.press('Enter')
    await p.getByText('1 app of yours has a script that counts visitors: Tide.').waitFor()

    await open(p, '/apps/tide/visitors')
    await p.getByRole('button', { name: 'Connect Google', exact: true }).click()
    const form = p.getByRole('dialog')
    const send = form.getByRole('button', { name: 'Check and connect' })
    assert.equal(await send.isDisabled(), true)
    await form.getByLabel('Key file').setInputFiles(file('{"web":{}}'))
    await form.getByText('my-project-1234.json is not the key file of a service account.').waitFor()
    await form.getByLabel('Key file').setInputFiles(file(good))
    await form.getByText('looker@my-project.iam.gserviceaccount.com').waitFor()
    await send.click()
    await form.waitFor({ state: 'detached' })
    const people = p.getByRole('region', { name: 'People in 28 days' })
    await people.getByText('1,234').waitFor()
    await people.getByText('23% more than before').waitFor()
    const chart = people.getByRole('slider', { name: 'People on each day' })
    await chart.press('Home')
    assert.match((await chart.getAttribute('aria-valuetext'))!, /: 0 people$/)

    await open(p, '/accounts')
    await p.getByRole('button', { name: /^Microsoft Clarity/ }).click()
    await form.getByLabel('Token', { exact: true }).fill('a-made-up-token-for-clarity')
    await send.click()
    await form.waitFor({ state: 'detached' })
    await open(p, '/')
    const card = p.locator('section').filter({ has: p.getByRole('heading', { name: 'Visitors', exact: true }) })
    await card.getByRole('link', { name: /Tide.*1,234 people in 28 days/ }).waitFor()
    await card.getByRole('link', { name: /Fox.*86 visits in 3 days.*14% with a script error/ }).waitFor()
    await p.getByText('Fox: a script failed in 14% of the visits').waitFor()
    await p.getByText('See what is really going on').waitFor() // These two say nothing about releases.
    await open(p, '/apps/fox/releases')
    await p.getByText('See what is really going on').waitFor()

    const sent = ours.join('\n')
    for (const x of ['PRIVATE KEY', privateKey.slice(60, 100), 'looker@', 'a-made-up-token', 'G-1A2B3C4D5E', 'fox.example']) assert.ok(!sent.includes(x), `our server never sees ${x.slice(0, 12)}`)
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})
