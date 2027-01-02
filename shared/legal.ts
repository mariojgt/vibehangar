/**
 * The terms and the privacy policy, once, for the app and for the public website.
 * Every claim about encryption and data here has to stay true: see docs/SECURITY.md.
 * In a text, **this** is bold, `this` is code and [this](https://example.com) is a link. A list is an array.
 */

/** Goes up when the terms change in a way people should know about. The server saves it when someone accepts, and asks again after a change. */
export const TERMS_VERSION = '2027-01-03'
const PRIVACY_VERSION = '2027-01-02'

const REPO = 'https://github.com/mariojgt/vibehangar'
const EMAIL = 'thedevrealm@thedevrealm.com'
/** Who runs vibehangar.com, as in the public register: https://find-and-update.company-information.service.gov.uk/company/15762855. A company has to show all of this on its website. */
const COMPANY = { name: 'THEDEVREALM LIMITED', number: '15762855', office: '2 Brookdale Farm, Broadstone, Dorset, BH18 9BH, England' }
const WHO = `[${COMPANY.name}](https://thedevrealm.com), called “we” here. It is a company registered in England and Wales under number ${COMPANY.number}, and its registered office is ${COMPANY.office}.`
/** The same in one line, at the bottom of the public pages in site/. */
export const IMPRINT = `vibehangar.com is run by ${COMPANY.name}, registered in England and Wales under number ${COMPANY.number}. Registered office: ${COMPANY.office}.`
const CONTACT = `Write to [${EMAIL}](mailto:${EMAIL}). Never send a password, a recovery key or an API key. For a security problem you can also send a [private report](${REPO}/security/advisories/new) on GitHub.`

export interface LegalDoc {
  title: string
  lead: string
  /** The day it changed, for texts that somebody has to accept or rely on. */
  version?: string
  sections: [title: string, body: (string | string[])[]][]
}

export const TERMS: LegalDoc = {
  title: 'Terms of service',
  version: TERMS_VERSION,
  lead: 'Your keys are encrypted before they are saved. Only you, and the AI tools you give access, can open them. That also makes you responsible for them: you use Vibehangar at your own risk.',
  sections: [
    ['Who these terms are between', [
      `These terms are between you and whoever runs the server you use. For vibehangar.com that is ${WHO} On your own server nobody else is involved, and the [MIT license](${REPO}/blob/main/LICENSE) covers the code.`,
      'You accept these terms when you create an account or a vault. If you do that for a company, you need its permission. To use vibehangar.com you must be at least 16, and old enough to agree to a contract where you live.',
    ]],
    ['What is encrypted', [
      'Your keys, variables, files, app names, folders, domains, costs, notes and tasks are encrypted on your own device before they are saved. The database only holds the encrypted version (AES-256-GCM). Your master password and recovery key are never sent to us, so we cannot read your keys, and we cannot get them back for you.',
      'Some details are not encrypted, because the server needs them: your username, the names of your AI tokens and passkeys, which AI tool used them, how many items there are and how big they are, the dates in the activity log, when you accepted these terms, and for a short time a scrambled form of the network address of a device that entered a wrong password.',
    ]],
    ['What you are responsible for', [[
      '**Your password and recovery key.** If you lose both, nobody can open the vault. We cannot reset them.',
      '**Your backups.** Keep your own copy of anything you cannot replace, such as the signing key of a phone app.',
      '**Who you let in.** An AI tool or person with access can read, change, share or delete what you allow them to.',
      '**Your devices.** A `.env` file written to your disk is a normal file that anyone with access to the computer can read.',
      '**Your keys.** If one may have leaked, replace it at the service it belongs to right away.',
      '**What you store.** Only store what you are allowed to, and follow the rules of the services you connect.',
    ]]],
    ['What is not allowed', [[
      'Storing or sharing anything illegal, or keys and data that were stolen.',
      'Trying to get into a vault that is not yours.',
      'Overloading or disturbing the service, or getting around its limits.',
      'Selling access to vibehangar.com as if it were your own. Running your own copy is fine.',
    ], `You are welcome to look for security problems on your own copy, or in your own vault. Please tell us [in private](${REPO}/security/advisories/new) what you find.`]],
    ['What you store stays yours', ['We get no rights to it. You only allow us to store the encrypted version and to send it back to you and to the tools you connect.']],
    ['The service', [
      'vibehangar.com is free to use right now. If that changes, you will be asked first. Nothing is charged unless you agree to it.',
      'It can change, be limited, be interrupted or stop. If we plan to close it, we will say so on the website at least 30 days before, when we can. Download a backup regularly, so you can always move to your own server.',
    ]],
    ['Ending it', [
      'You can delete your vault at any time under Settings. A hosting provider may keep encrypted copies for a limited time after that.',
      'We can block or remove a vault that breaks these terms, puts others at risk, or that the law requires us to remove. We cannot look inside it, so that decision is based on what can be seen from the outside.',
    ]],
    ['No guarantee', ['We work hard to keep Vibehangar safe, but no software is perfectly secure, and it has not had an independent security audit. It is provided “as is” and “as available”, without any warranty. Costs, dates and warnings can be wrong or late, so do not rely on them alone to renew a domain, pay a bill or replace a key.']],
    ['Liability', [
      'You use Vibehangar at your own risk. As far as the law allows, we are not liable for any loss or damage that comes from using it or not being able to use it. That includes lost, leaked or misused keys, lost data, downtime, charges from other services and lost income.',
      'This does not limit any liability that the law does not allow us to limit. If you are a consumer, you keep the rights that the law of your country gives you.',
    ]],
    ['If something goes wrong', ['If we find out that someone got to stored data who should not have, we will tell the people affected as soon as we reasonably can, on the website.']],
    ['Other names', ['The names and logos of other companies belong to them. Vibehangar is not connected to or approved by them.']],
    ['Changes to these terms', ['When these terms change in a way that matters, the app shows you and asks you to accept them again. If you do not agree, download a backup and delete your vault. If one part of these terms turns out not to be valid, the rest still is.']],
    ['Contact', [CONTACT]],
  ],
}

