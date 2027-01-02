import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CATEGORY_LABEL } from '../../shared/model.ts'
import { findProvider, type Provider, PROVIDER, PROVIDERS } from '../../shared/providers.ts'
import { ProviderIcon } from './icons.tsx'
import { cx, Input } from './ui.tsx'

/** Shown before anything is typed. */
const OFTEN = ['vercel', 'supabase', 'stripe', 'openai', 'anthropic', 'github', 'cloudflare', 'cursor', 'lovable', 'resend', 'firebase', 'netlify', 'railway', 'google-play', 'apple-developer', 'posthog', 'sentry', 'figma'].flatMap((id) => PROVIDER.get(id) ?? [])

/** Names that start with it come first, then words in them, then any part, then everything of that category. */
export function suggest(text: string, max = 40): Provider[] {
  const q = text.trim().toLowerCase()
  if (!q) return OFTEN
  const rank = (p: Provider): number => {
    const name = p.name.toLowerCase()
    return name.startsWith(q) ? 0 : name.includes(` ${q}`) ? 1 : name.includes(q) || p.id.includes(q.replace(/[\s.]+/g, '-')) ? 2 : q.length > 2 && CATEGORY_LABEL[p.category].toLowerCase().includes(q) ? 3 : 9
  }
  return PROVIDERS.map((p) => ({ p, r: rank(p) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || a.p.name.localeCompare(b.p.name)).slice(0, max).map((x) => x.p)
}

/** A service by name, with its logo. Any other name may be typed too. */
export function ProviderInput({ value, onChange, autoFocus }: { value: string; onChange: (name: string, p?: Provider) => void; autoFocus?: boolean }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const [typed, setTyped] = useState(false)
  // What was chosen before does not narrow the list down to itself.
  const all = useMemo(() => suggest(typed ? value : ''), [typed, value])
  const shown = open && all.length > 0
  useEffect(() => {
    void list.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [at])
  const pick = (p: Provider) => (onChange(p.name, p), setOpen(false), setTyped(false))
  return (
    <span className="relative block">
      <Input
        value={value} required autoFocus={autoFocus} placeholder="Stripe, Supabase, Cursor…" autoComplete="off"
        role="combobox" aria-expanded={shown} aria-controls={shown ? id : undefined} aria-autocomplete="list" aria-activedescendant={shown && at >= 0 ? `${id}-${at}` : undefined}
        onClick={() => !open && (setOpen(true), setTyped(false), setAt(-1))}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          const text = e.target.value
          const p = findProvider(text)
          onChange(text, p)
          setTyped(true)
          // Cloudflare is a service, and the beginning of two others.
          setOpen(!p || suggest(text).some((x) => x !== p && x.name.toLowerCase().startsWith(text.trim().toLowerCase())))
          setAt(text.trim() ? 0 : -1)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!shown) return (setOpen(true), setAt(0))
            setAt(Math.max(0, Math.min(at + (e.key === 'ArrowDown' ? 1 : -1), all.length - 1)))
          } else if (e.key === 'Enter' && shown && all[at]) (e.preventDefault(), pick(all[at]))
          // Only the list, not the form around it.
          else if (e.key === 'Escape' && shown) (e.preventDefault(), e.stopPropagation(), setOpen(false))
        }}
      />
      {shown && (
        <ul ref={list} id={id} role="listbox" aria-label="Services" className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-72 overflow-y-auto rounded-xl bg-surface p-1.5 shadow-pop">
          {all.map((p, i) => (
            // The field keeps the focus, or the list would close before the click arrives.
            <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={cx('flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2', i === at && 'bg-ink/6')}>
              <ProviderIcon id={p.id} size={26} /><span className="min-w-0 flex-1 truncate font-medium">{p.name}</span><span className="shrink-0 text-[0.87rem] text-ink2">{CATEGORY_LABEL[p.category]}</span>
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}
