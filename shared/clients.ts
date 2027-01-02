/** Every AI tool Vibehangar knows how to connect to. Used by `connect` on the command line and by the web app. */
export interface Launch {
  command: string
  args: string[]
}
type Json = Record<string, unknown>

export interface AiClient {
  id: string
  name: string
  /** What the tool calls itself when it connects, so the log can name it. */
  says: RegExp
  /** Its settings file, from the home folder. `win` is from AppData when it starts with "Roaming". The first that exists is used. */
  files?: { mac: string[]; linux?: string[]; win?: string[] }
  /** Overrides the folder of the settings file, as the tool itself does. */
  homeEnv?: { name: string; file: string }
  format: 'json' | 'toml' | 'yaml' | 'command'
  /** Where the entry goes in a JSON file, and what it looks like. */
  at?: string[]
  entry?: (l: Launch) => Json
  /** How to finish, or how to do it by hand. */
  then: string
}

const plain = (l: Launch): Json => ({ command: l.command, args: l.args })
const SERVERS = ['mcpServers']

export const CLIENTS: AiClient[] = [
  { id: 'claude-code', name: 'Claude Code', says: /claude-?code/i, format: 'command', then: 'Start a new session and type /mcp to check.' },
  {
    id: 'claude-desktop', name: 'Claude Desktop', says: /^claude(-ai|-desktop)?$/i, format: 'json', at: SERVERS, entry: plain,
    files: { mac: ['Library/Application Support/Claude/claude_desktop_config.json'], linux: ['.config/Claude/claude_desktop_config.json'], win: ['Roaming/Claude/claude_desktop_config.json'] },
    then: 'Quit Claude Desktop and open it again.',
  },
  {
    id: 'codex', name: 'Codex and the ChatGPT desktop app', says: /codex/i, format: 'toml', files: { mac: ['.codex/config.toml'] }, homeEnv: { name: 'CODEX_HOME', file: 'config.toml' },
    then: 'Start a new session and type /mcp to check.',
  },
  { id: 'cursor', name: 'Cursor', says: /cursor/i, format: 'json', at: SERVERS, entry: plain, files: { mac: ['.cursor/mcp.json'] }, then: 'Turn it on in Cursor under Customize if it asks.' },
  {
    id: 'copilot', name: 'GitHub Copilot and VS Code', says: /copilot|visual studio code|vscode/i, format: 'json', at: SERVERS, files: { mac: ['.copilot/mcp-config.json'] }, homeEnv: { name: 'COPILOT_HOME', file: 'mcp-config.json' },
    entry: (l) => ({ type: 'local', ...plain(l), env: {}, tools: ['*'] }), then: 'Copilot CLI and the Copilot agent in VS Code both read this file. Start a new session.',
  },
  { id: 'gemini', name: 'Gemini CLI', says: /gemini/i, format: 'json', at: SERVERS, entry: plain, files: { mac: ['.gemini/settings.json'] }, then: 'Start a new session and type /mcp to check.' },
  { id: 'grok', name: 'Grok Build', says: /grok/i, format: 'toml', files: { mac: ['.grok/config.toml'] }, then: 'Start a new session.' },
  {
    id: 'opencode', name: 'OpenCode', says: /opencode/i, format: 'json', at: ['mcp', 'servers'], files: { mac: ['.config/opencode/opencode.json', '.config/opencode/opencode.jsonc'] },
    entry: (l) => ({ type: 'local', command: [l.command, ...l.args] }), then: 'Needs OpenCode 2 or newer. Start a new session.',
  },
  { id: 'devin', name: 'Devin Desktop (Windsurf)', says: /devin|windsurf|codeium/i, format: 'json', at: SERVERS, entry: plain, files: { mac: ['.config/devin/mcp_config.json'], win: ['Roaming/devin/mcp_config.json'] }, then: 'Start a new session.' },
  { id: 'kiro', name: 'Kiro', says: /kiro/i, format: 'json', at: SERVERS, entry: plain, files: { mac: ['.kiro/settings/mcp.json'] }, then: 'Kiro picks it up when the file changes.' },
  { id: 'cline', name: 'Cline', says: /cline/i, format: 'json', at: SERVERS, entry: plain, files: { mac: ['.cline/data/settings/cline_mcp_settings.json'] }, then: 'In the editor extension, open MCP Servers, Configure, and paste the same text there.' },
  { id: 'zed', name: 'Zed', says: /zed/i, format: 'json', at: ['context_servers'], entry: (l) => ({ ...plain(l), env: {} }), files: { mac: ['.config/zed/settings.json'], win: ['Roaming/Zed/settings.json'] }, then: 'A green dot under Settings, AI, MCP Servers means it works.' },
  { id: 'goose', name: 'Goose', says: /goose/i, format: 'yaml', then: 'Add this under extensions in ~/.config/goose/config.yaml, then start a new session.' },
  { id: 'jetbrains', name: 'JetBrains AI Assistant', says: /jetbrains|intellij/i, format: 'json', at: SERVERS, entry: plain, then: 'Open Settings, Tools, AI Assistant, Model Context Protocol, click Add and paste this.' },
  { id: 'lm-studio', name: 'LM Studio (local models)', says: /lm-?studio/i, format: 'json', at: SERVERS, entry: plain, then: 'Open the Program tab, click Install, Edit mcp.json, and paste this. Pick a model that can use tools.' },
  { id: 'other', name: 'Any other tool', says: /$^/, format: 'json', at: SERVERS, entry: plain, then: 'Most tools with MCP support accept this. Paste it into their MCP settings.' },
]
export const findClient = (q: string): AiClient | undefined => {
  const t = q.toLowerCase().trim()
  const alias: Record<string, string> = { claude: 'claude-code', chatgpt: 'codex', openai: 'codex', vscode: 'copilot', 'vs-code': 'copilot', github: 'copilot', windsurf: 'devin', lmstudio: 'lm-studio', webstorm: 'jetbrains', intellij: 'jetbrains' }
  return CLIENTS.find((c) => c.id === (alias[t] ?? t))
}

