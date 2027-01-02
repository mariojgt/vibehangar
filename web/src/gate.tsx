import { Download, Fingerprint, KeyRound, LockKeyhole, MonitorCheck } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Api, ApiError, type Status } from '../../shared/api.ts'
import { changePassword, createVault, getStatus, signIn, signInNewBrowser, unlock, unlockNewBrowser, unlockWithRecovery, type Proof } from '../../shared/auth.ts'
import { restoreBackup } from '../../shared/backup.ts'
import { HELP } from '../../shared/help.ts'
import { PRIVACY, TERMS, TERMS_VERSION } from '../../shared/legal.ts'
import { DEFAULT_SETTINGS, SETTINGS_ID, type Settings } from '../../shared/model.ts'
import { MIN_PASSWORD, passwordProblem } from '../../shared/password.ts'
import { newDevice } from '../../shared/second.ts'
import { plural } from '../../shared/text.ts'
import type { Vault } from '../../shared/vault.ts'
import { askPasskey, canUsePasskeys, openWithPasskey, passkeyHere, plain } from './passkey.ts'
import { account, accountHere, ADDRESS, BASE, browserKeys, computer, enter, FRONT, go, isOwnCopy, knownHere, message, openVault, seen, toast, useRoute, whyLocked } from './store.ts'
import { isShared, Legal, TermsLink } from './terms.tsx'
import { Button, CodeInput, LITERAL, CopyButton, download, Field, Input, PasswordInput, Select } from './ui.tsx'

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'BRL', 'CAD', 'AUD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'JPY', 'INR', 'NZD', 'ZAR', 'MXN', 'SGD']

/** Words that others can connect with this vault: its name and who owns it. */
export const ownWords = (): string[] => [BASE, accountHere()?.login ?? ''].join(' ').split(/[^a-z0-9]+/i)

// Only decoration, and the logos in it are most of its size.
const PatchArt = lazy(() => import('./art.tsx'))

/** Set once the server has said what it is. */
let hosted = false

function Frame({ title, children, intro }: { title: string; intro?: ReactNode; children: ReactNode }) {
  const asking = computer.get()
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(460px,5fr)_6fr]">
      <div className="grid place-items-center px-5 py-10">
      <div className="rise w-full max-w-[420px]">
        <img src="./app-icon.svg" alt="" width={56} height={56} className="mb-6" />
        <h1 className="font-display text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em]">{title}</h1>
        {intro && <p className="mt-2 text-ink2">{intro}</p>}
        {asking && <p role="status" className="mt-5 flex items-start gap-3 rounded-xl bg-soft px-4 py-3"><MonitorCheck size={20} className="mt-0.5 shrink-0" aria-hidden /><span>The Vibehangar program on <strong className="font-semibold break-words">{asking.name}</strong> is waiting to be connected.</span></p>}
        <div className="mt-6">{children}</div>
        {isOwnCopy && <p className="mt-6 text-[0.95rem] text-ink2">This page comes from your own copy of the code. Your vault stays at <span className="break-words text-ink">{ADDRESS.replace(/^https?:\/\//, '')}</span>, which only gets encrypted data from it.</p>}
        <p className="mt-8 border-t border-line pt-4 text-[0.9rem] text-ink2">Your keys are encrypted on your device before they are saved. You are responsible for them and use Vibehangar at your own risk. <span className="mt-1.5 flex flex-wrap gap-x-4"><TermsLink newTab />{isShared(hosted) && <TermsLink newTab to="privacy">Privacy</TermsLink>}<TermsLink newTab to="help">Help</TermsLink></span></p>
      </div>
      </div>
      <Suspense fallback={<div data-theme="dark" className="board dots hidden lg:block" />}><PatchArt /></Suspense>
    </main>
  )
}

export function Gate() {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState('')
  const [gone, setGone] = useState(false)
  const route = useRoute()
  const load = () => getStatus(BASE).then((s) => ((hosted = !!s.hosted), setStatus(s), setError('')), (e: unknown) => (setGone(e instanceof ApiError && e.status === 404), setError(message(e))))
  useEffect(() => void load(), [])

  const doc = { terms: TERMS, privacy: PRIVACY, help: HELP }[route[0] ?? '']
  if (doc)
    return (
      <main className="mx-auto min-h-dvh max-w-[760px] px-5 py-10 md:py-16">
        <img src="./app-icon.svg" alt="" width={48} height={48} className="mb-6" />
        <h1 className="mb-6 font-display text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em]">{doc.title}</h1>
        <Legal doc={doc} />
        <Button className="mt-8" onClick={() => (history.length > 1 ? history.back() : go(''))}>Back</Button>
      </main>
    )
  if (!window.isSecureContext)
    return <Frame title="This address needs HTTPS" intro="Browsers only allow encryption on HTTPS or localhost. Put Vibehangar behind HTTPS (the README shows how, with Caddy or your own certificate), or open it as http://localhost on the machine it runs on."><></></Frame>
  if (gone && isOwnCopy) return <Frame title="There is no vault at this address" intro="Sign in on the website of that server and copy the address of your vault from Connect AI. Then start this copy again with it."><></></Frame>
  if (gone && isShared())
    return (
      <Frame title="There is no vault at this address" intro="The address of a vault is a random code, so that nobody can find it by guessing a name. Sign in with your username, and you get to yours.">
        <Button look="primary" className="w-full" onClick={() => location.assign(`${FRONT}/login`)}>Sign in</Button>
      </Frame>
    )
  if (error) return <Frame title="Cannot reach the server" intro={error}><Button look="primary" onClick={() => void load()}>Try again</Button></Frame>
  if (!status) return null
  if (status.hosted && 'signups' in status.hosted) {
    const First = status.hosted.accounts ? Account : Front
    return <First signups={status.hosted.signups} invite={route[0] === 'new' ? route[1] : undefined} start={route[0] === 'new'} />
  }
  if (!status.initialized) return <Setup code={route[0] === 'setup' ? route[1] : undefined} onRestored={load} />
  return <Unlock passkeys={!!status.passkeys} second={!!status.second} known={!!status.browserKey} />
}

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    fn().catch((x: unknown) => setError(message(x))).finally(() => setBusy(false))
  }
  return { busy, error, submit, setError }
}

