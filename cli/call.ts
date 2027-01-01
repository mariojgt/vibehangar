import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { connect } from './config.ts'
import { createMcpServer } from './mcp.ts'

/** The same tools from the command line, for an AI that can run commands but has no MCP support. */
async function client(version: string): Promise<Client> {
  const [here, there] = InMemoryTransport.createLinkedPair()
  await createMcpServer(connect, version).connect(there)
  const c = new Client({ name: 'Command line', version })
  await c.connect(here)
  return c
}

export async function listTools(version: string, name?: string): Promise<string> {
  const { tools } = await (await client(version)).listTools()
  if (!name) return tools.map((t) => `${t.name}\n    ${t.description}`).join('\n')
  const t = tools.find((x) => x.name === name)
  if (!t) throw new Error(`No tool called "${name}". Run tools to see them all.`)
  return `${t.name}\n${t.description}\n\n${JSON.stringify(t.inputSchema, null, 2)}`
}

export async function callTool(version: string, name: string, json: string): Promise<{ text: string; failed: boolean }> {
  let args: Record<string, unknown>
  try {
    args = JSON.parse(json.trim() || '{}') as Record<string, unknown>
  } catch {
    throw new Error(`The input is not valid JSON. Example: call get_app '{"app": "my-app"}'`)
  }
  const r = (await (await client(version)).callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] }
  return { text: r.content.map((c) => c.text).join('\n'), failed: !!r.isError }
}
