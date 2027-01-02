import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { test } from 'node:test'
import { rootCertificates } from 'node:tls'
import { createVault } from '../shared/auth.ts'
import { calendarFile, sayDate } from '../shared/calendar.ts'
import { newId, utf8 } from '../shared/crypto.ts'
import { endOfFile, endOfValue } from '../shared/ends.ts'
import { saveChanges } from '../shared/forms.ts'
import type { App, Environment, Rec, Secret } from '../shared/model.ts'
import { setVariables } from '../shared/ops.ts'
import { replaceValue } from '../shared/replace.ts'
import { datesBetween, dayOf, endings, findIssues } from '../shared/report.ts'
import { startServer } from './helpers.ts'

const DAY = 86400000
/** Made for this test, and signed by nobody. */
const CERT = '-----BEGIN CERTIFICATE-----\nMIIBVjCB/qADAgECAhRGLDSANJnsqYdH8Y001IiO1ZtnxTAKBggqhkjOPQQDAjAS\nMRAwDgYDVQQDDAdtYWRlIHVwMB4XDTI2MDEwMTAwMDAwMFoXDTMxMDIwMzA0MDUw\nNlowEjEQMA4GA1UEAwwHbWFkZSB1cDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IA\nBM3RoDs9K/dd/qJ3K6IAkP8d3E7rj9KUC/+co/i2xEhm8etBTzBs3ahZANgs0tkm\nPdvNuxpWWpN7R4A3b6KmEMmjMjAwMB0GA1UdDgQWBBQWxWZSvyDuGByq/29hW0u2\nh5afrjAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0cAMEQCIGwNhDxJM+hN\nZHc+ozNuE1BGY+MT081TH0NXRA10i8SIAiA2tvAccrfwyhCAF16XsFIhAB/I4gUT\nzwoRzRMtr5ikAw==\n-----END CERTIFICATE-----\n'
const token = (claims: object) => [{ alg: 'none' }, claims].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.') + '.c2ln'
const inDays = (n: number) => Math.floor((Date.now() + n * DAY) / 1000)

/** The last day on which something works that ends at this moment, on a clock of this computer. */
const lastDay = (t: number | string) => dayOf(new Date(t).getTime() - 1)

test('certificates, signed tokens and Apple profiles say when they end', () => {
  const cert = lastDay('2031-02-03T04:05:06Z')
  assert.equal(endOfValue(CERT), cert)
  assert.equal(endOfValue(CERT.replaceAll('\n', '\\n')), cert, 'on one line, as in many .env files')
  for (const pem of rootCertificates) {
    const x = new X509Certificate(pem)
    const day = lastDay(x.validTo)
    assert.deepEqual([endOfValue(pem), endOfFile(x.raw), endOfValue(x.raw.toString('base64'))], [day, day, day], x.subject)
  }
  for (const [end, day] of [['2030-05-06T12:00:00', '2030-05-06'], ['2030-05-06T00:00:00', '2030-05-05'], ['2030-05-06T00:00:01', '2030-05-06'], ['2030-05-06T23:59:59', '2030-05-06']]) assert.equal(endOfValue(token({ exp: Date.parse(end!) / 1000 })), day, `a token that ends at ${end}, local time`)
  const profile = `\u0000\u0082binary<plist><key>CreationDate</key>\n<date>2026-01-01T00:00:00Z</date><key>ExpirationDate</key>\n\t<date>2027-01-01T10:20:30Z</date></plist>`
  assert.equal(endOfFile(Buffer.from(profile, 'latin1')), lastDay('2027-01-01T10:20:30Z'))
})

test('what says nothing about an end gives no date, and nothing odd breaks it', () => {
  for (const x of ['', 'plain', 'a'.repeat(50), token({}), token({ exp: 'soon' }), token({ exp: 1e300 }), `eyJhbGciOiJub25lIn0.eyJ${'a'.repeat(40)}.x`, `MII${'A'.repeat(200)}`, '-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----']) assert.equal(endOfValue(x), undefined, x.slice(0, 40))
  const raw = new X509Certificate(CERT).raw
  for (let i = 0; i < raw.length; i++) {
    endOfFile(raw.subarray(0, i))
    for (const v of [0, 0x80, 0x84, 0xff]) endOfFile(Uint8Array.from(raw, (x, n) => (n === i ? v : x)))
  }
  const t = performance.now()
  for (const x of [`-----BEGIN CERTIFICATE-----${'A '.repeat(90000)}`, `eyJ${'a'.repeat(190000)}`, `MII${'a='.repeat(90000)}`, '-----BEGIN CERTIFICATE-----'.repeat(7000)]) endOfValue(x)
  assert.ok(performance.now() - t < 8000)
})