const KEY = 'vibehangar'
/** The name from before the app was renamed. Connecting again replaces it, so a tool never has both. */
export const OLD_KEY = 'app-tracker'
/** Whether a settings file already has this server, and not just a path with the same word. */
export const isIn = (text: string) => new RegExp(`"${KEY}"\\s*:|^\\[mcp_servers\\.(?:${KEY}|"${KEY}")\\]`, 'm').test(text)
const nest = (path: string[], value: unknown): Json => path.reduceRight<unknown>((v, k) => ({ [k]: v }), value) as Json
const word = (s: string) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)
const toml = (l: Launch) => `[mcp_servers.${KEY}]\ncommand = ${JSON.stringify(l.command)}\nargs = [${l.args.map((a) => JSON.stringify(a)).join(', ')}]\n`

/** What to paste when doing it by hand. */
export function snippet(c: AiClient, l: Launch): string {
  if (c.format === 'command') return `claude mcp add --scope user ${KEY} -- ${[l.command, ...l.args].map(word).join(' ')}`
  if (c.format === 'toml') return toml(l)
  if (c.format === 'yaml') return `extensions:\n  ${KEY}:\n    name: Vibehangar\n    type: stdio\n    cmd: ${JSON.stringify(l.command)}\n    args: ${JSON.stringify(l.args)}\n    enabled: true\n    timeout: 300\n`
  return JSON.stringify(nest([...c.at!, KEY], c.entry!(l)), null, 2)
}

/** Adds Vibehangar to the text of a settings file and keeps the rest. Null when the file cannot be changed safely, such as JSON with comments. */
export function addTo(c: AiClient, text: string, l: Launch): string | null {
  if (c.format === 'toml') {
    if (!isIn(text)) text = text.replace(new RegExp(`^\\[mcp_servers\\.(?:${OLD_KEY}|"${OLD_KEY}")(?=[.\\]])`, 'gm'), `[mcp_servers.${KEY}`)
    const mine = new RegExp(`^\\[mcp_servers\\.(?:${KEY}|"${KEY}")\\][^\\S\\n]*\\n(?:(?!\\[).*(?:\\n|$))*`, 'm')
    if (mine.test(text)) return text.replace(mine, (old) => toml(l) + (/\n\s*\n$/.test(old) ? '\n' : ''))
    // Written inline, or as dotted keys: adding a table would break the file.
    if (/^\s*mcp_servers\s*[.=]/m.test(text)) return null
    return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${toml(l)}`
  }
  if (c.format !== 'json') return null
  let root: unknown
  try {
    root = text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : {}
  } catch {
    return null
  }
  const isObject = (x: unknown): x is Json => !!x && typeof x === 'object' && !Array.isArray(x)
  if (!isObject(root)) return null
  let at = root
  for (const k of c.at!) {
    if (at[k] === undefined) at[k] = {}
    const next = at[k]
    if (!isObject(next)) return null
    at = next
  }
  delete at[OLD_KEY]
  at[KEY] = c.entry!(l)
  return JSON.stringify(root, null, /\n([ \t]+)"/.exec(text)?.[1] ?? 2) + '\n'
}

/** Short enough to show next to other words. */
export const shortName = (c: AiClient): string => c.name.replace(/ (and|\().*$/, '')
/** Which tool it is, from what it says when it connects. */
export const whoIs = (said?: { name: string }): AiClient | undefined => said && CLIENTS.find((c) => c.says.test(said.name))
/** The name to show in the log for what a tool says it is, e.g. "codex-mcp-client" is Codex. */
export function clientLabel(said?: { name: string; title?: string }): string | undefined {
  if (!said) return undefined
  const known = whoIs(said)
  return (known ? shortName(known) : (said.title || said.name)).replace(/[^\w .-]/g, '').trim().slice(0, 40) || undefined
}
