import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Api, ApiError, type Status } from '../../shared/api.ts'
import { sha } from '../../server/http.ts'
import { createVault, passwordProof, unlock } from '../../shared/auth.ts'
import { fakeResend } from './resend.ts'
import { startShared, type SharedOptions } from './server.ts'

/** Accounts with an email address. Only the live version has them: a server in Docker never asks for one. */

const PASSWORD = 'ana has a long password'
const fails = (status: number, text: RegExp) => (e: unknown) => e instanceof ApiError && e.status === status && text.test(e.message)

async function start(o: Omit<SharedOptions, 'mail'>) {
  const mail = await fakeResend()
  const s = await startShared({ ...o, mail: mail.url })
  const api = new Api(s.url)
  /** What the page that asked for a code remembers. */
  const tickets = new Map<string, string>()
  return {
    ...s, mail,
    send: async (email: string, more: object = {}) => {
      const r = await api.json<{ ok: boolean; ticket: string }>('POST', '/code', { email, ...more })
      tickets.set(email.trim().toLowerCase(), r.ticket)
      return r
    },
    use: (email: string, code: string, ticket = tickets.get(email.toLowerCase())) => api.json<{ path: string; setupCode?: string }>('POST', '/account', { email, code, ticket }),
    /** As if the last codes were sent a while ago. */
    wait: () => s.sql('UPDATE mails SET at = at - 31000'),
    stop: () => Promise.all([s.stop(), mail.stop()]),
  }
}
const at = (url: string, path: string) => url + path.replace(/\/$/, '')

test('sign up with an email, then sign in from another device', async () => {
  const s = await start({ signups: 'open' })
  try {
    assert.deepEqual((await new Api(s.url).json<Status>('GET', '/status')).hosted, { signups: 'open', accounts: true })
    await s.send(' Ana@Example.com ', { fresh: true })
    const mail = s.mail.mails[0]!
    assert.deepEqual([mail.from, mail.to], ['Vibehangar <hello@hangar.test>', ['ana@example.com']])
    assert.ok(!/https?:/.test(mail.text + mail.html), 'no links to imitate')

    const code = await s.mail.code('ana@example.com')
    const made = await s.use('ana@example.com', code)
    assert.match(made.path, /^\/v\/u-[a-z0-9]{20}\/$/, 'nobody can guess where the vault is')
    await assert.rejects(s.use('ana@example.com', code), fails(403, /not right/), 'a code works once')

    // Left before choosing a password, and came back.
    await s.wait()
    await s.send('ana@example.com')
    assert.deepEqual(await s.use('ana@example.com', await s.mail.code('ana@example.com', 1)), made)
    const { vault } = await createVault(at(s.url, made.path), made.setupCode!, PASSWORD)
    await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })

    // Another device: the email says where, the password opens it. Signing up twice leads to the same vault.
    for (const fresh of [false, true]) {
      await s.wait()
      const before = s.mail.mails.length
      await s.send('ana@example.com', { fresh })
      const there = await s.use('ANA@example.com', ` ${(await s.mail.code('ana@example.com', before)).replace(/(...)/, '$1 ')}`)
      assert.equal(there.path, made.path)
      assert.equal((await unlock(at(s.url, there.path), PASSWORD)).data.apps[0]!.name, 'Shop')
    }
    await assert.rejects(unlock(at(s.url, made.path), 'a wrong password here'), fails(401, /Wrong password/))
    await assert.rejects(new Api(s.url).json('POST', '/vaults', { name: 'ana' }), fails(403, /Create an account/))

    // Deleting the vault removes the address too.
    assert.equal((await s.sql('SELECT * FROM accounts')).length, 1)
    await vault.api.json('DELETE', '/vault', { currentAuth: await passwordProof(vault, PASSWORD) })
    for (let i = 0; i < 40 && (await s.sql('SELECT * FROM accounts')).length; i++) await new Promise((r) => setTimeout(r, 50))
    for (const table of ['accounts', 'vaults', 'codes', 'mails']) assert.ok(!JSON.stringify(await s.sql(`SELECT * FROM ${table}`)).includes('ana@'), table)
  } finally {
    await s.stop()
  }
})