function Setup({ code: initial = '', onRestored }: { code?: string; onRestored: () => void }) {
  const mine = accountHere()
  const ready = initial || mine?.setup || ''
  const [code, setCode] = useState(ready)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [accepted, setAccepted] = useState(false)
  const [created, setCreated] = useState<{ vault: Vault; recoveryKey: string } | null>(null)
  const { busy, error, submit, setError } = useSubmit(async () => {
    const weak = passwordProblem(password, ownWords())
    if (weak) throw new Error(weak)
    if (password !== repeat) throw new Error('The two passwords are not the same.')
    const r = await createVault(BASE, code, password, TERMS_VERSION)
    // From here on the recovery key must be seen, whatever goes wrong after it.
    setCreated(r)
    seen.clear()
    if (mine) account.set(mine.login, mine.path)
    await (currencySaved.current = saveCurrency(r.vault))
  })
  const currencySaved = useRef<Promise<unknown>>(Promise.resolve())
  const saveCurrency = (v: Vault) => v.commit([{ id: SETTINGS_ID, put: { ...DEFAULT_SETTINGS, currency, recoveryUnsaved: true } }]).catch(() => {})
  const [restoring, setRestoring] = useState(false)
  const restore = async (file?: File) => {
    if (!file) return
    if (!accepted) return setError('Accept the terms first.')
    setError(null)
    setRestoring(true)
    try {
      await restoreBackup(BASE, code, await file.text())
      seen.clear()
      toast('Backup restored. Sign in with its password. AI tokens stay off until you turn them on.')
      onRestored()
    } catch (e) {
      setError(message(e))
    } finally {
      setRestoring(false)
    }
  }

  if (created) return <RecoveryKey recoveryKey={created.recoveryKey} onDone={async () => {
    await currencySaved.current
    // Once more if it did not arrive.
    if (!created.vault.get(SETTINGS_ID)) await saveCurrency(created.vault)
    await created.vault.patch<Settings>(SETTINGS_ID, { recoveryUnsaved: undefined }).catch(() => {})
    go('')
    openVault(created.vault)
  }} />
  if (!ready && isShared(hosted))
    return (
      <Frame title="This account has no password yet" intro="If you started it, go on in the browser where you chose the username. Otherwise the username is free again after a day.">
        <Button look="primary" className="w-full" onClick={() => location.assign(`${FRONT}/login`)}>Back</Button>
      </Frame>
    )
  return (
    <Frame title={mine ? 'Choose your master password' : 'Create your vault'} intro={`Your password encrypts everything in this browser before it is stored. The server never sees it, so nobody can reset it for you${mine ? ', not even us' : ''}.`}>
      <form onSubmit={submit} className="space-y-4">
        {mine && <Username login={mine.login} />}
        {!ready && <Field label="Setup code" hint="Printed in the server log when it starts."><Input value={code} onChange={(e) => setCode(e.target.value)} required className="font-mono" /></Field>}
        <Field label="Master password" hint={`At least ${MIN_PASSWORD} characters.`}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" autoFocus required /></Field>
        <Field label="Repeat password"><PasswordInput value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required /></Field>
        <Field label="Main currency" hint="Costs are added up in this currency."><Select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <div className="flex items-start gap-2.5">
          <input id="accept" type="checkbox" required checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-[3px] size-[18px] shrink-0 cursor-pointer accent-(--c-accent)" />
          <p><label htmlFor="accept" className="cursor-pointer">I am responsible for my keys and backups, and I accept the terms.</label> <TermsLink newTab>Read the terms</TermsLink>{isShared(hosted) && <> and the <TermsLink newTab to="privacy">privacy policy</TermsLink></>}</p>
        </div>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <Button type="submit" look="primary" busy={busy} className="w-full">{mine ? 'Create account' : 'Create vault'}</Button>
      </form>
      <label className="mt-5 block cursor-pointer text-center text-ink2 underline decoration-ink/25 underline-offset-3 focus-within:outline-2 focus-within:outline-accent-ink hover:text-ink">
        {restoring ? 'Restoring your backup. Keep this page open.' : 'Restore from a backup file instead'}
        <input type="file" disabled={restoring} accept=".json,application/json" className="sr-only" onChange={(e) => (void restore(e.target.files?.[0]), (e.target.value = ''))} />
      </label>
    </Frame>
  )
}