test('the date is saved with the key, goes with the value, and is warned about in time', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const shop = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [{ url: 'https://github.com/a/b' }] } as App)
    const env = async (name: string) => vault.get<Environment>(await vault.create({ kind: 'environment', appId: shop, name, type: name as 'local' })) as Rec<Environment>
    const [local, prod] = [await env('local'), await env('production')]
    const key = (e: Rec<Environment>, name: string) => vault.data.secrets.find((x) => x.environmentId === e.id && x.key === name)!
    const soon = token({ exp: inDays(5) })
    await setVariables(vault, local, [{ key: 'API_TOKEN', value: soon }, { key: 'PLAIN', value: 'abc' }], { newId })
    await setVariables(vault, prod, [{ key: 'API_TOKEN', value: soon }, { key: 'PLAIN', value: 'abc' }], { newId })
    const day = dayOf(Date.now() + 5 * DAY)
    assert.deepEqual([key(prod, 'API_TOKEN').expiresOn, key(prod, 'PLAIN').expiresOn], [day, undefined])
    assert.deepEqual(endings(vault.data).map((x) => [x.name, x.date, x.envs.length]), [['API_TOKEN', day, 2]], 'one thing to do, not two')
    const issue = () => findIssues(vault.data).find((i) => i.title.startsWith('API_TOKEN'))
    assert.deepEqual([issue()!.level, issue()!.title], ['critical', 'API_TOKEN of Shop stops working in 5 days'])

    const [event] = datesBetween(vault.data, dayOf(Date.now()), dayOf(Date.now() + 30 * DAY)).filter((e) => e.type === 'key')
    assert.equal(sayDate(event!), 'API_TOKEN of Shop stops working')
    assert.match(calendarFile([event!]), /SUMMARY:API_TOKEN of Shop stops working\r\n/)

    // A typed date stays while the value does, and does not outlive it.
    const plain = key(prod, 'PLAIN')
    await saveChanges(vault, plain.id, plain, { ...plain, expiresOn: '2030-01-01' })
    await setVariables(vault, prod, [{ key: 'PLAIN', value: 'abc', note: 'A note' }], { newId })
    assert.equal(key(prod, 'PLAIN').expiresOn, '2030-01-01')
    await setVariables(vault, prod, [{ key: 'PLAIN', value: 'other' }], { newId })
    assert.equal(key(prod, 'PLAIN').expiresOn, undefined)
    const now = key(prod, 'PLAIN')
    await saveChanges(vault, now.id, now, { ...now, expiresOn: '2031-01-01' }, { value: { after: 'third' } })
    assert.equal(key(prod, 'PLAIN').expiresOn, '2031-01-01')

    await replaceValue(vault, [key(local, 'API_TOKEN'), key(prod, 'API_TOKEN')], 'a-new-key-without-a-date', '2032-02-02')
    assert.equal(key(local, 'API_TOKEN').expiresOn, '2032-02-02')
    assert.equal(issue(), undefined)

    // Saved by an earlier version, which did not look. The next scan does.
    const { id, rev: _r, updatedAt: _u, hasSecret: _h, ...put } = key(local, 'PLAIN')
    await vault.commit([{ id, put, secret: soon }])
    await vault.patch<Secret>(id, { expiresOn: undefined })
    assert.deepEqual((await setVariables(vault, local, [{ key: 'PLAIN', value: soon }], { newId })).unchanged, ['PLAIN'])
    assert.equal(key(local, 'PLAIN').expiresOn, day)

    const file = await vault.uploadFile({ appId: shop, name: 'push.pem' }, utf8(CERT))
    assert.equal(vault.data.files.find((f) => f.id === file)!.expiresOn, lastDay('2031-02-03T04:05:06Z'))
    await vault.uploadFile({ appId: shop, name: 'dist.p12', expiresOn: dayOf(Date.now() - DAY) }, utf8('locked'))
    assert.deepEqual(findIssues(vault.data).filter((i) => i.title.startsWith('dist.p12')).map((i) => [i.level, i.title]), [['critical', 'dist.p12 of Shop no longer works']])
    await vault.patch<App>(shop, { status: 'archived' })
    assert.equal(endings(vault.data).length, 0)
  } finally {
    await s.stop()
  }
})
