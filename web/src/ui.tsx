import { Check, Copy, Eye, EyeOff, Loader2, X, type LucideIcon } from 'lucide-react'
import {
  Component, createContext, Fragment, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react'
import { endOfValue } from '../../shared/ends.ts'
import { safeUrl, type Secret } from '../../shared/model.ts'
import { openDialogs, toast, useToasts, type Open } from './store.ts'

/** A device without a mouse, so most likely not the computer that has the projects on it. */
export const onPhone = (): boolean => matchMedia('(hover: none) and (pointer: coarse)').matches
export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ')

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: 'primary' | 'plain' | 'quiet' | 'danger'; icon?: LucideIcon; busy?: boolean; small?: boolean }
/** A long name that goes on in the next line after a sign, and not in the middle of a word. */
export const Breaks = ({ children }: { children: string }) => children.split(/(?<=[_@/.-])(?=\w)/).map((x, i) => <Fragment key={i}>{i > 0 && <wbr />}{x}</Fragment>)

export function Button({ look = 'plain', icon: Icon, busy, small, className, children, disabled, ...p }: BtnProps) {
  const looks = {
    primary: 'bg-accent text-on-accent hover:bg-accent-hover',
    plain: 'bg-surface text-ink shadow-card hover:shadow-card-hover',
    quiet: 'text-ink2 hover:bg-ink/6 hover:text-ink',
    danger: 'bg-danger-soft text-danger hover:bg-danger hover:text-surface',
  }
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[scale,background-color,box-shadow,color] duration-150 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-50',
        small ? 'h-8 px-2.5 text-[0.87rem]' : 'h-10 px-3.5',
        Icon && children ? (small ? 'pl-2' : 'pl-3') : '',
        looks[look], className,
      )}
      {...p}
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : Icon && <Icon size={small ? 15 : 16} strokeWidth={2} />}
      {children}
    </button>
  )
}

export function LinkButton({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: string }) {
  return <Ext href={href} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-surface pr-3.5 pl-3 font-medium no-underline! shadow-card transition-shadow hover:shadow-card-hover"><Icon size={16} />{children}</Ext>
}
export function IconButton({ icon: Icon, label, className, size = 16, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; size?: number }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx('relative grid size-8 shrink-0 place-items-center rounded-lg text-ink3 transition-[scale,background-color,color] duration-150 after:absolute after:-inset-1 hover:bg-ink/6 hover:text-ink active:scale-[0.96] disabled:opacity-40', className)}
      {...p}
    >
      <Icon size={size} strokeWidth={2} />
    </button>
  )
}

const LabelId = createContext<string | undefined>(undefined)
export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string }) {
  const id = useId()
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 block text-[0.9rem] font-medium">{label}</label>
      <LabelId value={id}>{children}</LabelId>
      {error ? <p role="alert" className="mt-1.5 text-[0.87rem] text-danger">{error}</p> : hint && <p className="mt-1.5 text-[0.87rem] text-ink3">{hint}</p>}
    </div>
  )
}
const control = 'w-full rounded-lg bg-surface px-3 text-ink shadow-card transition-shadow placeholder:text-ink3/80 hover:shadow-card-hover focus:outline-2 focus:outline-offset-0 focus:outline-accent-ink dark:bg-sunken'
/** For what has to stay as it is typed, such as names and keys: a phone may not correct it, and no browser may send it away to check the spelling. */
export const LITERAL = { autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input id={useContext(LabelId)} {...LITERAL} className={cx(control, 'h-10', className)} {...p} />
}
/** The last day a key or a file works. What the value says about itself counts. */
export function LastDay({ value, onChange, from = '', className }: { value: string; onChange: (day: string) => void; from?: string; className?: string }) {
  const known = useMemo(() => endOfValue(from), [from])
  return (
    <Field label="Last day it works" className={className} hint={known ? 'Read from the value.' : 'If it has an end. You are told in time.'}>
      <Input type="date" value={known ?? value} disabled={!!known} onChange={(e) => onChange(e.target.value)} className="max-w-56" />
    </Field>
  )
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea id={useContext(LabelId)} spellCheck={false} className={cx(control, 'py-2.5 leading-relaxed', className)} {...p} />
}
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select id={useContext(LabelId)} className={cx(control, 'h-10 pr-8', className)} {...p}>{children}</select>
}
/** The field for a code, at sign-in and when this is set up. */
export const CodeInput = ({ value, onChange, autoFocus, optional }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; optional?: boolean }) => (
  <Input value={value} onChange={(e) => onChange(e.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" title="Six numbers" maxLength={7} required={!optional} autoFocus={autoFocus} placeholder="123 456" className="font-mono tracking-[0.12em]" />
)
export function PasswordInput(p: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <Input {...p} type={show ? 'text' : 'password'} className="pr-11" />
      <span className="absolute top-1 right-1"><IconButton icon={show ? EyeOff : Eye} label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)} /></span>
    </div>
  )
}
/** The moving part of a switch. */
export const Track = ({ on }: { on: boolean }) => (
  <span className={cx('flex h-[22px] w-9 shrink-0 items-center rounded-full p-[3px] transition-colors', on ? 'bg-accent' : 'bg-ink/20')}>
    <span className={cx('size-4 rounded-full bg-white shadow-sm transition-transform duration-200', on && 'translate-x-3.5')} />
  </span>
)
export function Toggle({ checked, onChange, label, labelHidden }: { checked: boolean; onChange: (v: boolean) => void; label: string; labelHidden?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex min-h-10 items-center gap-2.5 text-left font-medium">
      <Track on={checked} />
      {labelHidden ? <span className="sr-only">{label}</span> : label}
    </button>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; count?: number; icon?: ReactNode; /** The icon says it, and the name is there for the pointer and to be read out. */ short?: boolean }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-ink/6 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          title={o.short ? o.label : undefined}
          onClick={() => onChange(o.value)}
          className={cx('h-8 rounded-lg px-3 text-[0.9rem] font-medium whitespace-nowrap transition-[background-color,color,box-shadow]', value === o.value ? 'bg-surface text-ink shadow-card' : 'text-ink2 hover:text-ink')}
        >
          {o.icon && <span className={cx('inline-flex align-[-0.15em]', o.short ? 'mr-0.5' : 'mr-1.5')}>{o.icon}</span>}{o.short ? <span className="sr-only">{o.label}</span> : o.label}
          {o.count !== undefined && <>{' '}<span className="ml-0.5 font-normal text-ink2 tabular-nums">{o.count}</span></>}
        </button>
      ))}
    </div>
  )
}

