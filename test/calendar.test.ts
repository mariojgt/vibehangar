import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createToken, createVault } from '../shared/auth.ts'
import { calendarFile, datesAhead, nextDates } from '../shared/calendar.ts'
import { mend } from '../shared/mend.ts'
import type { Data, Domain } from '../shared/model.ts'
import { cli, startServer } from './helpers.ts'

const now = new Date(2027, 0, 2, 12).getTime()
const service = (name: string, interval: string, renewsOn: string) => ({ id: name, kind: 'service', name, provider: 'custom', category: 'other', appIds: [], renewsOn, cost: { amount: 120, currency: 'USD', interval } })
const data = {
  apps: [], environments: [], secrets: [], files: [], connections: [], live: [], computers: [], settings: { currency: 'USD', rates: {} },
  services: [service('Figma', 'year', '2026-03-05'), service('Vercel', 'month', '2026-12-20'), service('Course', 'once', '2027-02-01')],
  domains: [
    { id: 'd1', kind: 'domain', name: 'shop.dev', appIds: [], expiresOn: '2027-01-30', autoRenew: false }, { id: 'd2', kind: 'domain', name: 'kept.dev', appIds: [], expiresOn: '2027-06-01', autoRenew: true },
    { id: 'd3', kind: 'domain', name: 'soon.dev', appIds: [], expiresOn: '2027-01-08' }, { id: 'd4', kind: 'domain', name: 'late.dev', appIds: [], expiresOn: '2028-06-01' },
  ],
  tasks: [{ id: 't1', kind: 'task', title: 'Ship; then\nrest, 日本語 and a title that is long enough to need a second line in the file', due: '2027-01-10' }, { id: 't2', kind: 'task', title: 'Done', due: '2027-01-11', done: true }],
} as unknown as Data

test('the calendar file has what needs attention in the next twelve months, in a form that every calendar reads', () => {
  const events = datesAhead(data, [{ name: 'Claude Code', expiresAt: now + 30 * 86400000 }, { name: 'Forever', expiresAt: null }], now)
  assert.deepEqual(events.map((e) => `${e.date} ${e.title.slice(0, 11)}`), ['2027-01-08 soon.dev', '2027-01-10 Ship; then\n', '2027-01-30 shop.dev', '2027-02-01 Claude Code', '2027-02-01 Course', '2027-03-05 Figma', '2027-06-01 kept.dev'])
  const file = calendarFile(events, now)
  const lines = file.split('\r\n')
  assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75 && !l.includes('\n')))
  const whole = file.replaceAll('\r\n ', '').split('\r\n')
  const all = (start: string) => whole.filter((l) => l.startsWith(start)).map((l) => l.slice(start.length))
  assert.deepEqual(all('SUMMARY:'), [
    'soon.dev expires', 'Ship\\; then\\nrest\\, 日本語 and a title that is long enough to need a second line in the file is due', 'shop.dev expires', 'shop.dev expires in 14 days. Renew it.',
    'Token Claude Code stops working', 'Course charges $120', 'Figma charges $120', 'kept.dev renews',
  ])
  assert.deepEqual(all('DTSTART;VALUE=DATE:'), ['20270108', '20270110', '20270130', '20270116', '20270201', '20270201', '20270305', '20270601'])
  assert.equal(all('DTEND;VALUE=DATE:')[2], '20270131')
  assert.equal(all('BEGIN:').filter((x) => x === 'VEVENT').length, 8)
  assert.deepEqual(all('BEGIN:').sort(), all('END:').sort())
  assert.ok(all('TRIGGER:').every((x) => /^(-P\d+DT15H|PT9H)$/.test(x)))
  // The same entries a month later keep their ids, so a calendar replaces them.
  const ids = all('UID:')
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(calendarFile(datesAhead(data, [], now + 86400000), now + 86400000).includes(`UID:${ids[2]}`))
})

test('one odd date or name cannot stop the calendar', () => {
  const odd = { ...data, services: [], tasks: [], domains: ['2027-3-15', 'soon', '2027-13-45', '2027-04-01'].map((expiresOn, i) => ({ id: `d${i}`, kind: 'domain', name: `${i}.dev`, appIds: [], expiresOn })) } as unknown as Data
  // Two tokens with the same name, in the same year and on the same day.
  const tokens = [10, 40, 40].map((days) => ({ name: 'Cursor \ud83d', expiresAt: now + days * 86400000 }))
  const ids = calendarFile(datesAhead(odd, tokens, now), now).replaceAll('\r\n ', '').split('\r\n').filter((l) => l.startsWith('UID:'))
  assert.equal(ids.length, 5)
  assert.equal(new Set(ids).size, 5)
  assert.equal((mend({ kind: 'domain', name: 'a.dev', appIds: [], expiresOn: '2027-3-5' }) as Domain).expiresOn, '2027-03-05')
})

test('the command line lists the dates and writes the file', async () => {
  const s = await startServer()
  const folder = mkdtempSync(join(tmpdir(), 'vh-dates-'))
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const run = async (...args: string[]) => cli(['dates', ...args], { VIBEHANGAR_URL: s.url, VIBEHANGAR_TOKEN: token })
    const token = await createToken(vault, 'CLI', { write: false, secrets: 'none' }, null)
    assert.match((await run()).out, /Nothing in the next 12 months/)
    const on = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10)
    await vault.create({ kind: 'domain', name: 'shop.dev', appIds: [], expiresOn: on })
    const file = join(folder, 'dates.ics')
    const r = await run('-o', file)
    assert.match(r.out, new RegExp(`${on} {2}shop\\.dev expires[\\s\\S]*Saved`))
    assert.match(readFileSync(file, 'utf8'), /SUMMARY:shop\.dev expires\r\n/)
    assert.match((await run('-o', file)).err, /already exists/)
    assert.equal((await run('-o', file, '--overwrite')).code, 0)
  } finally {
    rmSync(folder, { recursive: true, force: true })
    await s.stop()
  }
})

test('the next dates have each thing once, of one app or of all', () => {
  const mine = { ...data, apps: [{ id: 'a', kind: 'app', name: 'A', slug: 'a', status: 'live' }], services: data.services.map((s) => ({ ...s, appIds: s.name === 'Vercel' ? ['a', 'b'] : ['b'] })), tasks: data.tasks.map((t) => ({ ...t, appId: 'a' })) } as unknown as Data
  const say = (o: Parameters<typeof nextDates>[1]) => nextDates(mine, { now, ...o }).list.map((e) => `${e.date} ${e.title.slice(0, 7)}`)
  const tokens = [{ name: 'Claude Code', expiresAt: now + 5 * 86400000 }]
  assert.deepEqual(say({ types: ['payment'] }), ['2027-01-20 Vercel', '2027-02-01 Course', '2027-03-05 Figma'])
  assert.deepEqual(say({ types: ['domain', 'access'], tokens }), ['2027-01-07 Claude ', '2027-01-08 soon.de', '2027-01-30 shop.de', '2027-06-01 kept.de'])
  assert.deepEqual(say({ app: 'a', tokens }), ['2027-01-10 Ship; t', '2027-01-20 Vercel'], 'a token belongs to no app')
  // Vercel on January 20, and the course on February 1, 30 days from now.
  assert.equal(nextDates(mine, { now }).soon, 240)
  assert.equal(nextDates(mine, { now, app: 'nobody' }).soon, 0)
})
