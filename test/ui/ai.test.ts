import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createToken } from '../../shared/auth.ts'
import { cli } from '../helpers.ts'
import { demo, open, startUi, unlock } from './browser.ts'

test('the page explains the setup, and the text for an AI never contains the token', async () => {
  const ui = await startUi()
  try {
    const { url } = await demo(ui)
    const p = await ui.page()
    await unlock(p, url)
    await open(p, '/connect')
    await p.getByText('Not connected yet').waitFor()
    await p.getByText('They connect through MCP').waitFor()

    // The choice reaches the token, by keyboard as well.
    await p.getByText('For a computer without a browser, such as a server').click()
    await p.getByRole('radio', { name: /^Use, without showing them/ }).focus()
    await p.keyboard.press('ArrowRight')
    assert.equal(await p.getByRole('radio', { name: /^No access/ }).isChecked(), true)
    await p.getByRole('button', { name: 'Create token' }).click()
    const token = (await p.getByRole('dialog').locator('code').first().innerText()).trim()
    assert.equal((await p.getByRole('dialog').locator('code').nth(1).innerText()).trim(), `node ~/.vibehangar/cli.mjs login ${url} --token`)
    await p.getByRole('button', { name: 'Done' }).click()
    await p.getByText(/Secrets: no access/).waitFor()

    await p.getByRole('button', { name: 'My AI does it' }).click()
    const text = await p.locator('code', { hasText: 'Set up Vibehangar for yourself' }).innerText()
    assert.match(text, /Never ask me for a password or a token/)
    // The whole command: an AI that gets half of it makes up the rest.
    assert.ok(text.includes(`node ~/.vibehangar/cli.mjs login ${new URL(url).origin} --browser`))
    assert.ok(text.includes(`${new URL(url).origin}/cli.mjs`))
    assert.ok(!(await p.locator('main').innerText()).includes(token), 'the token is gone from the page once the dialog is closed')

    // The examples name an app of this vault.
    await p.getByText('What does Invoice Fox need before it runs on this computer?').waitFor()
    assert.deepEqual(ui.problems, [])
  } finally {
    await ui.stop()
  }
})

test('a token made in the page connects the downloaded program, and the open page shows what the AI changes', async () => {
  const ui = await startUi()
  const home = mkdtempSync(join(tmpdir(), 'vibehangar-home-'))
  try {
    const { url } = await demo(ui)
    const p = await ui.page()
    await unlock(p, url)
    await open(p, '/connect')
    await p.getByText('For a computer without a browser, such as a server').click()
    await p.getByRole('button', { name: 'Create token' }).click()
    const token = (await p.getByRole('dialog').locator('code').first().innerText()).trim()
    await p.getByRole('button', { name: 'Done' }).click()

    // The single file the server hands out, run from an empty folder: it must need nothing else.
    const program = join(home, 'cli.mjs')
    writeFileSync(program, Buffer.from(await (await fetch(`${url}/cli.mjs`)).arrayBuffer()))
    const env = { PATH: process.env.PATH!, VIBEHANGAR_HOME: home, BROWSER: 'none' }
    const login = await cli(['login', url], env, `${token}\n`, program)
    assert.match(login.out, /5 apps, can edit, secrets: use/, login.err)
    const show = await cli(['run', 'tidewatch', 'production', '--', process.execPath, '-p', 'process.env.NEXT_PUBLIC_SITE_URL'], env, '', program)
    assert.equal(show.out.trim(), 'https://tidewatch.example', show.err)

    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [program, 'mcp'], env, cwd: home }))
    await open(p, '/apps')
    await client.callTool({ name: 'save_app', arguments: { name: 'Made by AI', description: 'Added over MCP' } })
    await p.getByText('Added over MCP').waitFor()

    // Off and on again from any page, then only this token, then for an hour.
    const call = async () => ((await client.callTool({ name: 'overview', arguments: {} })) as { content: { text: string }[] }).content[0]!.text
    const main = p.getByRole('switch', { name: 'AI access' })
    await main.click()
    await p.getByText('AI access off').waitFor()
    assert.match(await call(), /AI access is turned off/)
    await main.click()
    await p.getByText('AI access on', { exact: true }).waitFor()
    assert.match(await call(), /Made by AI/)
    await open(p, '/connect')
    const one = p.getByRole('switch', { name: 'My computer can be used' })
    await one.click()
    await p.getByText('My computer is off').waitFor()
    assert.match(await call(), /The token "My computer" is turned off/)
    await one.click()
    await p.getByText('My computer is on').waitFor()
    await p.getByRole('button', { name: '1 hour' }).click()
    await p.getByText(/^On until /).waitFor()
    assert.match(await call(), /Made by AI/)
    await client.close()

    await open(p, '/activity')
    await p.getByText(/\(My computer\)/).first().waitFor()
    await p.getByText('turned off AI access').waitFor()
    assert.deepEqual(ui.problems, [])
  } finally {
    rmSync(home, { recursive: true, force: true })
    await ui.stop()
  }
})

test('an old program says that it is old, and gets the new one only when it is told to', async () => {
  const ui = await startUi()
  const home = mkdtempSync(join(tmpdir(), 'vibehangar-old-'))
  try {
    const { url, vault } = await demo(ui)
    const now = (await (await fetch(`${url}/api/status`)).json() as { version: string }).version
    const program = join(home, 'cli.mjs')
    const newest = await (await fetch(`${url}/cli.mjs`)).text()
    writeFileSync(program, newest.replaceAll(now, '0.7.100'))
    const env = { PATH: process.env.PATH!, VIBEHANGAR_HOME: home, VIBEHANGAR_URL: url, VIBEHANGAR_TOKEN: await createToken(vault, 'Old', { write: true, secrets: 'use' }, null), BROWSER: 'none' }
    const run = (...args: string[]) => cli(args, env, '', program)
    const hint = `This program is 0.7.100, and your server has ${now}. Get the new one with: node `
    assert.equal((await run('--version')).out.trim(), '0.7.100')

    // To an AI tool it says so once a day, and next to an answer that is otherwise the same.
    const ask = async () => {
      const client = new Client({ name: 'test', version: '1' })
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [program, 'mcp'], env, cwd: home }))
      const said = [0, 1].map(async () => ((await client.callTool({ name: 'overview', arguments: {} })) as { content: { text: string }[] }).content.map((c) => c.text))
      return Promise.all(said).then(async (x) => (await client.close(), x.flat().filter((t) => t.includes(hint)).length))
    }
    assert.deepEqual([await ask(), await ask()], [1, 0])
    // When something is not there, that may be the reason.
    assert.match((await run('sync', 'fly', '--now')).err, /No connected account is called "fly"\. There is [^]*update/)
    assert.ok((await run('status')).err.includes(hint))
    assert.equal(readFileSync(program, 'utf8').includes('0.7.100'), true, 'nothing is replaced by itself')

    assert.match((await run('update')).out, new RegExp(`^Updated from 0\\.7\\.100 to ${now.replaceAll('.', '\\.')}\\.`))
    assert.equal(readFileSync(program, 'utf8'), newest)
    assert.match((await run('update')).out, /^This is the newest one/)
    assert.equal((await run('status')).err, '')
    assert.deepEqual(readdirSync(home).filter((f) => f.endsWith('.mjs')), ['cli.mjs'])
  } finally {
    rmSync(home, { recursive: true, force: true })
    await ui.stop()
  }
})