test('nobody can find out who has an account, or guess a code', async () => {
  const s = await start({ signups: 'open' })
  try {
    await s.send('ana@example.com', { fresh: true })
    await createVault(at(s.url, (await s.use('ana@example.com', await s.mail.code('ana@example.com'))).path), (await s.sql('SELECT setup_code FROM vaults'))[0]!.setup_code as string, PASSWORD)
    await s.wait()

    // The same answers for an address with and without an account.
    const before = s.mail.mails.length
    const [a, b] = [await s.send('ana@example.com'), await s.send('nobody@example.com')]
    assert.deepEqual([Object.keys(a), a.ticket.length], [Object.keys(b), b.ticket.length])
    for (const who of ['ana', 'nobody']) await assert.rejects(s.send(`${who}@example.com`), fails(429, /on its way/))
    const code = await s.mail.code('ana@example.com', before)
    assert.equal(s.mail.mails.length, before + 1, 'strangers get no email')
    const wrong = code === '000000' ? '111111' : '000000'
    for (const who of ['ana', 'nobody']) await assert.rejects(s.use(`${who}@example.com`, wrong), fails(403, /not right/))

    // Five tries for a code, even from other addresses. Then the right one is refused too.
    for (let i = 0; i < 4; i++) {
      await s.sql('DELETE FROM attempts')
      await assert.rejects(s.use('ana@example.com', wrong), fails(403, /not right/))
    }
    await s.sql('DELETE FROM attempts')
    await assert.rejects(s.use('ana@example.com', code), fails(403, /not right/))

    // An old code, and too many of them.
    await s.wait()
    await s.send('ana@example.com')
    await s.mail.code('ana@example.com', before + 1)
    assert.ok(!JSON.stringify(await s.sql('SELECT * FROM codes')).includes(await s.mail.code('ana@example.com', before + 1)), 'only a hash of the code is kept')
    await s.sql('UPDATE codes SET expires_at = 1')
    await assert.rejects(s.use('ana@example.com', await s.mail.code('ana@example.com', before + 1)), fails(403, /older than 10 minutes/))
    for (let i = 0; i < 2; i++) await s.wait(), await s.send('ana@example.com')
    await s.wait()
    await assert.rejects(s.send('ana@example.com'), fails(429, /Too many codes/))
    for (const bad of ['', 'ana', 'ana@', 'a b@example.com', 'a@b', 'a@example.com\nBcc: x@example.com', `${'a'.repeat(65)}@example.com`, 'a@example.com,b@example.com']) await assert.rejects(s.send(bad), fails(400, /email address/), bad)
  } finally {
    await s.stop()
  }
})

test('with invitations, only an invited person can sign up, and an email that fails costs nothing', async () => {
  const s = await start({ signups: 'invite' })
  try {
    await assert.rejects(s.send('ben@example.com', { fresh: true }), fails(403, /invitation is not valid/))
    const invite = await s.invite()
    s.mail.state.down = true
    await assert.rejects(s.send('ben@example.com', { fresh: true, invite }), fails(502, /could not be sent/))
    s.mail.state.down = false
    await s.send('ben@example.com', { fresh: true, invite })
    await s.send('cleo@example.com', { fresh: true, invite })
    assert.ok((await s.use('ben@example.com', await s.mail.code('ben@example.com'))).setupCode)
    await assert.rejects(s.use('cleo@example.com', await s.mail.code('cleo@example.com')), fails(403, /invitation is not valid/), 'an invitation is used up')
    // Nobody set this one up, so a day later the name and the address are free again.
    assert.equal((await s.sql('SELECT * FROM accounts')).length, 1)
  } finally {
    await s.stop()
  }
})