/** Lets a password manager save the password under the right name. */
const Username = ({ login }: { login: string }) => <input name="username" autoComplete="username" value={login} readOnly tabIndex={-1} aria-hidden className="sr-only" />
const LINK = 'mt-5 block w-full text-center text-ink2 underline decoration-ink/25 underline-offset-3 hover:text-ink'

interface FrontProps {
  signups: 'open' | 'invite' | 'closed'
  invite?: string
  /** Someone came here to make a vault, not to open one. */
  start?: boolean
}

/** This browser was used before, so only the password is missing. */
function Known({ login, path, setup, onLeave }: NonNullable<ReturnType<typeof account.get>> & { onLeave: () => void }) {
  const on = () => location.assign(`${FRONT}${vaultAt(path, setup)}`)
  // Somebody who came to connect a computer wants to get there.
  const [asked] = useState(() => !!computer.get())
  useEffect(() => void (asked && on()), [])
  if (asked) return null
  return (
    <Frame title="Welcome back" intro={login}>
      <Button look="primary" icon={LockKeyhole} className="w-full" onClick={on}>{setup ? 'Finish my account' : 'Open my vault'}</Button>
      <button type="button" className={LINK} onClick={() => (account.clear(), onLeave())}>Use another account</button>
    </Frame>
  )
}

function welcome(v: Vault): void {
  openVault(v)
  if (v.stoppedTries) toast(`Somebody entered your master password in the meantime, but not the code from your phone. If that was not you, change your password now in Settings.`, true)
  else if (v.wrongTries > 2) toast(`Since you last signed in, ${v.wrongTries} wrong passwords were tried. If that was not you, see Activity.`, true)
}