/**
 * With `stay` nothing closes it, not even Escape: for what is shown only once, and for work that is going on.
 * With `typed` it asks before Escape, a click beside it or another page throws away what somebody typed.
 */
export function Dialog({ kind, open, onClose, stay, typed, title, children, footer, className }: { kind: 'sheet' | 'modal'; open: boolean; onClose: () => void; stay?: boolean; typed?: () => boolean; title: string; children: ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressedBackdrop = useRef(false)
  const [then, setThen] = useState<(() => void) | null>(null)
  const state = () => (stay ? 'stays' : typed?.() ? 'typed' : 'free')
  const leave = () => (state() === 'free' ? onClose() : state() === 'typed' && setThen(() => () => {}))
  const latest = useRef({ state, onClose })
  useEffect(() => void (latest.current = { state, onClose }))
  useEffect(() => {
    const d = ref.current!
    if (open && !d.open) {
      d.showModal()
      // Start in the first field. On a phone that would push up the keyboard, so there only the search does. A gallery is there to look at first.
      if (className === 'gallery') d.querySelector<HTMLElement>('[aria-pressed=true]')?.focus()
      else if (className === 'palette' || matchMedia('(pointer: fine)').matches) d.querySelector<HTMLElement>('input:not([type=checkbox], [type=radio], [disabled]), textarea:not([disabled]), select')?.focus()
      // Text alone can only be scrolled with the keyboard when it can be reached with it.
      const body = d.querySelector<HTMLElement>('.dialog-body')
      if (body && !body.querySelector('a[href], button, input, select, textarea, summary')) body.tabIndex = 0
    }
    if (!open && d.open) d.close()
    if (!open) return setThen(null)
    const me: Open = { state: () => latest.current.state(), ask: (next) => setThen(() => next), close: () => latest.current.onClose() }
    openDialogs.add(me)
    return () => void openDialogs.delete(me)
  }, [open])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={cx(kind, className)}
      onCancel={(e) => {
        // A question inside a form also reports here that it closed, and then the form has to stay.
        if (e.target !== e.currentTarget || state() === 'free') return
        e.preventDefault()
        leave()
      }}
      onClose={(e) => {
        if (e.target !== e.currentTarget || !open) return
        if (state() === 'free' || !ref.current?.isConnected) return onClose()
        // Browsers let a second Escape through.
        ref.current.showModal()
        leave()
      }}
      onPointerDown={(e) => (pressedBackdrop.current = e.target === ref.current)}
      onClick={(e) => pressedBackdrop.current && e.target === ref.current && leave()}
    >
      {open && (
        <div className={cx('flex flex-col', kind === 'sheet' || className === 'palette' ? 'h-full' : 'max-h-[calc(100dvh-24px)]')}>
          {/* The search has its field where others have a title. */}
          {className !== 'palette' && <header className="flex items-center justify-between gap-3 py-3.5 pr-3.5 pl-5">
            <h2 className="font-display text-[1.3rem] font-semibold tracking-[-0.01em]">{title}</h2>
            {!stay && <IconButton icon={X} label="Close" onClick={leave} />}
          </header>}
          {/* The padding keeps a field that Tab goes to out from under the bar with the buttons. */}
          <div className={cx('dialog-body min-h-0 flex-1', className === 'palette' ? 'flex flex-col' : 'scroll-pt-3 overflow-y-auto px-5 pt-1 pb-5 has-[.sticky]:scroll-pb-22')}>{children}</div>
          {footer && <footer className="flex items-center gap-2 border-t border-line px-5 py-3.5">{footer}</footer>}
        </div>
      )}
      {then && (
        <Dialog kind="modal" open onClose={() => setThen(null)} title="Discard what you typed?" footer={<><span className="flex-1" /><Button look="danger" onClick={() => (setThen(null), onClose(), setTimeout(then))}>Discard</Button><Button look="primary" onClick={() => setThen(null)}>Keep editing</Button></>}>
          <p className="text-ink2">It has not been saved yet.</p>
        </Dialog>
      )}
    </dialog>
  )
}