export const PRIVACY: LegalDoc = {
  title: 'Privacy policy',
  version: PRIVACY_VERSION,
  lead: 'We know very little about you, and that is on purpose. Your vault is encrypted on your device before we get it. There are no cookies, no analytics, no ads and no trackers.',
  sections: [
    ['Who is responsible', [
      `This page is about vibehangar.com. It is run by ${WHO}`,
      'If you run Vibehangar on your own server, nothing is sent to us. If you use a server that someone else runs, that person is responsible for your data.',
    ]],
    ['What we store, and why', [[
      '**Your vault, encrypted.** We store it for you and send it back. We cannot read it.',
      '**Your username.** You sign in with it. The address of your vault is a random code that does not contain it. Whoever signs up with the same username hears that it is taken, so choose nothing private. We do not ask for your name or your email address.',
      '**What the server has to know to work:** the names of your AI tokens and which tool used them, the names and last use of your passkeys, how many items there are, how big they are, and when they were read or changed, and what kind of browser signed in, such as “Chrome on Mac”. You can see this log under Activity. If you ask for a code from your phone at sign-in, also the secret that makes the codes.',
      '**That you accepted the terms,** which version, and when.',
      '**A scrambled form of your network address,** after a wrong password or a new account, and of the username that was typed in with a wrong password. It slows down people who guess passwords or flood the service. It counts for an hour, and is deleted after that, at the latest when the vault or the sign-in page is next used.',
    ], 'For those who need the legal terms: we store your vault, your username and the log because we cannot provide the service without them (a contract), and the network address because keeping the service safe is a legitimate interest.']],
    ['What your browser remembers', ['Your choice of light or dark, how you sort your apps, after how many minutes the vault locks and your username with the address of your vault. If you use a passkey, also which one it is, and if you gave a code from your phone, a random value that stands for it for 30 days. If your password only works in browsers you used, the random key for that. And, encrypted, when your newest items were saved, so that the page notices when a server sends an old copy. These stay in your browser until you clear them, and are not used to follow you. The decrypted vault is never saved there. It is gone when you lock or close the page.']],
    ['Who helps us run it', [[
      '**Cloudflare** runs the servers and stores the data. It sees the network address of your device and which pages are opened, as every host does. See its [privacy policy](https://www.cloudflare.com/privacypolicy/) and [data agreement](https://www.cloudflare.com/cloudflare-customer-dpa/).',
      '**Our email provider,** if you write to us. It sees your address and your message.',
      '**GitHub,** if you write to us there.',
    ], 'Cloudflare is a company in the United States and may handle data in other countries. Its data agreement contains the standard contractual clauses that European law asks for. We do not sell your data or share it with anyone else, unless the law forces us to. Then we can only hand over what is listed here, and your vault only in its encrypted form.']],
    ['Services and AI tools you connect', ['When you connect an account, such as GitHub, Cloudflare or Sentry, your browser or your computer talks to that service directly. We are not in between. The same goes for looking up when a domain ends: the registry of that domain sees its name and your IP address. And when you test your keys, each one goes to the company that made it. What an AI tool reads from your vault usually goes to the company behind that tool. Their own privacy policies apply, and you can turn off the access at any time.']],
    ['How long we keep it', ['Until you delete your vault, under Settings. Your username and the log go with it, at once. Cloudflare can bring back an earlier state of a database for up to 30 days, so an encrypted copy can exist for that long.']],
    ['Your rights', [
      'You can see, correct, download and delete your data yourself in the app, at any time. You can also ask us what we have about you, ask us to delete it, or object to how we use it.',
      'If you are in the European Union, the United Kingdom, Brazil or another place with a data protection authority, you can also complain there.',
    ]],
    ['Children', ['vibehangar.com is not meant for anyone under 16.']],
    ['If something goes wrong', ['If we find out that someone got to your data who should not have, we will tell you as soon as we reasonably can, on this website. Without your email address we cannot write to you.']],
    ['Changes to this page', ['We update this page when something changes, and change the date below. If it matters to you, the app tells you too.']],
    ['Contact', [CONTACT]],
  ],
}

/** The name of a part, as an address on its page. */
export const anchor = (title: string): string => title.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')

export type Inline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; href: string }
export function inline(text: string): Inline[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).filter(Boolean).map((t): Inline => {
    if (t.startsWith('**')) return { kind: 'bold', text: t.slice(2, -2) }
    if (t.startsWith('`')) return { kind: 'code', text: t.slice(1, -1) }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)
    return link ? { kind: 'link', text: link[1]!, href: link[2]! } : { kind: 'text', text: t }
  })
}