/** With a username, from the page that is the same for everybody. It cannot know whether this account has passkeys or asks for a code, because then it would tell everybody. */
function SignIn({ name: initial = '', children }: { name?: string; children?: ReactNode }) {
  const [name, setName] = useState(initial)
  const [value, setValue] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [withCode, setWithCode] = useState(false)
  const [code, setCode] = useState('')
  const [device] = useState(newDevice)
  const [recovered, setRecovered] = useState<Vault | null>(null)
  /** The password works only in browsers that were used before, and this is not one of them yet. */
  const [fresh, setFresh] = useState(false)
  const [recoveryKey, setRecoveryKey] = useState('')
  const open = async (by: Proof) => {
    const login = name.trim().toLowerCase()
    if (!login) throw new Error('Enter your username first.')
    const r = 'password' in by && fresh ? await signInNewBrowser(FRONT, login, by.password, recoveryKey, { code: by.code, device: by.device }) : await signIn(FRONT, login, 'password' in by ? { ...by, browserKey: browserKeys.of(login) } : by)
    enter(login, r.path)
    return r.vault
  }
  const { busy, error, submit, setError } = useSubmit(async () => {
    if (recovery) return setRecovered(await open({ recoveryKey: value }))
    const v = await open({ password: value, ...(withCode && code && { code, device }) }).catch((e: unknown) => {
      if (e instanceof ApiError && (e.status === 401 || e.status === 428)) setWithCode(true)
      setCode('')
      throw e
    })
    if (withCode && code) knownHere.set(device)
    welcome(v)
  })
  const touch = useSubmit(async () => {
    const passkey = await askPasskey().catch((e: unknown) => Promise.reject(plain(e)))
    const v = await open({ passkey })
    passkeyHere.set(passkey.id)
    welcome(v)
  })
  if (recovered) return <NewPassword vault={recovered} />
  return (
    <Frame title={recovery ? 'Use your recovery key' : 'Sign in'} intro={recovery ? 'You will choose a new password next.' : undefined}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!initial} required autoComplete="username" maxLength={60} /></Field>
        <Field key={`${recovery}`} label={recovery ? 'Recovery key' : 'Master password'} error={error}>
          {recovery
            ? <Input value={value} onChange={(e) => setValue(e.target.value)} required {...LITERAL} className="font-mono" placeholder="XXXX-XXXX-XXXX-…" />
            : <PasswordInput value={value} onChange={(e) => setValue(e.target.value)} autoComplete="current-password" autoFocus={!!initial} required />}
        </Field>
        {fresh && !recovery && <RecoveryField value={recoveryKey} onChange={setRecoveryKey} />}
        {withCode && !recovery && <Field label="Code from your authenticator app" hint="Only if you turned it on in Settings. This browser is then not asked again for 30 days."><CodeInput optional value={code} onChange={setCode} /></Field>}
        <Button type="submit" look="primary" icon={recovery ? KeyRound : LockKeyhole} busy={busy} className="w-full">{recovery ? 'Continue' : 'Sign in'}</Button>
      </form>
      {canUsePasskeys() && !recovery && (
        <>
          <Button icon={Fingerprint} busy={touch.busy} onClick={() => (name.trim() ? touch.submit() : setError('Enter your username first.'))} className="mt-3 w-full">Use a passkey</Button>
          {touch.error && <p role="alert" className="mt-2 text-danger">{touch.error}</p>}
        </>
      )}
      {!recovery && !withCode && <button type="button" className={LINK} onClick={() => setWithCode(true)}>I use a code from my phone</button>}
      {!recovery && withCode && <button type="button" className={LINK} onClick={() => (setFresh(!fresh), setError(null))}>{fresh ? 'I used this browser before' : 'My password only works in browsers I used before'}</button>}
      <button type="button" className={LINK} onClick={() => (setRecovery(!recovery), setValue(''), setError(null))}>{recovery ? 'Use my password' : 'I forgot my password'}</button>
      {children}
    </Frame>
  )
}

