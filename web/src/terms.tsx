import type { ReactNode } from 'react'
import { inline, type LegalDoc, TERMS_VERSION } from '../../shared/legal.ts'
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
      {doc.sections.map(([title, body]) => (
        <section key={title}>
          <h2 className="mb-2 text-[1.15rem] font-semibold">{title}</h2>
          <div className="space-y-3 leading-relaxed text-ink2">
            {body.map((b, i) => (typeof b === 'string' ? <p key={i}><Text>{b}</Text></p> : <ul key={i} className="list-disc space-y-2 pl-5">{b.map((x) => <li key={x}><Text>{x}</Text></li>)}</ul>))}
          </div>
        </section>
      ))}
      <p className="text-[0.9rem] text-ink2">Version of {day(doc.version)}.</p>
    </div>
  )
}
const day = (version: string) => new Date(version).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' })

/** In a new tab while someone is filling in a form, so nothing they typed is lost. */
export const TermsLink = ({ children = 'Terms', newTab, to = 'terms' }: { children?: ReactNode; newTab?: boolean; to?: 'terms' | 'privacy' }) => <a href={`#/${to}`} {...(newTab && { target: '_blank', rel: 'noopener' })} className={LINK}>{children}</a>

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