export function Toasts() {
  const toasts = useToasts()
  const ref = useRef<HTMLDivElement>(null)
  // Re-opening the popover lifts it above any dialog opened in the meantime.
  useEffect(() => {
    const el = ref.current!
    // Before iOS 17 there is no such layer, and even the question whether it is open fails.
    if (!el.showPopover) return
    if (el.matches(':popover-open')) el.hidePopover()
    if (toasts.length) el.showPopover()
  }, [toasts])
  return (
    <div aria-live="polite" popover="manual" ref={ref} className="pointer-events-none fixed inset-auto bottom-20 left-1/2 md:bottom-5 m-0 flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col items-center gap-2 overflow-visible bg-transparent p-0">
      {toasts.map((t) => (
        <div key={t.id} className={cx('rise pointer-events-auto flex items-center gap-3 rounded-xl px-4 py-2.5 font-medium shadow-pop', t.error ? 'bg-danger text-surface' : 'bg-ink text-surface')}>
          <span className="block">{t.text}</span>
          {t.undo && <button type="button" onClick={t.undo} className="-my-1 -mr-2 h-8 rounded-lg px-2.5 underline decoration-2 underline-offset-4 outline-offset-0 outline-surface! hover:bg-surface/15">Undo</button>}
        </div>
      ))}
    </div>
  )
}

