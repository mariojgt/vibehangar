import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { findIcon } from '../cli/find-icon.ts'
import { giveIcon, iconsIn, pictureFrom, pictureOnline } from '../cli/icon.ts'
import { importScan } from '../cli/folders.ts'
import { scanProject } from '../cli/scan.ts'
import { shrinkPng } from '../cli/shrink.ts'
import { iconOf, isPicture, pictureOf, saveIcon, toPicture } from '../shared/icon.ts'
import { mend } from '../shared/mend.ts'
import { deleteRecord, restoreDeleted } from '../shared/ops.ts'
import { createVault } from '../shared/auth.ts'
import { startServer } from './helpers.ts'
import { png } from './pictures.ts'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8H0z"/></svg>'
const bytes = (s: string) => new TextEncoder().encode(s)
/** Width, height and the pixels of a PNG that this program wrote. */
function look(file: Uint8Array) {
  const b = Buffer.from(file)
  const parts: Buffer[] = []
  for (let at = 8; at < b.length; at += b.readUInt32BE(at) + 12) if (b.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)))
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), first: [...inflateSync(Buffer.concat(parts)).subarray(1, 5)] }
}

test('a project\'s own icon is found, and not the one of an example in it', () => {
  const find = (...paths: string[]) => findIcon('/nowhere', paths)
  assert.equal(find('public/favicon.ico', 'public/favicon.svg', 'public/apple-touch-icon.png'), 'public/apple-touch-icon.png')
  assert.equal(find('favicon.ico', 'examples/shop/public/apple-touch-icon.png'), 'favicon.ico')
  assert.equal(find('src/app/favicon.ico', 'src/app/icon.svg'), 'src/app/icon.svg')
  assert.equal(find('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-20x20@2x.png', 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'), 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')
  assert.equal(find('public/icon-512.png', 'public/icon-192.png', 'public/icon-512-maskable.png'), 'public/icon-192.png')
  assert.equal(find('public/vite.svg', 'src/logo.svg', 'README.md'), undefined)
})

test('a large PNG is made smaller, and keeps its colors', () => {
  for (const kind of ['rgba', 'rgb', 'gray', 'palette'] as const) {
    const big = png(600, 300, kind)
    const small = shrinkPng(big, 128)!
    const { width, height, first } = look(small)
    assert.deepEqual([width, height], [128, 64], kind)
    assert.deepEqual(first, kind === 'gray' ? [200, 200, 200, 255] : [200, 40, 90, 255], kind)
  }
  assert.equal(shrinkPng(png(64, 64).subarray(0, 60), 128), undefined, 'half a file')
  // It asks for far more memory than its size can hold.
  const bomb = Buffer.from(png(64, 64))
  bomb.writeUInt32BE(60000, 16)
  assert.equal(shrinkPng(bomb, 128), undefined)
})

test('only real pictures of a useful size are taken, by what is in them', () => {
  assert.match(toPicture(bytes(SVG)) as string, /^data:image\/svg\+xml;base64,/)
  assert.match(toPicture(png(64, 64)) as string, /^data:image\/png;base64,/)
  assert.equal(toPicture(png(16, 16)), undefined, 'too small to look good')
  assert.equal(toPicture(bytes('<!doctype html><html><body><svg></svg></body></html>')), undefined)
  assert.equal(toPicture(bytes('STRIPE_KEY=abc')), undefined)
  assert.equal(toPicture(new Uint8Array()), undefined)
  const noisy = png(400, 400, 'noise')
  assert.equal(toPicture(noisy), 'large')
  assert.ok(isPicture(pictureFrom(noisy)!), 'even one that is hard to make smaller ends up small enough')
  for (const bad of ['https://example.com/a.png', 'data:text/html;base64,PGI+', 'data:image/png;base64,"onload=', 'javascript:alert(1)']) assert.equal(isPicture(bad), false, bad)
})

test('an icon that somebody put there by hand cannot be anything but a picture', () => {
  assert.deepEqual(mend({ kind: 'icon', appId: 'a', image: 'https://example.com/who-looks.png' }), { kind: 'icon', appId: 'a', image: '' })
})

test('a scan takes the icon along, follows its file, and leaves a chosen one alone', async (t) => {
  const s = await startServer()
  const { vault } = await createVault(s.url, 'test-code', 'pw')
  const dir = mkdtempSync(join(tmpdir(), 'vibehangar-icon-'))
  t.after(async () => (rmSync(dir, { recursive: true, force: true }), await s.stop()))
  const write = (file: string, data: string | Uint8Array, at?: Date) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), data)
    if (at) utimesSync(join(dir, file), at, at)
  }
  write('package.json', '{"name":"shop"}')
  write('public/favicon.svg', SVG)
  const scan = () => importScan(vault, scanProject(dir))
  assert.ok((await scan()).includes('Took the icon from public/favicon.svg'))
  const app = vault.data.apps[0]!
  const first = pictureOf(vault.data, app.id)
  assert.match(first!, /^data:image\/svg/)
  assert.equal((await scan()).some((x) => x.includes('icon')), false, 'nothing changed')

  write('public/favicon.svg', SVG.replace('M0 0h8', 'M1 1h6'), new Date(Date.now() + 60000))
  await scan()
  assert.notEqual(pictureOf(vault.data, app.id), first)

  await saveIcon(vault, app.id, toPicture(png(64, 64)) as string)
  write('public/favicon.svg', SVG, new Date(Date.now() + 120000))
  await scan()
  assert.match(pictureOf(vault.data, app.id)!, /^data:image\/png/, 'somebody chose this one')
  await saveIcon(vault, app.id, '')
  await scan()
  assert.equal(pictureOf(vault.data, app.id), undefined, 'the letter was chosen')
  assert.equal(vault.data.icons.length, 1)

  // It goes to the trash and comes back with its app.
  await giveIcon(vault, vault.data.apps[0]!)
  await deleteRecord(vault, app.id)
  assert.equal(vault.data.icons.length, 0)
  await restoreDeleted(vault, app.id)
  assert.match(iconOf(vault.data, app.id)!.image, /^data:image\/svg/)
})

