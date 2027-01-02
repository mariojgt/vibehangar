import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { cli } from '../helpers.ts'
import { demo, open, startUi, unlock } from './browser.ts'

test('a token made in the page connects the downloaded program, and the open page shows what the AI changes', async () => {
  const ui = await startUi()
  const home = mkdtempSync(join(tmpdir(), 'vibehangar-home-'))
  try {
    const { url } = await demo(ui)
    const p = await ui.page()
    await unlock(p, url)
    await open(p, '/connect')
    await p.getByRole('button', { name: 'Create token' }).click()
    const token = (await p.getByRole('dialog').locator('code').last().innerText()).trim()
    await p.getByRole('button', { name: 'Done' }).click()

    // The single file the server hands out, run from an empty folder: it must need nothing else.
    const program = join(home, 'cli.mjs')
    writeFileSync(program, Buffer.from(await (await fetch(`${url}/cli.mjs`)).arrayBuffer()))
    const env = { PATH: process.env.PATH!, VIBEHANGAR_HOME: home }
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
