import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDotenv, onlyInFile, parseDotenv, updateDotenv, wasCut } from '../shared/dotenv.ts'

const pem = (body: string) => `-----BEGIN ${'PRIVATE'} KEY-----\n${body}\n-----END ${'PRIVATE'} KEY-----`

test('an update changes values in place and nothing else', () => {
  const file = `# Shop\n\nexport A='old one' # why\n  B = plain   # note\nURL=https://x.example/#top\nMINE="stays ${'$'}{A}"\nEMPTY=\n`
  const r = updateDotenv(file, [{ key: 'A', value: 'new one' }, { key: 'B', value: 'plain' }, { key: 'URL', value: 'https://y.example/#top' }, { key: 'EMPTY', value: 'x' }, { key: 'NEW', value: 'n', note: 'Made\nlater' }])
  assert.equal(r.text, `# Shop\n\nexport A='new one' # why\n  B = plain   # note\nURL='https://y.example/#top'\nMINE="stays ${'$'}{A}"\nEMPTY=x\n# Made later\nNEW=n\n`)
  assert.deepEqual([r.changed, r.added, r.kept], [['A', 'URL', 'EMPTY'], ['NEW'], ['MINE']])
  assert.equal(updateDotenv(r.text, parseDotenv(r.text)).text, r.text, 'a second time changes nothing')
})

test('values over several lines are replaced whole', () => {
  for (const [name, old] of [['in quotes', `"${pem('AAA\nBBB')}"`], ['without quotes', pem('AAA\nBBB')], ['in one line', `"${pem('AAA').replaceAll('\n', '\\n')}"`]] as const) {
    const r = updateDotenv(`KEY=${old}\nNEXT=1\n`, [{ key: 'KEY', value: pem('CCC') }])
    assert.deepEqual(parseDotenv(r.text), [{ key: 'KEY', value: pem('CCC') }, { key: 'NEXT', value: '1' }], name)
    assert.ok(!r.text.includes('BBB'), name)
  }
})

test('an old key with a password, and a chain of certificates, are read and replaced whole', () => {
  const locked = (t: string) => pem(`Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,${t}\n\n${t}AAAA\n${t}B==`).replaceAll('PRIVATE', 'RSA PRIVATE')
  const cert = (t: string) => `-----BEGIN CERTIFICATE-----\n${t}\n${t}==\n-----END CERTIFICATE-----`
  for (const old of [locked('OLD'), `${cert('OLDa')}\n${cert('OLDb')}`]) {
    const file = `A=1\nKEY=${old}\nB=2\n`
    assert.deepEqual(parseDotenv(file).map((p) => p.value), ['1', old, '2'])
    for (const value of ['short', locked('NEW')]) {
      const r = updateDotenv(file, [{ key: 'KEY', value }])
      assert.ok(!r.text.includes('OLD'), r.text)
      assert.deepEqual(parseDotenv(r.text).map((p) => p.value), ['1', value, '2'])
    }
  }
  assert.deepEqual(parseDotenv('KEY=-----BEGIN X-----\nB=2\nC=3').map((p) => p.key), ['KEY', 'B', 'C'], 'one that never ends hides nothing')
  const first = locked('OLD').split('\n')[0]!
  assert.ok(wasCut(first, locked('OLD')) && !wasCut(first, first) && !wasCut(first, 'other'), 'what an older version saved of it')
})

test('text behind a closing quote goes with the old value', () => {
  for (const value of ['new', 'a:\nb', 'two words']) {
    const r = updateDotenv(`A='x' trailing\nB="y"more # note\nC='z' # note\n`, [{ key: 'A', value }, { key: 'B', value }, { key: 'C', value: 'w' }])
    assert.deepEqual(parseDotenv(r.text).map((p) => p.value), [value, value, 'w'], r.text)
    assert.ok(r.text.endsWith('C=w # note\n'), r.text)
  }
})

test('what an update must not do', () => {
  assert.equal(updateDotenv('A=1\n', [{ key: 'A', value: '' }]).text, 'A=1\n', 'an empty value does not wipe a real one')
  assert.equal(updateDotenv('A=1\nA=2\n', [{ key: 'A', value: '3' }]).text, 'A=3\nA=3\n', 'readers disagree about which one counts')
  assert.equal(updateDotenv('\uFEFFA=1\r\nB=2\r\n', [{ key: 'B', value: '3' }]).text, '\uFEFFA=1\r\nB=3\r\n', 'line ends stay')
  assert.equal(updateDotenv('A=1', [{ key: 'B', value: '2' }]).text, 'A=1\nB=2\n', 'the last line had no end')
  assert.equal(updateDotenv('', [{ key: 'B', value: '2' }]).text, 'B=2\n')
  assert.equal(updateDotenv('A=1\n', [{ key: 'X=1\nEVIL', value: '2' }]).text, 'A=1\n', 'a name cannot bring a line of its own')
  const run = updateDotenv('A=1\n', [{ key: 'A', value: '$(touch x)`id`' }]).text
  assert.equal(run, "A='$(touch x)`id`'\n", 'nothing in a value may run')
  const both = updateDotenv('HOST=a\n', [{ key: 'URL', value: `https://${'$'}{HOST}/` }]).text
  assert.equal(both, `HOST=a\nURL="https://${'$'}{HOST}/"\n`, 'a reference to another line stays one')
  assert.deepEqual(onlyInFile('A=1\nB=\nC=3\n', ['A']), ['C'])
  assert.equal(formatDotenv([{ key: 'A', value: '1' }]), 'A=1\n')
})
