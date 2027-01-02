import { HELP } from '../shared/help.ts'
import { anchor, inline, type LegalDoc, PRIVACY, TERMS } from '../shared/legal.ts'
import { SECURITY } from './security-page.ts'

/** The terms, the privacy policy, the security page and the help as public pages. The app shows the same texts, from shared/. */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const text = (s: string) =>
  inline(s).map((t) => (t.kind === 'link' ? `<a href="${esc(t.href)}">${esc(t.text)}</a>` : t.kind === 'bold' ? `<b>${esc(t.text)}</b>` : t.kind === 'code' ? `<code>${esc(t.text)}</code>` : esc(t.text))).join('')

function main(doc: LegalDoc): string {
  const date = doc.version && new Date(doc.version).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
  return `<main class="top">
    <h1>${esc(doc.title)}</h1>
    <p>${text(doc.lead)}</p>
  </main>
</div>

<section class="light legal"><div class="wrap">
  <nav aria-label="On this page"><h2>On this page</h2><ul>${doc.sections.map(([t]) => `<li><a href="#${anchor(t)}">${esc(t)}</a></li>`).join('')}</ul></nav>
  <div>
${doc.sections.map(([t, body]) => `    <h2 id="${anchor(t)}">${esc(t)}</h2>\n${body.map((b) => (typeof b === 'string' ? `    <p>${text(b)}</p>` : `    <ul>${b.map((x) => `<li>${text(x)}</li>`).join('')}</ul>`)).join('\n')}`).join('\n')}
${date ? `    <p class="dust note">Version of ${date}.</p>\n` : ''}  </div>
</div></section>`
}

const PAGES: [path: string, doc: LegalDoc, description: string, title?: string][] = [
  ['terms', TERMS, 'The terms of service of Vibehangar: what is encrypted, what you are responsible for, and what you can expect from the online version.'],
  ['privacy', PRIVACY, 'What vibehangar.com knows about you, why, for how long, and who helps run it. No cookies, no analytics, and your vault is encrypted before we get it.'],
  ['help', HELP, 'How to get your projects, keys and AI tools into Vibehangar, replace a key that got out, make a backup, and what to do when you forget your password.', 'Help with Vibehangar: keys, backups and AI tools'],
  ['security', SECURITY, 'How Vibehangar protects the keys of your apps, what it cannot protect you from, and how to check that the site runs the code on GitHub.'],
]

/** Takes the head, menu and footer from an existing page, so there is one place to change them. */
export function legalPages(from: string): { file: string; html: string }[] {
  const part = (re: RegExp) => {
    const m = re.exec(from)
    if (!m) throw new Error(`site/how-it-works.html has changed: ${re} is not in it.`)
    return m[0]
  }
  const head = part(/<!doctype html>[\s\S]*?(?=<script type="application\/ld\+json">)/)
  const title = part(/(?<=<title>)[^<]+/)
  const description = part(/(?<=<meta name="description" content=")[^"]+/)
  const header = part(/<header>[\s\S]*?<\/header>/).replace(' aria-current="page"', '')
  const footer = part(/<div class="wrap"><footer>[\s\S]*$/)
  return PAGES.map(([path, doc, about, name = `${doc.title} of Vibehangar`]) => ({
    file: `${path}.html`,
    html: `${head.replaceAll(title, name).replaceAll(description, esc(about)).replaceAll('vibehangar.com/how-it-works', `vibehangar.com/${path}`).replaceAll('/og/how-it-works.png', '/og/home.png').replace(/(?<=og:image:alt" content=")[^"]+/, 'Vibehangar. Every app you&#39;ve built, parked in one place.')}</head>
<body>
<div class="wrap">
  ${header}
  ${main(doc)}
${footer}`,
  }))
}