/** Sign up and sign in with an email address. The email only says where the vault is: the password still opens it, in this browser. */
function Account({ signups, invite: initial = '', start }: FrontProps) {
  const [known, setKnown] = useState(() => lastHere(start))
  const [byName, setByName] = useState(false)
  const [fresh, setFresh] = useState(!!start)
  const [email, setEmail] = useState('')
  const [invite, setInvite] = useState(initial)
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const to = email.trim().toLowerCase()
  const api = new Api(FRONT)
  /** Belongs to the last code, so that only this page can use it. */
  const ticket = useRef('')
  const send = async () => void (ticket.current = (await api.json<{ ticket: string }>('POST', '/code', { email: to, fresh, ...(fresh && { invite }) })).ticket)
  const { busy, error, submit, setError } = useSubmit(async () => {
    // From before this server asked for an email address.
    if (!fresh && !to.includes('@')) return setByName(true)
    if (!sent) return void (await send(), setSent(true))
    const r = await api.json<{ path: string; setupCode?: string }>('POST', '/account', { email: to, code, ticket: ticket.current })
    const at = vaultAt(r.path, r.setupCode)
    account.set(to, r.path, r.setupCode)
    location.assign(`${FRONT}${at}`)
  })
  const back = () => (setSent(false), setCode(''), setError(null))

  if (known) return <Known {...known} onLeave={() => setKnown(null)} />
  if (byName) return <SignIn name={to}><button type="button" className={LINK} onClick={() => setByName(false)}>Use an email address</button></SignIn>
  if (sent)
    return (
      <Frame title="Check your email" intro={`${fresh ? `We sent a 6-digit code to ${to}.` : `If ${to} has an account here, a 6-digit code is on its way.`} It works for 10 minutes.`}>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Code" error={error}><Input value={code} onChange={(e) => setCode(e.target.value)} autoFocus required inputMode="numeric" autoComplete="one-time-code" maxLength={9} placeholder="000000" className="font-mono text-[1.35rem] tracking-[0.3em]" /></Field>
          <Button type="submit" look="primary" busy={busy} className="w-full">Continue</Button>
        </form>
        {!fresh && <p className="text-[0.95rem] text-ink2">No email after a few minutes? Look in the spam folder. There is also a limit to how many emails go out each day. The address of your vault, if you saved it, opens it without one.</p>}
        <button type="button" className={LINK} onClick={() => void send().then(() => (setCode(''), setError(null), toast('We sent a new code')), (e: unknown) => setError(message(e)))}>Send a new code</button>
        <button type="button" className={LINK} onClick={back}>Use another email</button>
      </Frame>
    )
  return (
    <Frame title={fresh ? 'Create your account' : 'Sign in'} intro={fresh ? 'We email you a code to check your address. Then you choose the master password that encrypts your vault.' : 'We email you a code. Then you enter your master password.'}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={fresh ? 'Email' : 'Email or username'} error={error}><Input key={`${fresh}`} type={fresh ? 'email' : 'text'} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required autoComplete={fresh ? 'email' : 'username'} maxLength={254} /></Field>
        {fresh && signups === 'invite' && <Field label="Invitation" hint="New accounts need an invitation for now. This is the code from your link."><Input value={invite} onChange={(e) => setInvite(e.target.value)} required className="font-mono" /></Field>}
        <Button type="submit" look="primary" busy={busy} className="w-full">{fresh || !to || to.includes('@') ? 'Email me a code' : 'Continue'}</Button>
      </form>
      {signups !== 'closed' && <button type="button" className={LINK} onClick={() => (setFresh(!fresh), setError(null))}>{fresh ? 'I already have an account' : 'Create an account'}</button>}
    </Frame>
  )
}

/** Where the server says the vault is. Only ever a vault on this same server. */
function vaultAt(path: string, setupCode?: string): string {
  const name = /^\/v\/([a-z0-9-]+)\/$/.exec(path)?.[1]
  if (!name) throw new Error('The server answered with an address that is not a vault.')
  return `/v/${encodeURIComponent(name)}/${setupCode ? `#/setup/${encodeURIComponent(setupCode)}` : ''}`
}

const lastHere = (start?: boolean) => {
  const a = start ? null : account.get()
  return a?.path ? a : null
}

/** Sign up and sign in with a username, on a server that sends no email. */
function Front({ signups, invite: initial = '', start }: FrontProps) {
  const [known, setKnown] = useState(() => lastHere(start))
  const [fresh, setFresh] = useState(!!start)
  const [name, setName] = useState('')
  const [invite, setInvite] = useState(initial)
  const { busy, error, submit } = useSubmit(async () => {
    const wanted = name.trim().toLowerCase()
    const r = await new Api(FRONT).json<{ path: string; setupCode: string }>('POST', '/vaults', { name: wanted, invite })
    const at = vaultAt(r.path, r.setupCode)
    account.set(wanted, r.path, r.setupCode)
    location.assign(`${FRONT}${at}`)
  })
  if (known) return <Known {...known} onLeave={() => setKnown(null)} />
  // Somebody whose vault has another address by now only has to type the password.
  if (!fresh) return <SignIn name={account.get()?.login}>{signups !== 'closed' && <button type="button" className={LINK} onClick={() => setFresh(true)}>Create an account</button>}</SignIn>
  return (
    <Frame title="Create your account" intro="Choose a username. Next you choose the master password that encrypts everything you save.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username" error={error} hint="3 to 30 letters, numbers or dashes. Others can find out that it is taken, so choose nothing private."><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus required autoComplete="username" maxLength={30} /></Field>
        {signups === 'invite' && <Field label="Invitation" hint="The code from your invitation link."><Input value={invite} onChange={(e) => setInvite(e.target.value)} required className="font-mono" /></Field>}
        <Button type="submit" look="primary" busy={busy} className="w-full">Continue</Button>
      </form>
      <button type="button" className={LINK} onClick={() => setFresh(false)}>I already have an account</button>
    </Frame>
  )
}

