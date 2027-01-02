import type { ReactNode } from 'react'
import { CodeBlock, Ext } from './ui.tsx'

/** Small Markdown subset rendered as React elements, so stored text can never become live HTML. */
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>)]+[^\s<>).,;:!?])/g
  let last = 0
  for (const m of s.matchAll(re)) {
    out.push(s.slice(last, m.index))
    const k = m.index
    if (m[1]) out.push(<code key={k} className="rounded bg-ink/6 px-1.5 py-0.5 font-mono text-[0.88em]">{m[1]}</code>)
    else if (m[2]) out.push(<strong key={k}>{m[2]}</strong>)
    else out.push(<Ext key={k} href={m[4] ?? m[5]}>{m[3] ?? m[5]}</Ext>)
    last = k + m[0].length
  }
  out.push(s.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  // The last two are line breaks as well, and "." in an expression stops at them.
  const lines = text.split(/\r\n?|[\n\u2028\u2029]/)
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]!
    const key = i
    const fence = /^\s*(```|~~~)/.exec(l)
    if (fence) {
      const body: string[] = []
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence[1]!); i++) body.push(lines[i]!)
      i++
      out.push(<CodeBlock key={key} code={body.join('\n')} />)
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(l)
    if (h) {
      out.push(<h3 key={key} className={cxHead(h[1]!.length)}>{inline(h[2]!)}</h3>)
      i++
      continue
    }
    const item = /^\s*([-*+]|\d+[.)])\s+/
    if (item.test(l)) {
      const ordered = /^\s*\d/.test(l)
      const items: string[] = []
      for (; i < lines.length && (item.test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && !/^\s*```/.test(lines[i]!))); i++)
        if (item.test(lines[i]!)) items.push(lines[i]!.replace(item, ''))
        else items[items.length - 1] += ` ${lines[i]!.trim()}`
      const List = ordered ? 'ol' : 'ul'
      out.push(
        <List key={key} start={ordered ? parseInt(l.trim()) : undefined} className={`space-y-1 pl-5 marker:text-ink3 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((t, n) => <li key={n}>{inline(t.replace(/^\[ \]\s/, '☐ ').replace(/^\[x\]\s/i, '☑ '))}</li>)}
        </List>,
      )
      continue
    }
    if (!l.trim()) {
      i++
      continue
    }
    const para: string[] = []
    // Takes one line whatever it is, so this always gets to the end.
    for (; i < lines.length && (!para.length || (lines[i]!.trim() && !/^(#{1,6}\s|\s*```|\s*~~~)/.test(lines[i]!) && !item.test(lines[i]!))); i++) para.push(lines[i]!)
    out.push(<p key={key}>{inline(para.join(' '))}</p>)
  }
  return <div className="max-w-[75ch] space-y-3 [overflow-wrap:anywhere]">{out}</div>
}
const cxHead = (n: number) => (n <= 2 ? 'pt-2 text-[1.1rem] font-semibold' : 'pt-1 font-semibold')
