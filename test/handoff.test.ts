import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ask, askingHash, checkCode, readAsking, seal, setUpCommand } from '../shared/handoff.ts'

test('only the program that asked can open the token, and only as the answer to that question', async () => {
  const mine = await ask(50123, "Ana's Mac")
  const other = await ask(50123, "Ana's Mac")
  const handed = { address: 'https://vault.example/v/u-1', token: 'a made-up token' }
  const sealed = await seal(mine.asking, handed)
  assert.deepEqual(await mine.open(sealed), handed)
  assert.deepEqual(await mine.open(await seal(mine.asking, { ...handed, tools: ['cursor'] })), { ...handed, tools: ['cursor'] })
  assert.ok(!sealed.includes('made-up') && !atob(sealed.split('v1.')[1]!.replace(/-/g, '+').replace(/_/g, '/')).includes('made-up'))
  await assert.rejects(other.open(sealed))
  // Locked with the right key, but for another moment or another port.
  await assert.rejects(mine.open(await seal({ ...mine.asking, state: other.asking.state }, handed)))
  await assert.rejects(mine.open(await seal({ ...mine.asking, port: 50124 }, handed)))
  for (const wrong of ['', '~', 'x~v1.x', `${other.asking.key}~${sealed.split('~')[1]}`, sealed.slice(0, -2)]) await assert.rejects(mine.open(wrong))
})

test('the address says who asks and where to answer, and nothing else gets through', async () => {
  const { asking } = await ask(50123, "Ana's Mac / 2")
  assert.deepEqual(readAsking(askingHash(asking)), asking)
  const more = { ...asking, by: 'claude-code', tools: ['cursor', 'lm-studio'] }
  for (const a of [more, { ...asking, by: 'cursor' }, { ...asking, tools: ['cursor'] }]) assert.deepEqual(readAsking(askingHash(a)), a)
  for (const odd of ['/x', '/a~b/c', '/<b>~', '/~../x', `/${'x'.repeat(31)}~`]) assert.equal(readAsking(askingHash(asking) + odd), null, odd)
  assert.match(await checkCode(asking), /^[A-Z2-9]{3}-[A-Z2-9]{3}$/)
  assert.notEqual(await checkCode(asking), await checkCode({ ...asking, port: 50124 }))
  const as = (port: string, name = 'Mac') => readAsking(`#/computer/${port}/${asking.state}/${asking.key}/${name}`)
  // Ports of other services on a computer, and anything that would lead to another one.
  for (const port of ['80', '443', '1023', '65536', '99999', '5000@evil.example', '5000.evil.example', '5000%2F', '-5000', '']) assert.equal(as(port), null, port)
  assert.equal(as('50123')?.name, 'Mac')
  // A name cannot turn the text around it, or hide something in it.
  assert.equal(as('50123', encodeURIComponent('Mac\u202e\u0000\n\u200bBook'))?.name, 'MacBook')
  assert.equal(as('50123', '')?.name, 'This computer')
  assert.equal(as('50123', '%E0%A4')?.name, 'This computer')
  assert.equal(as('50123', 'x'.repeat(200))?.name.length, 60)
  assert.equal(readAsking('#/apps/shop'), null)
})

test('the live site sets a computer up through npm, and every other server with its own program', () => {
  assert.equal(setUpCommand('https://vibehangar.com', 'own'), 'npx vibehangar@latest login')
  for (const other of ['http://localhost:7420', 'https://vibehangar.com.evil.example', 'http://vibehangar.com', 'https://my.example/apps']) assert.equal(setUpCommand(other, 'own'), 'own')
})