export function RecoveryKeyBox({ recoveryKey }: { recoveryKey: string }) {
  return (
    <>
      <div className="flex items-center gap-2 rounded-xl bg-surface py-3 pr-2 pl-4 shadow-card">
        <code className="flex-1 font-mono text-[1rem] leading-relaxed [word-spacing:0.1em]">{recoveryKey.replace(/-/g, '- ').trim()}</code>
        <CopyButton text={recoveryKey} label="Copy recovery key" />
      </div>
      <Button icon={Download} className="mt-3" onClick={() => download('vibehangar-recovery-key.txt', `Vibehangar recovery key\n\n${recoveryKey}\n\nFor ${ADDRESS}/\n\nThis opens your vault if you forget the password. Keep it private and away from this computer.\n`, 'text/plain')}>Download as a file</Button>
    </>
  )
}

function RecoveryKey({ recoveryKey, onDone }: { recoveryKey: string; onDone: () => Promise<void> }) {
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <Frame title="Save your recovery key" intro="If you forget your password, this key is the only way back in. It is shown once. Keep it somewhere other than this computer.">
      <RecoveryKeyBox recoveryKey={recoveryKey} />
      <label className="mt-6 flex min-h-10 cursor-pointer items-center gap-2.5 font-medium">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-[18px] accent-(--c-accent)" />
        I saved it somewhere safe
      </label>
      <Button look="primary" disabled={!saved} busy={busy} className="mt-3 w-full" onClick={() => (setBusy(true), void onDone())}>Open Vibehangar</Button>
    </Frame>
  )
}

const RecoveryField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Field label="Recovery key" hint="Only this once. After that, your password is enough in this browser."><Input value={value} onChange={(e) => onChange(e.target.value)} required {...LITERAL} className="font-mono" placeholder="XXXX-XXXX-XXXX-…" /></Field>
)