test('an icon can come from a website, by the page or by the address of the picture', async (t) => {
  const asked: string[] = []
  const site = createServer((req, res) => {
    asked.push(req.url!)
    const send = (type: string, body: string | Uint8Array) => res.writeHead(200, { 'content-type': type }).end(body)
    if (req.url === '/') return res.writeHead(302, { location: '/home' }).end()
    if (req.url === '/home') return send('text/html', '<html><head><link rel="icon" href="/small.png" sizes="16x16"><link href=\'img/big.png?a=1&amp;b=2\' rel=\'apple-touch-icon\'></head></html>')
    if (req.url === '/img/big.png?a=1&b=2') return send('image/png', png(180, 180))
    if (req.url === '/small.png') return send('image/png', png(16, 16))
    if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end()
    if (req.url === '/bare') return send('text/html', '<html></html>')
    return res.writeHead(404).end()
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  t.after(() => site.close())
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
  const got = await pictureOnline(url, false)
  assert.equal(got.from, `${url}/img/big.png?a=1&b=2`)
  assert.match(got.image, /^data:image\/png/)
  assert.equal((await pictureOnline(`${url}/img/big.png?a=1&b=2`, false)).image, got.image)
  await assert.rejects(pictureOnline(`${url}/loop`, false), /in circles/)
  await assert.rejects(pictureOnline(`${url}/bare`, false), /No icon that can be used/)
  await assert.rejects(pictureOnline(`${url}/nothing`, false), /error \(404\)/)

  // An AI tool may only ask public websites, so that nobody can send it to something inside this network.
  asked.length = 0
  for (const inside of [url, url.replace('http', 'https'), 'https://localhost/', 'https://192.168.1.1/', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/']) await assert.rejects(pictureOnline(inside, true), /not a public website/, inside)
  assert.deepEqual(asked, [])
  assert.deepEqual(iconsIn('<link rel="shortcut icon" href="/f.ico"><link rel=icon type="image/svg+xml" href=/f.svg><link rel="stylesheet" href="/x.css">', new URL('https://example.com/a/')), ['https://example.com/f.svg', 'https://example.com/f.ico', 'https://example.com/apple-touch-icon.png', 'https://example.com/favicon.svg', 'https://example.com/favicon.ico'])
})