export interface Item { label: string; icon?: LucideIcon; run: () => void; /** One of several, and whether it is this one. */ on?: boolean; off?: boolean; bad?: boolean }
/** A button with a list of things to do. Groups have a line between them, and a name when they need one. */
export function Menu({ label, icon, groups, className }: { label: string; icon: LucideIcon; groups: { name?: string; items: Item[] }[]; className?: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const items = () => [...list.current!.querySelectorAll('button')]
  // Each time, because what it belongs to can get another place while it is open.
  const shown = useRef(false)
  useLayoutEffect(() => {
    const first = open && !shown.current
    shown.current = open
    if (!open) return
    const el = list.current!
    const main = el.closest('main')
    const room = main?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
    el.removeAttribute('data-up')
    const at = el.getBoundingClientRect()
    // Where it will be, when it is on a card that is still on its way.
    let way = 0
    for (let n = el.parentElement; n && n !== main; n = n.parentElement) way += new DOMMatrixReadOnly(getComputedStyle(n).transform).m42
    // Above the button when it fits only there. Where it fits nowhere, the page goes along.
    if (at.bottom - way <= room.bottom - 8) return
    if (at.top - way - at.height - 52 > room.top + 72) el.toggleAttribute('data-up', true)
    else if (first) el.scrollIntoView({ block: 'nearest' })
  })
  useLayoutEffect(() => {
    if (!open) return
    items()[0]?.focus({ preventScroll: true })
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [open])
  const close = () => (setOpen(false), box.current?.querySelector('button')?.focus({ preventScroll: true }))
  const keys = (e: KeyboardEvent) => {
    if (!open) return
    const all = items()
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]
    if (to !== undefined) all[to]!.focus()
    else if (e.key === 'Escape') close()
    else if (e.key === 'Tab') return setOpen(false)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <span ref={box} className={cx('relative inline-flex', className)} onKeyDown={keys}>
      <IconButton icon={icon} label={label} size={18} aria-haspopup="menu" aria-expanded={open} className="size-10 text-ink2" onClick={() => (open ? close() : setOpen(true))} />
      {open && (
        <div ref={list} role="menu" aria-label={label} className="pop absolute top-full right-0 z-30 mt-1 w-max scroll-mb-4 min-w-52 rounded-xl bg-surface p-1.5 shadow-pop data-up:top-auto data-up:bottom-full data-up:mt-0 data-up:mb-1">
          {groups.map((g, i) => (
            <div key={i} role="group" aria-label={g.name} className={i ? 'mt-1.5 border-t border-line pt-1.5' : undefined}>
              {g.name && <span aria-hidden className="block px-2.5 pt-0.5 pb-1 text-[0.87rem] text-ink2">{g.name}</span>}
              {g.items.map(({ label, icon: Icon, run, on, off, bad }) => (
                <button key={label} type="button" role={on === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={on} aria-disabled={off || undefined} tabIndex={-1} onClick={() => { if (!off) (close(), run()) }}
                  className={cx('flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left font-medium outline-offset-0 max-md:min-h-11', off ? 'text-ink3' : bad ? 'text-danger hover:bg-danger-soft focus:bg-danger-soft' : 'hover:bg-ink/6 focus:bg-ink/6')}>
                  {Icon && <Icon aria-hidden size={17} className="shrink-0" />}<span className="flex-1">{label}</span>{on && <Check aria-hidden size={17} className="text-accent-ink" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </span>
  )
}

/** For a button that saves: one thing at a time, so a second click while it is busy does nothing. */
export function useBusy() {
  const [busy, setBusy] = useState(false)
  const going = useRef(false)
  const run = async (f: () => Promise<unknown>) => {
    if (going.current) return
    going.current = true
    setBusy(true)
    try {
      await f()
    } finally {
      going.current = false
      setBusy(false)
    }
  }
  return [busy, run] as const
}

const SHOW_FOR = 2 * 60000
/** Secret values on the screen. Each one hides again by itself, in case the page is left open. */
export function useShown() {
  const [shown, setShown] = useState<Map<string, string>>(new Map())
  const since = useRef(new Map<string, number>())
  useEffect(() => {
    const now = Date.now()
    for (const id of since.current.keys()) if (!shown.has(id)) since.current.delete(id)
    for (const id of shown.keys()) if (!since.current.has(id)) since.current.set(id, now)
    if (!shown.size) return
    const over = (id: string) => (since.current.get(id) ?? 0) + SHOW_FOR <= Date.now() + 500
    const t = setTimeout(() => setShown((m) => new Map([...m].filter(([id]) => !over(id)))), Math.min(...since.current.values()) + SHOW_FOR - now)
    return () => clearTimeout(t)
  }, [shown])
  return [shown, setShown] as const
}

export async function copy(text: string, what = 'Copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast(what)
  } catch {
    toast('The browser blocked copying. Select the text and copy it yourself.', true)
  }
}
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="relative grid size-8 shrink-0 place-items-center rounded-lg text-ink3 transition-[scale,background-color,color] hover:bg-ink/6 hover:text-ink active:scale-[0.96]"
      onClick={() => void copy(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1400)))}
    >
      <Copy size={15} className={cx('absolute transition-[opacity,scale,filter] duration-200', done && 'scale-25 opacity-0 blur-[4px]')} />
      <Check size={16} className={cx('absolute text-accent-ink transition-[opacity,scale,filter] duration-200', !done && 'scale-25 opacity-0 blur-[4px]')} />
    </button>
  )
}
export function CodeBlock({ code, label, wrap }: { code: string; label?: string; wrap?: boolean }) {
  return (
    <div className="relative rounded-xl bg-sunken shadow-card">
      <pre {...(!wrap && { tabIndex: 0, role: 'region', 'aria-label': 'Code' })} className={cx('mr-11 py-3 pl-3.5 font-mono text-[0.84rem] leading-relaxed', wrap ? 'break-words whitespace-pre-wrap' : 'overflow-x-auto')}><code>{code}</code></pre>
      <div className="absolute top-1.5 right-1.5"><CopyButton text={code} label={label ?? 'Copy'} /></div>
    </div>
  )
}

/** With `fill` the content gets all the height there is, for a card that is as high as the one beside it. */
export function Card({ id, title, action, children, className, flush, fill }: { id?: string; title?: string; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean; fill?: boolean }) {
  return (
    <section id={id} className={cx('min-w-0 rounded-2xl bg-surface shadow-card', fill && 'flex flex-col', className)}>
      {title && (
        <header className="flex min-h-13 items-center justify-between gap-3 pt-2 pr-3 pl-5">
          <h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]">{title}</h2>
          {action}
        </header>
      )}
      <div className={cx(flush ? (title ? 'pb-2' : 'overflow-hidden rounded-2xl') : title ? 'px-5 pt-1 pb-5' : 'p-5', fill && 'flex min-h-0 flex-1 flex-col')}>{children}</div>
    </section>
  )
}
/** `bay` is for a whole page with nothing on it yet: a free place in the hangar. */
export function Empty({ title, children, action, bay }: { title: string; children?: ReactNode; action?: ReactNode; bay?: boolean }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {bay && <svg aria-hidden width="112" height="76" viewBox="0 0 112 76" fill="none" strokeLinecap="round" className="mb-4"><path d="M20 66V44a36 36 0 0 1 72 0v22" className="stroke-ink/12" strokeWidth="9" /><path d="M38 66V44a18 18 0 0 1 36 0v22" className="stroke-ink/12" strokeWidth="9" /><path d="M4 73h104" className="stroke-accent" strokeWidth="4" strokeDasharray="12 9" /></svg>}
      <p className="font-display text-[1.25rem] font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-[46ch] text-ink2">{children}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}
export function Page({ title, sub, actions, children }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[1240px] px-5 pt-8 pb-16 sm:px-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="font-display text-[2.2rem] leading-[1.1] font-semibold tracking-[-0.025em]">{title}</h1>
          {sub && <p className="mt-1 max-w-[70ch] text-ink2">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className="rise space-y-5">{children}</div>
    </div>
  )
}
/** Its service was asked, and does not know the key any more. */
export const Refused = ({ s }: { s: Secret }) => <Tag tone="bad">No longer works, asked {ago(s.checkedAt!)}</Tag>
export function Tag({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'good' | 'warn' | 'bad' }) {
  const tones = { plain: 'bg-ink/6 text-ink2', good: 'bg-good-soft text-good', warn: 'bg-warn-soft text-warn', bad: 'bg-danger-soft text-danger' }
  return <span className={cx('inline-flex h-6 items-center rounded-md px-2 font-sans text-[0.83rem] font-medium tracking-normal whitespace-nowrap', tones[tone])}>{children}</span>
}
export function Ext({ href, children, className }: { href?: string; children: ReactNode; className?: string }) {
  const url = safeUrl(href)
  return url ? <a href={url} target="_blank" rel="noreferrer noopener" className={cx('underline decoration-ink/25 underline-offset-3 transition-colors hover:decoration-accent', className)}>{children}</a> : <span className={className}>{children}</span>
}

/** Asks inside the page; browser confirm() boxes block automation and look foreign. */
export function ConfirmButton({ label, question, onConfirm, small, icon, className }: { label: string; question: string; onConfirm: () => void; small?: boolean; icon?: LucideIcon; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button look="quiet" small={small} icon={icon} className={cx('text-danger hover:text-danger', className)} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog kind="modal" open={open} onClose={() => setOpen(false)} title={`${label}?`} footer={<><span className="flex-1" /><Button look="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button look="danger" onClick={() => (setOpen(false), onConfirm())}>{label}</Button></>}>
        <p className="text-ink2">{question}</p>
      </Dialog>
    </>
  )
}

export function ago(t: number): string {
  const s = (Date.now() - t) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`
  return new Date(t).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' })
}
export function download(name: string, data: BlobPart | BlobPart[], type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob(Array.isArray(data) ? data : [data], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

/** Shows what went wrong in place of what broke. Around one page, the rest of the app stays usable. */
export class Crash extends Component<{ children: ReactNode; page?: string }, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  override componentDidUpdate(before: { page?: string }) {
    if (this.state.error && before.page !== this.props.page) this.setState({ error: null })
  }
  override render() {
    if (!this.state.error) return this.props.children
    const inside = this.props.page !== undefined
    return (
      <div role="alert" className="mx-auto max-w-[460px] px-5 pt-[20vh]">
        <h1 className="font-display text-[2.2rem] leading-[1.1] font-semibold tracking-[-0.025em]">This page stopped working</h1>
        <p className="mt-2 mb-5 text-ink2">{inside ? 'Your data is safe, and the other pages still work.' : 'Your data is safe on the server. Reload and unlock again to continue.'} The browser reported: {this.state.error.message}</p>
        <Button look="primary" onClick={() => (inside ? this.setState({ error: null }) : location.reload())}>{inside ? 'Try again' : 'Reload'}</Button>
      </div>
    )
  }
}