test('a stranger cannot keep someone from signing in', async () => {
  const s = await start({ signups: 'open' })
  try {
    await s.send('ana@example.com', { fresh: true })
    await s.use('ana@example.com', await s.mail.code('ana@example.com'))
    await s.wait()
    const own = await s.send('ana@example.com')
    const code = await s.mail.code('ana@example.com', 1)
    // Without what the page of Ana keeps, the right code opens nothing, and wrong ones use up nothing.
    for (let i = 0; i < 7; i++) {
      await s.sql('DELETE FROM attempts')
      await assert.rejects(s.use('ana@example.com', i ? '000000' : code, i % 2 ? undefined! : 'x'.repeat(22)), fails(403, /not right/))
    }
    // Asking again elsewhere does not replace the code. A stranger is somewhere else, so their limit is not that of Ana.
    await s.wait()
    await s.send('ana@example.com')
    await s.sql('DELETE FROM attempts')
    assert.ok((await s.use('ana@example.com', code, own.ticket)).path)
    const rows = await s.sql('SELECT who, COUNT(*) AS n FROM mails GROUP BY who ORDER BY n')
    assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 3, 3], 'sign-ups, sign-ins, the pair, the address and the visitor')
    await s.sql(`UPDATE mails SET who = 'stranger' WHERE who NOT IN ('*', '*new', '${sha('ana@example.com')}')`)
    for (let i = 0; i < 4; i++) await s.sql(`INSERT INTO mails (who, at) SELECT who, at FROM mails WHERE who = '${sha('ana@example.com')}' LIMIT 3`)
    await s.send('ana@example.com')
    for (let i = 0; i < 3; i++) await s.sql(`INSERT INTO mails (who, at) SELECT who, at FROM mails WHERE who = '${sha('ana@example.com')}' LIMIT 3`)
    await s.wait()
    await assert.rejects(s.send('ana@example.com'), fails(429, /Too many codes/), 'an address gets no flood of emails either')
  } finally {
    await s.stop()
  }
})

test('the emails of a day are not used up by new accounts, or by someone who keeps asking', async () => {
  const s = await start({ signups: 'open', mailsPerDay: 10 })
  try {
    for (const who of ['ana', 'ben', 'cleo', 'dan']) await s.send(`${who}@example.com`, { fresh: true })
    await assert.rejects(s.send('eve@example.com', { fresh: true }), fails(429, /No more emails can be sent today/))
    for (const who of ['ana', 'ben', 'cleo', 'dan']) await s.use(`${who}@example.com`, await s.mail.code(`${who}@example.com`))
    // An address without an account costs nothing.
    for (let i = 0; i < 3; i++) await s.send(`nobody${i}@example.com`)
    for (const who of ['ana', 'ben', 'ana', 'ben', 'ana']) await s.wait(), await s.send(`${who}@example.com`)
    await s.wait()
    // Whoever signs in does not hear that there are none left, because only an address with an account uses them up.
    const none = async (who: string) => {
      const before = s.mail.mails.length
      assert.ok(await s.send(`${who}@example.com`))
      await new Promise((r) => setTimeout(r, 100))
      assert.equal(s.mail.mails.length, before, who)
    }
    await none('ana')
    // Some are left for people who did not ask yet today.
    await s.sql(`UPDATE mails SET who = 'x' WHERE who IN ('${sha('cleo@example.com')}', '${sha('dan@example.com')}')`)
    await s.sql(`DELETE FROM mails WHERE who NOT LIKE '*%' AND (SELECT COUNT(*) FROM mails m WHERE m.who = mails.who) > 10`)
    await s.send('cleo@example.com')
    for (const who of ['dan', 'new-here']) await none(who)
    await s.sql('UPDATE mails SET at = at - 7200000')
    await none('dan')
    // Nothing is kept for longer than a day.
    await s.sql('UPDATE mails SET at = at - 86400000')
    await s.send('ana@example.com')
    assert.equal((await s.sql('SELECT COUNT(*) AS n FROM mails'))[0]!.n, 4)
  } finally {
    await s.stop()
  }
})

test('without email set up there are no accounts', async () => {
  const s = await startShared({ signups: 'open' })
  try {
    assert.deepEqual((await new Api(s.url).json<Status>('GET', '/status')).hosted, { signups: 'open', accounts: false })
    for (const path of ['/code', '/account']) await assert.rejects(new Api(s.url).json('POST', path, { email: 'ana@example.com' }), fails(404, /Not found/))
  } finally {
    await s.stop()
  }
})
