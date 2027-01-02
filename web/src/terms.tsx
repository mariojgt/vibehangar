import { useEffect, type ReactNode } from 'react'
import { HELP } from '../../shared/help.ts'
import { anchor, inline, type LegalDoc, TERMS_VERSION } from '../../shared/legal.ts'
import { act, BASE, FRONT, useVaultOrNull } from './store.ts'
import { Button } from './ui.tsx'

const LINK = 'font-medium text-ink underline decoration-ink/30 underline-offset-3 hover:decoration-ink'
const Text = ({ children }: { children: string }) =>
  inline(children).map((t, i) => {
    if (t.kind === 'bold') return <b key={i} className="font-semibold text-ink">{t.text}</b>
    if (t.kind === 'code') return <code key={i}>{t.text}</code>
    if (t.kind === 'link') return <a key={i} href={t.href} target="_blank" rel="noreferrer" className={LINK}>{t.text}</a>
    return t.text
  })

export function Legal({ doc }: { doc: LegalDoc }) {
  return (
    <div className="max-w-[68ch] space-y-7">
      <p className="text-[1.1rem] leading-relaxed">{doc.lead}</p>
      <Sections doc={doc} />
      {doc.version && <p className="text-[0.9rem] text-ink2">Version of {day(doc.version)}.</p>}
    </div>
  )
}
const Sections = ({ doc }: { doc: LegalDoc }) =>
  doc.sections.map(([title, body]) => (
    <section key={title} id={anchor(title)} className="scroll-mt-6">
      <h2 className="mb-2 text-[1.15rem] font-semibold">{title}</h2>
      <div className="space-y-3 leading-relaxed text-ink2">
        {body.map((b, i) => (typeof b === 'string' ? <p key={i}><Text>{b}</Text></p> : <ul key={i} className="list-disc space-y-2 pl-5">{b.map((x) => <li key={x}><Text>{x}</Text></li>)}</ul>))}
      </div>
    </section>
  ))

/** The topics next to the answers. An address such as #/help/make-a-backup goes straight to one. */
export function Help({ at }: { at?: string }) {
  useEffect(() => void (at && document.getElementById(at)?.scrollIntoView()), [at])
  return (
    <div className="gap-12 lg:flex lg:flex-row-reverse lg:justify-end">
      <nav aria-label="Topics" className="mb-9 lg:w-64 lg:shrink-0">
        <ul className="gap-x-6 sm:max-lg:columns-2 lg:sticky lg:top-8">{HELP.sections.map(([t]) => <li key={t} className="break-inside-avoid"><a href={`#/help/${anchor(t)}`} aria-current={at === anchor(t) ? 'true' : undefined} className="block rounded-lg py-1.5 text-ink2 underline-offset-3 hover:text-ink hover:underline aria-[current]:font-medium aria-[current]:text-ink">{t}</a></li>)}</ul>
      </nav>
      <div className="max-w-[68ch] min-w-0 flex-1 space-y-9"><Sections doc={HELP} /></div>
    </div>
  )
}
const day = (version: string) => new Date(version).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' })

/** In a new tab while someone is filling in a form, so nothing they typed is lost. */
export const TermsLink = ({ children = 'Terms', newTab, to = 'terms' }: { children?: ReactNode; newTab?: boolean; to?: 'terms' | 'privacy' | 'help' }) => <a href={`#/${to}`} {...(newTab && { target: '_blank', rel: 'noopener' })} className={LINK}>{children}</a>

/** True on a server that somebody runs for others. On your own, there is nobody else a privacy policy could be about. */
export const isShared = (hosted = false) => hosted || BASE !== FRONT

/** Shown until the owner accepts the current version. */
export function NewTerms() {
  const v = useVaultOrNull()
  if (!v || v.terms === TERMS_VERSION) return null
  const accept = () => void act(async (x) => {
    await x.api.json('POST', '/terms', { version: TERMS_VERSION })
    x.terms = TERMS_VERSION
  }, 'Thank you')
  return (
    <div role="region" aria-label="New terms" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-5 py-2.5 md:px-8">
      <p className="min-w-0 flex-1 basis-60">The terms changed on {day(TERMS_VERSION)}. <TermsLink>Read the terms</TermsLink>{isShared() && <> and the <TermsLink to="privacy">privacy policy</TermsLink></>}.</p>
      <Button small onClick={accept}>I accept the terms</Button>
    </div>
  )
}
