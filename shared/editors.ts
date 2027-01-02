/** Programs that open a folder when somebody follows a link of theirs, on the computer that has the folder. */
export const EDITORS = { vscode: 'VS Code', cursor: 'Cursor', windsurf: 'Windsurf', claude: 'Claude Code' } as const
export type Editor = keyof typeof EDITORS

/**
 * The link that opens a folder. Nothing for a path that is not a plain, full one on this computer: a path that starts
 * with two slashes names another computer, and Windows would try to sign in there. An AI tool may have saved the path.
 */
export function openLink(editor: Editor, path: string): string | undefined {
  const p = path.replaceAll('\\', '/')
  if (!/^(\/(?!\/)|[a-z]:\/(?!\/))/i.test(p) || p.split('/').includes('..') || /[\p{Cc}\p{Cf}]/u.test(p)) return undefined
  if (editor === 'claude') return `claude-cli://open?cwd=${encodeURIComponent(path)}`
  const at = p.replace(/\/*$/, '/').split('/').map((x) => encodeURIComponent(x).replace(/^([a-z])%3A$/i, '$1:')).join('/')
  return `${editor}://file${at.startsWith('/') ? '' : '/'}${at}`
}