function Unlock({ passkeys, second, known }: { passkeys: boolean; second: boolean; known: boolean }) {
  // Asked for when this browser has not given one lately.
  // The same for each try on this page, so that the owner is not warned of their own typing mistakes.
  const [fresh] = useState(newDevice)
  const [withCode, setWithCode] = useState(() => second && !knownHere.get())
  const [code, setCode] = useState('')
  const [mode, setMode] = useState<'password' | 'recovery'>('password')
  const [value, setValue] = useState('')
  const [recovered, setRecovered] = useState<Vault | null>(null)
  const [isNew, setIsNew] = useState(() => known && !browserKeys.here())
  const [recoveryKey, setRecoveryKey] = useState('')
  const [failed, setFailed] = useState(false)
  const mine = accountHere()
  const shared = isShared(hosted)
  const username = mine && !mine.login.includes('@') ? mine.login : undefined
  const { busy, error, submit, setError } = useSubmit(async () => {
    if (mode === 'recovery') return setRecovered(await unlockWithRecovery(BASE, value))
    const device = withCode ? fresh : knownHere.get()
    const step = { code: withCode ? code : undefined, device }
    const v = await (isNew ? unlockNewBrowser(BASE, value, recoveryKey, step) : unlock(BASE, value, step, browserKeys.here())).catch((e: unknown) => {
      setFailed(true)
      // What this browser shows is too old, or was taken back.
      if (e instanceof ApiError && e.status === 428) (knownHere.clear(), setWithCode(true))
      setCode('')
      throw e
    })
    if (withCode && device) knownHere.set(device)
    welcome(v)
  })
  const touch = useSubmit(async () => welcome(await openWithPasskey()))
  const offer = passkeys && canUsePasskeys()
  const [first] = useState(() => offer && !!passkeyHere.get())
  if (recovered) return <NewPassword vault={recovered} />
  const recovery = mode === 'recovery'
  return (
    <Frame title={recovery ? 'Use your recovery key' : isNew ? 'This browser is new here' : username ? `Sign in as ${username}` : shared ? 'Unlock your vault' : 'Unlock Vibehangar'} intro={recovery ? 'You will choose a new password next.' : isNew ? `Your password only works in browsers you used before. Enter your recovery key next to it${offer ? ', or use a passkey' : ''}.` : username ? undefined : mine?.login}>
      {whyLocked && !recovery && <p role="status" className="mb-5 rounded-xl bg-warn-soft px-4 py-3">{whyLocked}</p>}
      {first && !recovery && (
        <>
          <Button look="primary" icon={Fingerprint} busy={touch.busy} onClick={() => touch.submit()} className="w-full">Unlock with your passkey</Button>
          {touch.error && <p role="alert" className="mt-2 text-danger">{touch.error}</p>}
          <p className="my-5 flex items-center gap-3 text-[0.9rem] text-ink2 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or</p>
        </>
      )}
      <form onSubmit={submit} className="space-y-4">
        {mine && !recovery && <Username login={mine.login} />}
        <Field key={mode} label={recovery ? 'Recovery key' : 'Master password'} error={error}>
          {recovery
            ? <Input value={value} onChange={(e) => setValue(e.target.value)} autoFocus required {...LITERAL} className="font-mono" placeholder="XXXX-XXXX-XXXX-…" />
            : <PasswordInput value={value} onChange={(e) => setValue(e.target.value)} autoComplete="current-password" autoFocus={!first} required />}
        </Field>
        {isNew && !recovery && <RecoveryField value={recoveryKey} onChange={setRecoveryKey} />}
        {withCode && !recovery && <Field label="Code from your authenticator app" hint="This browser is then not asked again for 30 days."><CodeInput value={code} onChange={setCode} /></Field>}
        <Button type="submit" look={first && !recovery ? 'plain' : 'primary'} icon={recovery ? KeyRound : LockKeyhole} busy={busy} className="w-full">{recovery ? 'Continue' : shared ? 'Sign in' : 'Unlock'}</Button>
      </form>
      {offer && !first && !recovery && (
        <>
          <Button icon={Fingerprint} busy={touch.busy} onClick={() => touch.submit()} className="mt-3 w-full">Use a passkey</Button>
          {touch.error && <p role="alert" className="mt-2 text-danger">{touch.error}</p>}
        </>
      )}
      {(known || browserKeys.here()) && !isNew && failed && !recovery && <button type="button" className={LINK} onClick={() => (setIsNew(true), setError(null))}>My password is right, but this browser is not known any more</button>}
      <button type="button" className="mt-5 block w-full text-center text-ink2 underline decoration-ink/25 underline-offset-3 hover:text-ink" onClick={() => (setMode(recovery ? 'password' : 'recovery'), setValue(''), setError(null))}>
        {recovery ? 'Use my password' : withCode ? 'I lost my phone, or forgot my password' : 'I forgot my password'}
      </button>
      {shared && !isOwnCopy && <button type="button" className={LINK} onClick={() => (account.clear(), location.assign(`${FRONT}/login`))}>Use another account</button>}
    </Frame>
  )
}

function NewPassword({ vault }: { vault: Vault }) {
  const [password, setPassword] = useState('')
  const { busy, error, submit } = useSubmit(async () => {
    const weak = passwordProblem(password, ownWords())
    if (weak) throw new Error(weak)
    await changePassword(vault, null, password)
    passkeyHere.clear()
    knownHere.clear()
    const { length: n } = await vault.api.json<unknown[]>('GET', '/tokens').catch(() => [])
    openVault(vault)
    toast(n ? `Password changed. ${plural(n, 'token')} still ${n === 1 ? 'opens' : 'open'} this vault: check them under Connect AI.` : 'Password changed')
  })
  return (
    <Frame title="Choose a new password" intro="Your recovery key keeps working. Passkeys and the code from your phone are removed, so add yours again afterwards.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="New master password" error={error} hint={`At least ${MIN_PASSWORD} characters.`}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" autoFocus required /></Field>
        <Button type="submit" look="primary" busy={busy} className="w-full">Save and open</Button>
      </form>
    </Frame>
  )
}
