import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { FileDb } from '../server/file-db.ts'
import type { Req } from '../server/http.ts'
import { createRegistry, type Signups } from '../server/registry.ts'

/** The accounts of a server, with a clock that the test moves. */
function setup(t: TestContext, signups: Signups) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 2) })
  const mails: { to: string; code: string }[] = []
  const r = createRegistry(new FileDb(':memory:'), {
    signups, drop: () => false, mailsPerDay: 95, later: () => {},
    mail: async (m) => void (m.to.endsWith('.refused') ? assert.fail('refused') : mails.push({ to: m.to, code: /\d{6}/.exec(m.text)![0] })),
  })
  const post = async (path: string, body: object, ip: string) => {
    const req: Req = { method: 'POST', path: `/api${path}`, query: new URLSearchParams(), ip, header: (n) => (n === 'content-type' ? 'application/json' : undefined), body: async () => new TextEncoder().encode(JSON.stringify(body)) }
    const a = await r.handle(req)
    return { status: a.status, body: JSON.parse(String(a.body)) as { ticket: string } }
  }
  return {
    mails, post,
    wait: (ms: number) => t.mock.timers.tick(ms),
    account: async (email: string, ip: string) => {
      const { body } = await post('/code', { email, fresh: true, invite: signups === 'invite' ? r.invite() : undefined }, ip)
      assert.equal((await post('/account', { email, ticket: body.ticket, code: mails.at(-1)!.code }, ip)).status, 200)
    },
  }
}
const MINUTE = 60000

test('one visitor cannot use up the emails of everybody', async (t) => {
  const { mails, post, wait, account } = setup(t, 'open')
  const mallory = '203.0.113.9'
  await account('bystander@example.com', '198.51.100.2')
  await account('known@example.com', '198.51.100.1')
  for (let i = 0; i < 4; i++) await account(`own${i}@example.com`, mallory)
  wait(24 * 60 * MINUTE + 1)
  const before = mails.length
  for (let i = 0; i < 24 * 12; i++) {
    for (const who of ['known', 'own0', 'own1', 'own2', 'own3']) await post('/code', { email: `${who}@example.com` }, mallory)
    await post('/code', { email: `new${i}@example.com`, fresh: true }, mallory)
    wait(5 * MINUTE - 1000)
  }
  assert.equal(mails.length - before, 15)
  assert.ok(mails.slice(before).filter((m) => m.to.startsWith('known')).length <= 8, 'nor fill the mailbox of one person')
  const n = mails.length
  for (const who of ['bystander', 'known']) assert.equal((await post('/code', { email: `${who}@example.com` }, '192.0.2.77')).status, 200)
  assert.equal(mails.length, n + 2, 'both can still sign in')
})

test('a whole IPv6 network counts as one visitor, and emails that are refused count too', async (t) => {
  const { mails, post, wait, account } = setup(t, 'open')
  await account('known@example.com', '198.51.100.1')
  const ip = (n: number) => `2001:db8:0:${n.toString(16)}::1`
  const before = mails.length
  for (let i = 0; i < 300; i++) await post('/code', { email: 'known@example.com' }, ip(i)), await post('/code', { email: `new${i}@example.com`, fresh: true }, ip(i)), wait(31000)
  assert.equal(mails.length - before, 15)
  t.mock.method(console, 'error', () => {})
  const answers: number[] = []
  for (let i = 0; i < 40; i++) answers.push((await post('/code', { email: `p${i}@example.refused`, fresh: true }, '198.51.100.7')).status)
  assert.deepEqual([answers.filter((x) => x === 502).length, answers.at(-1)], [15, 429])
})

test('the answer to a new account does not show whether somebody else has one', async (t) => {
  const { post, account, wait } = setup(t, 'open')
  await account('has@example.com', '198.51.100.1')
  const room = async (n: number) => {
    let k = 0
    while ((await post('/code', { email: `p${n}-${k}@example.com`, fresh: true }, `198.18.${n}.${k}`)).status === 200) k++
    return k
  }
  const rooms: number[] = []
  for (const [i, who] of ['nobody', 'has'].entries()) {
    wait(25 * 60 * MINUTE)
    for (let j = 0; j < 20; j++) await post('/code', { email: `${who}@example.com` }, `203.0.113.${i * 20 + j}`), wait(31000)
    rooms.push(await room(i))
  }
  for (const n of rooms) assert.ok(n >= 34 && n <= 38, rooms.join())
})

test('asking again and again does not show whether a code for somebody else used up the last email', async (t) => {
  const { post, account, wait } = setup(t, 'open')
  for (let i = 0; i < 30; i++) await account(`p${i}@example.com`, `198.51.100.${i}`)
  wait(25 * 60 * MINUTE)
  const ask = async (who: string, ip: string) => (await post('/code', { email: `${who}@example.com` }, ip)).status
  for (let i = 0; i < 30; i++) await ask(`p${i}`, `198.51.100.${i}`)
  wait(MINUTE)
  // Now the emails for whoever already had one are about to run out. For some it ends one or two earlier, so count what was sent.
  for (let i = 0, sent = 30; sent < 40; i++) if ((await ask(`p${i}`, `198.51.100.${i}`)) === 200) sent++
  const first = new Set<number>()
  for (let v = 0; v < 25; v++) {
    const ip = `203.0.113.${v}`
    await ask(`nobody${v}`, ip)
    const answers: number[] = []
    for (let i = 0; i < 4; i++) wait(31000), answers.push(await ask(`nobody${v}`, ip))
    assert.equal(new Set(answers).size, 1, answers.join())
    first.add(answers[0]!)
  }
  assert.deepEqual([...first].sort(), [200, 429], 'where it ends is not the same for everybody')
})
