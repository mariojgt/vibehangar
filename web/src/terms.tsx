import type { ReactNode } from 'react'

/** Goes up when the text changes in a way people should know about. It is saved with the vault when someone accepts. */
export const TERMS_VERSION = '2027-01-01'

/** Every claim about encryption here has to stay true: see docs/SECURITY.md. */
const TERMS: [title: string, body: ReactNode][] = [
  ['What is encrypted', <>
    <p>Your keys, variables, files, app names, domains, costs, notes and tasks are encrypted on your own device before they are saved. The database only holds the encrypted version (AES-256-GCM). Your master password and recovery key are never sent to us, so we cannot read your keys, and we cannot get them back for you.</p>
    <p>Some details are not encrypted, because the server needs them: the name of the vault, the names of your AI tokens, which AI tool used them, your email address if you signed up with one, how many items there are and how big they are, the dates in the activity log, and for a short time the network address of a device that entered a wrong password. To send you a code when you sign up or sign in, your email address goes to an email service.</p>
  </>],
  ['What you are responsible for', <ul>
    <li><b>Your password and recovery key.</b> If you lose both, nobody can open the vault.</li>
    <li><b>Your backups.</b> Keep your own copy of anything you cannot replace, such as the signing key of a phone app.</li>
    <li><b>Who you let in.</b> An AI tool or person with access can read, change, share or delete what you allow them to.</li>
    <li><b>Your devices.</b> A <code>.env</code> file written to your disk is a normal file that anyone with access to the computer can read.</li>
    <li><b>Your keys.</b> If one may have leaked, replace it at the service it belongs to right away.</li>
    <li><b>What you store.</b> Only store what you are allowed to, and follow the rules of the services you connect.</li>
  </ul>],
  ['No guarantee', <p>We work hard to keep Vibehangar safe, but no software is perfectly secure, and it has not had an independent security audit. It is provided “as is” and “as available”, without any warranty. Costs, dates and warnings can be wrong or late, so do not rely on them alone to renew a domain, pay a bill or replace a key.</p>],
  ['Liability', <p>You use Vibehangar at your own risk. As far as the law allows, we are not liable for any loss or damage that comes from using it or not being able to use it. That includes lost, leaked or misused keys, lost data, downtime, charges from other services and lost income. This does not limit any liability that the law does not allow us to limit.</p>],
  ['The service', <p>A server that hosts Vibehangar can change, be limited or stop. Download a backup regularly, so you can always move to your own server. On a shared server you can delete your vault yourself under Settings. A hosting provider may keep encrypted copies for a limited time after that.</p>],
  ['Other names', <p>The names and logos of other companies belong to them. Vibehangar is not connected to or approved by them. Its code is open source under the MIT license.</p>],
]

export function Terms() {
  return (
    <div className="max-w-[68ch] space-y-7">
      <p className="text-[1.1rem] leading-relaxed">Your keys are encrypted before they are saved. Only you, and the AI tools you give access, can open them. That also makes you responsible for them: you use Vibehangar at your own risk.</p>
      {TERMS.map(([title, body]) => (
        <section key={title}>
          <h2 className="mb-2 text-[1.15rem] font-semibold">{title}</h2>
          <div className="space-y-3 leading-relaxed text-ink2 [&_b]:font-semibold [&_b]:text-ink [&_li]:mb-2 [&_ul]:list-disc [&_ul]:pl-5">{body}</div>
        </section>
      ))}
      <p className="text-[0.9rem] text-ink2">“We” means the people who make Vibehangar and whoever runs the server you use. Version of {new Date(TERMS_VERSION).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' })}.</p>
    </div>
  )
}

/** In a new tab while someone is filling in a form, so nothing they typed is lost. */
export const TermsLink = ({ children = 'Terms', newTab }: { children?: ReactNode; newTab?: boolean }) => <a href="#/terms" {...(newTab && { target: '_blank', rel: 'noopener' })} className="font-medium text-ink underline decoration-ink/30 underline-offset-3 hover:decoration-ink">{children}</a>
