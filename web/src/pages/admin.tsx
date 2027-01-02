import { deviceName, nameOf, plural } from '../../../shared/text.ts'
import { Download, Fingerprint, KeyRound, LockKeyhole, RotateCcw } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { AuditEntry, PasskeyInfo, SecondStep, SecretsScope, TokenInfo } from '../../../shared/api.ts'
import { AiCard } from '../ai.tsx'
import { makeBackup } from '../../../shared/backup.ts'
import { changePassword, createBackupToken, createToken, passwordProof, replaceRecoveryKey } from '../../../shared/auth.ts'
import { CLIENTS } from '../../../shared/clients.ts'
import type { Entity } from '../../../shared/model.ts'
import { MIN_PASSWORD, passwordProblem } from '../../../shared/password.ts'
import { changeLocks } from '../../../shared/rekey.ts'
import { CURRENCIES, ownWords, RecoveryKeyBox } from '../gate.tsx'
import { AiIcon } from '../icons.tsx'
import { restoreDeleted } from '../../../shared/ops.ts'
import { changeCurrency, dayOf, readAmount } from '../../../shared/report.ts'
import { ActivityGrid, isChange, isRead, isTool, loadCounts, loadLog, loadTrash, LogList, useLastBackup, useLive, useLoad } from '../log.tsx'
import { SecondStepCard } from '../second.tsx'
import { canUsePasskeys, makePasskey, passkeyHere } from '../passkey.ts'
import { account, accountHere, act, ADDRESS, BASE, FRONT, getVault, knownHere, lockMinutes, message, saveSettings, seen, stillHere, theme, toast, type Theme, useData } from '../store.ts'
import { isShared, TermsLink } from '../terms.tsx'
import { ago, Button, Card, CodeBlock, ConfirmButton, cx, Dialog, download, Empty, Ext, Field, Input, Page, PasswordInput, Segmented, Select, Tag, Toggle, useBusy } from '../ui.tsx'

// ------------------------------------------------------------------ connect AI

const SECRETS: Record<SecretsScope, { label: string; text: string }> = {
  use: { label: 'Use, without showing them', text: 'It can save keys and write .env files. The tools only return key names. An AI with access to your files could still open a .env it wrote.' },
  none: { label: 'No access', text: 'It sees names, services and costs. It never receives the key that decrypts values.' },
  reveal: { label: 'Show values', text: 'Values can appear in the AI conversation, which usually means they are sent to the AI provider.' },
}

const CLI = 'node ~/.vibehangar/cli.mjs'
/** Ways in for an AI that is not a program with MCP settings on this computer. */
const WAYS: { id: string; name: string; text: ReactNode; code: string }[] = [
  { id: 'chatgpt', name: 'ChatGPT on the web', text: <>ChatGPT in the browser cannot start programs here. OpenAI's <Ext href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels">Secure MCP Tunnel</Ext> connects it without putting Vibehangar online. Follow that guide and use this as the MCP command, with the full path to your home folder.</>, code: 'node /Users/you/.vibehangar/cli.mjs mcp' },
  { id: 'http', name: 'n8n, Open WebUI, Docker', text: 'For tools that connect to an address. It prints the address and a key, answers only programs on this computer, and runs until you stop it.', code: `${CLI} mcp --http` },
  { id: 'shell', name: 'No MCP support', text: 'Any AI that can run commands has the same tools. Tell it to run the first line to see them.', code: `${CLI} tools\n${CLI} call get_app '{"app": "my-app"}'` },
]
function ChooseAi() {
  const [id, setId] = useState('claude-code')
  const ai = CLIENTS.find((c) => c.id === id)
  const way = WAYS.find((w) => w.id === id)
  const pick = (x: { id: string; name: string }, icon: ReactNode) => (
    <button key={x.id} type="button" aria-pressed={id === x.id} onClick={() => setId(x.id)} className={cx('flex min-h-12 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left leading-tight font-medium transition-[background-color,box-shadow]', id === x.id ? 'bg-soft shadow-[inset_0_0_0_2px_var(--color-accent-ink)]' : 'shadow-card hover:bg-ink/4')}>
      {icon}<span className="min-w-0 text-[0.94rem]">{x.name}</span>
    </button>
  )
  return (
    <Card title="3. Choose your AI">
      <p className="mb-2 text-ink2">Connect every AI tool it finds on this computer, or choose one below.</p>
      <div className="mb-6 max-w-[60ch]"><CodeBlock wrap code={`${CLI} connect --all`} /></div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">{CLIENTS.map((c) => pick(c, <AiIcon id={c.id} name={c.name} size={28} />))}</div>
          <div className="grid gap-2 sm:grid-cols-3">{WAYS.map((w) => pick(w, null))}</div>
        </div>
        <div aria-live="polite">
          <h3 className="mb-2 font-display text-[1.2rem] font-semibold tracking-[-0.01em]">{(ai ?? way)!.name}</h3>
          {ai && <>
            <p className="mb-2 text-ink2">{ai.files || ai.id === 'claude-code' ? 'This adds Vibehangar to its settings and keeps everything else in them.' : 'This prints what to paste, with the right paths for your computer.'}</p>
            <CodeBlock wrap code={`${CLI} connect ${ai.id}`} />
            <p className="mt-3 text-ink2">{ai.then}</p>
          </>}
          {way && <><p className="mb-2 text-ink2">{way.text}</p><CodeBlock wrap code={way.code} /></>}
        </div>
      </div>
    </Card>
  )
}

export function ConnectPage({ cli }: { cli?: boolean }) {
  const [tokens, reload] = useLoad(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  // Those for backups are under Settings.
  const forAi = (tokens ?? []).filter((t) => !t.scopes.backup)
  const [name, setName] = useState('My computer')
  const [write, setWrite] = useState(true)
  const [secrets, setSecrets] = useState<SecretsScope>('use')
  const [days, setDays] = useState('90')
  const [token, setToken] = useState<string | null>(null)
  const [busy, run] = useBusy()
  const url = ADDRESS
  const signIn = `${CLI} login ${url}`
  const add = async () => {
    await act(async (v) => setToken(await createToken(v, name.trim(), { write, secrets }, days ? Date.now() + Number(days) * 86400000 : null)))
    reload()
  }
  return (
    <Page title={cli ? 'Use the command line' : 'Connect AI'} sub={cli ? 'A small program on your computer finds your projects and fills in their keys. It decrypts there, so the server still only sees encrypted data.' : 'Your AI tools read and update Vibehangar through a small program on your computer. It decrypts there, so the server still only sees encrypted data.'}>
      {!cli && <AiCard />}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card title="1. Get the program">
          <p className="mb-3 text-ink2">Run this on your computer. It needs Node 22 or newer.</p>
          <CodeBlock wrap code={`mkdir -p ~/.vibehangar\ncurl -fsSL ${location.origin + FRONT}/cli.mjs -o ~/.vibehangar/cli.mjs`} />
          <p className="mt-4 mb-2 text-ink2">After step 2 you sign in with this, and it asks for your token.</p>
          <CodeBlock wrap code={signIn} />
        </Card>
        <Card title="2. Create a token">
          <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void run(add))}>
            <Field label="Name" hint="One token can serve all your AI tools. The activity log shows which one it was."><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Apps, services and costs"><Select value={String(write)} onChange={(e) => setWrite(e.target.value === 'true')}><option value="true">Read and edit</option><option value="false">Read only</option></Select></Field>
              <Field label="Stops working after"><Select value={days} onChange={(e) => setDays(e.target.value)}><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never</option></Select></Field>
            </div>
            <Field label="Secret values" hint={SECRETS[secrets].text}><Select value={secrets} onChange={(e) => setSecrets(e.target.value as SecretsScope)}>{(['use', 'none', 'reveal'] as const).map((s) => <option key={s} value={s}>{SECRETS[s].label}</option>)}</Select></Field>
            <Button type="submit" look="primary" busy={busy}>Create token</Button>
          </form>
        </Card>
      </div>
      {!cli && <ChooseAi />}
      <Card title={`${cli ? 3 : 4}. Bring in your apps`}>
        <p className="mb-3 max-w-[75ch] text-ink2">{!cli && <>Ask your AI tool: <strong className="font-medium text-ink">"Scan my projects folder with Vibehangar, show me what you found, then save it."</strong> Or use the command line. </>}The first command only looks, the second one saves. Put your own projects folder in place of ~/code.</p>
        <CodeBlock wrap code={'node ~/.vibehangar/cli.mjs scan ~/code\nnode ~/.vibehangar/cli.mjs scan ~/code --save'} />
      </Card>
      <Card title="Tokens" flush>
        {forAi.length ? <ul>{forAi.map((t) => {
          const expired = t.expiresAt !== null && t.expiresAt < Date.now()
          return (
            <li key={t.id} className="flex items-center gap-4 border-b border-line py-2.5 pr-3 pl-5 last:border-0">
              <div className="min-w-0 flex-1"><p className="flex items-center gap-2 font-medium">{t.name}{expired ? <Tag tone="bad">Expired</Tag> : t.paused && <Tag tone="warn">Off</Tag>}</p><p className="text-[0.9rem] text-ink2">{t.scopes.write ? 'Can edit' : 'Read only'}. Secrets: {SECRETS[t.scopes.secrets].label.toLowerCase()}. {t.lastUsedAt ? `Last used ${ago(t.lastUsedAt)}` : 'Never used'}.{t.expiresAt && !expired ? ` Ends ${new Date(t.expiresAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}.` : ''}</p></div>
              {!expired && <Toggle labelHidden label={`${t.name} can be used`} checked={!t.paused} onChange={(on) => void act((v) => v.api.json('POST', `/tokens/${t.id}`, { paused: !on }), on ? `${t.name} is on` : `${t.name} is off`).then(reload)} />}
              <ConfirmButton label="Revoke" small question={`${t.name} loses access for good. If you think the token was stolen, also replace the keys it could read.`} onConfirm={() => void act((v) => v.api.json('DELETE', `/tokens/${t.id}`), 'Token revoked').then(reload)} />
            </li>
          )
        })}</ul> : tokens && <p className="px-5 pb-4 text-ink2">No tokens yet.</p>}
      </Card>
      <Dialog kind="modal" className="wide" open={!!token} onClose={() => setToken(null)} title="Sign in with your token" footer={<><span className="flex-1" /><Button look="primary" onClick={() => setToken(null)}>Done</Button></>}>
        <p className="mb-2 text-ink2">First run this on your computer. It asks for the token.</p>
        <CodeBlock wrap code={signIn} label="Copy command" />
        <p className="mt-4 mb-2 text-ink2">Then copy the token and paste it there. It is shown once, and anyone who has it gets the access you chose.</p>
        {token && <CodeBlock wrap code={token} label="Copy token" />}
      </Dialog>
    </Page>
  )
}

// ------------------------------------------------------------------ activity

export function ActivityPage() {
  const d = useData()
  const [view, setView] = useState<'log' | 'trash'>('log')
  const [who, setWho] = useState<'all' | 'you' | 'tools'>('all')
  const [what, setWhat] = useState<'all' | 'changes' | 'reads' | 'access'>('all')
  const latest = useLive(loadLog)
  const counts = useLive(loadCounts)
  const [older, setOlder] = useState<AuditEntry[]>([])
  const [end, setEnd] = useState(false)
  const [trash, reloadTrash] = useLoad(loadTrash)
  useEffect(reloadTrash, [d])
  const gone = new Map(trash?.map((t) => [t.recordId, t.data]))
  const log = [...(latest ?? []), ...older.filter((o) => !latest?.some((l) => l.id === o.id))]
  const shown = log.filter((l) => (who === 'all' || (who === 'tools') === isTool(l.actor)) && (what === 'all' || (what === 'changes' ? isChange(l.action) : what === 'reads' ? isRead(l.action) : !isChange(l.action) && !isRead(l.action))))
  const more = async () => {
    const list = await loadLog(log.at(-1)!.id).catch((e: unknown) => (toast(message(e), true), null))
    if (!list) return
    setOlder([...older, ...list])
    setEnd(list.length < 200)
  }
  const appOf = (r: Entity) => ('appId' in r ? (nameOf(getVault().get(r.appId) ?? gone.get(r.appId)) ?? '') : '')
  const [restoring, run] = useBusy()
  const restore = (id: string) => void run(() => act(async (v) => {
    const n = await restoreDeleted(v, id)
    toast(n > 1 ? `Restored ${n} items` : 'Restored')
  }))
  return (
    <Page title="Activity" actions={<Segmented label="View" value={view} onChange={setView} options={[{ value: 'log', label: 'Log' }, { value: 'trash', label: 'Trash', count: trash?.length }]} />}>
      {view === 'log' ? (
        <>
          <Card title="Last 26 weeks">{counts && <ActivityGrid wide counts={counts} />}</Card>
          <div className="flex flex-wrap gap-2">
            <Segmented label="Who" value={who} onChange={setWho} options={[{ value: 'all', label: 'Everyone' }, { value: 'you', label: 'You' }, { value: 'tools', label: 'AI tools' }]} />
            <Segmented label="What" value={what} onChange={setWhat} options={[{ value: 'all', label: 'Everything' }, { value: 'changes', label: 'Changes' }, { value: 'reads', label: 'Key reads' }, { value: 'access', label: 'Sign-ins and settings' }]} />
          </div>
          <Card flush>{shown.length ? <div className="pb-3"><LogList entries={shown} gone={gone} /></div> : latest && <Empty title="Nothing here">{log.length ? 'No entry matches these filters.' : undefined}</Empty>}</Card>
          {latest && latest.length >= 200 && !end && <div className="text-center"><Button onClick={() => void more()}>Show older</Button></div>}
        </>
      ) : (
        <Card flush>{trash?.length ? <ul>{trash.map((t) => (
          <li key={t.recordId} className="flex items-center gap-4 border-b border-line py-2 pr-3 pl-5 last:border-0">
            <div className="min-w-0 flex-1"><p className="truncate font-medium">{nameOf(t.data)}</p><p className="text-[0.9rem] text-ink2">{[t.data.kind === 'secret' ? 'Variable' : t.data.kind[0]!.toUpperCase() + t.data.kind.slice(1), appOf(t.data)].filter(Boolean).join(' in ')}</p></div>
            <Button look="quiet" small icon={RotateCcw} disabled={restoring} onClick={() => restore(t.recordId)}>Restore</Button>
          </li>
        ))}</ul> : trash && <Empty title="The trash is empty">Deleted items wait here until you empty it in Settings.</Empty>}</Card>
      )}
    </Page>
  )
}

// ------------------------------------------------------------------ settings

/** Tokens that can only fetch the encrypted backup, for a program that does it every day. */
/** The same file works on your own server and on a hosted one, so nobody is stuck where they started. */
function Move() {
  const [open, setOpen] = useState(false)
  const hosted = FRONT !== BASE
  return (
    <div className="mt-4 border-t border-line pt-4">
      <h3 className="font-medium">{hosted ? 'Move to your own server' : 'Move to another server'}</h3>
      <p className="mt-1 mb-3 text-ink2">{hosted ? 'Vibehangar also runs on your own computer, with the same features.' : 'This vault also works on another computer, or on a hosted Vibehangar.'} A backup takes your apps, keys and files along.</p>
      <Button onClick={() => setOpen(true)}>Show the steps</Button>
      <Dialog kind="modal" open={open} onClose={() => setOpen(false)} title={hosted ? 'Move to your own server' : 'Move to another server'} footer={<><span className="flex-1" /><Button look="primary" onClick={() => setOpen(false)}>Done</Button></>}>
        <ol className="list-decimal space-y-2.5 pl-5 marker:text-ink3">
          <li>Download a backup here, and change nothing here after that.</li>
          <li>{hosted ? <>Start Vibehangar on your own server. <a className="underline underline-offset-3" href="https://github.com/mariojgt/vibehangar#install" target="_blank" rel="noreferrer">How to start it</a></> : 'Open the other Vibehangar, and go to the page that asks for a new master password.'}</li>
          <li>Choose "Restore from a backup file instead" there, and pick the file.</li>
          <li>Sign in with the master password you have now. Look whether your apps, keys and files are there.</li>
          <li>Turn your AI tools on again under Connect AI, and connect them to the new address.</li>
          <li>Add your passkeys and the code from your phone again. They belong to one address, so they stay behind. So do the log, older values and deleted items.</li>
          <li>{hosted ? 'When everything works, delete this vault below.' : 'When everything works, you can stop this server. Keep its data until you are sure.'}</li>
        </ol>
      </Dialog>
    </div>
  )
}

function DailyBackup() {
  const [tokens, reload] = useLoad(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  const [token, setToken] = useState<string | null>(null)
  const [busy, run] = useBusy()
  const mine = tokens?.filter((t) => t.scopes.backup) ?? []
  const url = ADDRESS
  const add = async () => {
    await act(async (v) => setToken(await createBackupToken(v, 'Daily backup')))
    reload()
  }
  return (
    <div className="mt-4 border-t border-line pt-4">
      <h3 className="font-medium">Back up every day</h3>
      <p className="mt-1 mb-3 text-ink2">A small program on your computer or server saves the same encrypted file. Its token can do nothing else, and opens nothing.</p>
      {mine.length > 0 && <ul className="mb-3 space-y-2">{mine.map((t) => (
        <li key={t.id} className="flex items-center gap-3">
          <span className="min-w-0 flex-1"><span className="block font-medium">{t.name}</span><span className="block text-[0.9rem] text-ink2">{t.lastUsedAt ? `Last backup ${ago(t.lastUsedAt)}` : 'Not used yet'}</span></span>
          <ConfirmButton label="Remove" small question={`The program that uses "${t.name}" makes no more backups. The files it saved stay where they are.`} onConfirm={() => void act((v) => v.api.json('DELETE', `/tokens/${t.id}`), 'Token removed').then(reload)} />
        </li>
      ))}</ul>}
      <Button busy={busy} onClick={() => void run(add)}>{mine.length ? 'Add another computer' : 'Set up daily backups'}</Button>
      <Dialog kind="modal" className="wide" open={!!token} onClose={() => setToken(null)} title="Back up every day" footer={<><span className="flex-1" /><Button look="primary" onClick={() => setToken(null)}>Done</Button></>}>
        <p className="mb-2 text-ink2">Run this on the computer that keeps the backups. It needs Node 22 or newer, and asks for the token below.</p>
        <CodeBlock wrap code={`mkdir -p ~/.vibehangar\ncurl -fsSL ${location.origin + FRONT}/cli.mjs -o ~/.vibehangar/cli.mjs\n${CLI} backup login ${url}`} label="Copy commands" />
        <p className="mt-4 mb-2 text-ink2">The token. It is shown once.</p>
        {token && <CodeBlock wrap code={token} label="Copy token" />}
        <p className="mt-4 text-ink2">The first backup is made right away, in the folder vibehangar-backups. Then it shows one more line, which makes your computer do this every day.</p>
      </Dialog>
    </div>
  )
}

export function SettingsPage() {
  const d = useData()
  const s = d.settings
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [recovery, setRecovery] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const [minutes, setMinutes] = useState(String(lockMinutes.get()))
  const last = useLastBackup()
  const [second, reloadSecond] = useLoad(() => getVault().api.json<SecondStep>('GET', '/second'))
  const used = [...new Set([...d.services, ...d.domains].flatMap((x) => (x.cost?.amount ? [x.cost.currency] : [])))].filter((c) => c !== s.currency)

  const change = async () => {
    const weak = passwordProblem(next, ownWords())
    if (weak) return toast(weak, true)
    setBusy(true)
    if (await act((v) => changePassword(v, current, next, knownHere.get()), 'Password changed')) (setCurrent(''), setNext(''), setChanged(true))
    setBusy(false)
  }
  const backup = () => act(async (v) => {
    download(`vibehangar-backup-${dayOf(Date.now())}.json`, await makeBackup(v.api), 'application/json')
    await v.commit([{ id: 'settings', put: { ...v.data.settings, lastBackupAt: Date.now() } }])
  }, 'Backup downloaded')

  return (
    <Page title="Settings">
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Card title="Backup">
            <p className="mb-3 text-ink2">One encrypted file with everything, including stored files. To restore it, start an empty Vibehangar and choose "Restore from a backup file". You need your master password.</p>
            <div className="flex flex-wrap items-center gap-3"><Button look="primary" icon={Download} onClick={() => void backup()}>Download backup</Button><p className="text-ink2">{last ? `Last one ${ago(last)}` : last === null && 'No backup yet'}</p></div>
            <DailyBackup />
            <Move />
          </Card>
          <Card title="Currency">
            <div className="space-y-4">
              <Field label="Main currency" hint={used.length ? 'To keep your rates when you change this, first set the rate of the currency you change to.' : undefined}><Select value={s.currency} onChange={(e) => void saveSettings(changeCurrency(s, e.target.value), 'Saved')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
              {used.map((c) => <Rate key={`${s.currency}${c}`} from={c} to={s.currency} value={s.rates[c]} onSave={(n) => void saveSettings({ rates: { ...s.rates, [c]: n } }, 'Saved')} />)}
              {used.length > 0 && <p className="text-[0.9rem] text-ink2">You set the rates yourself. Vibehangar does not look them up.</p>}
            </div>
          </Card>
          <Card title="Look and lock">
            <div className="space-y-4">
              <Field label="Theme"><div><Segmented<Theme> label="Theme" value={theme.get()} onChange={theme.set} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></div></Field>
              <Field label="Lock when idle" hint="Reloading the page always locks it."><Select value={minutes} onChange={(e) => (setMinutes(e.target.value), lockMinutes.set(Number(e.target.value)))}><option value="5">After 5 minutes</option><option value="15">After 15 minutes</option><option value="60">After 1 hour</option></Select></Field>
              <div><Button icon={LockKeyhole} onClick={() => void act((v) => v.api.json('DELETE', '/sessions', { device: knownHere.get() }), 'Locked everywhere else')}>Lock all other devices</Button><p className="mt-2 text-[0.9rem] text-ink2">Every sign-in also ends by itself after 12 hours.</p></div>
            </div>
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="Master password">
            <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void change())}>
              <Field label="Current password"><PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></Field>
              <Field label="New password" hint={`At least ${MIN_PASSWORD} characters. AI tokens keep working.`}><PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></Field>
              <Button type="submit" busy={busy}>Change password</Button>
            </form>
            {changed && <StillOpen />}
          </Card>
          <SecondStepCard state={second ?? undefined} reload={reloadSecond} />
          <Passkeys />
          <Card title="Recovery key">
            <p className="mb-3 text-ink2">Opens the vault if you forget the password. Create a new one if the old one was lost or seen by someone. The old one stops working, and other devices have to sign in again.</p>
            {recovery ? <>
              <RecoveryKeyBox recoveryKey={recovery} />
              <p className="mt-4 text-ink2">It is shown once. Keep it somewhere other than this computer.</p>
              <Button look="primary" className="mt-3" onClick={() => void saveSettings({ recoveryUnsaved: undefined }, 'Recovery key confirmed').then((ok) => ok && setRecovery(null))}>I saved it somewhere safe</Button>
              <StillOpen />
            </> : <>
              {s.recoveryUnsaved && (
                <div className="mb-4 rounded-xl bg-warn-soft px-4 py-3">
                  <p>Your last recovery key was shown, and then the page was closed or locked before you said that it is saved. If you do not have it, make a new one here.</p>
                  <Button small className="mt-2.5" onClick={() => void saveSettings({ recoveryUnsaved: undefined }, 'Recovery key confirmed')}>I have it</Button>
                </div>
              )}
              <NewRecoveryKey onMade={setRecovery} />
            </>}
          </Card>
          <NewKeys onBackup={backup} />
          <Card title="Trash and history">
            <p className="mb-3 text-ink2">Deleted items and older versions stay, encrypted, so mistakes can be undone. Empty them to remove old values for good.</p>
            <ConfirmButton label="Empty trash and history" question="Deleted items, older versions and deleted files are removed for good. This cannot be undone." onConfirm={() => void act((v) => v.api.json('DELETE', '/revisions'), 'Trash and history emptied')} className="-ml-3" />
          </Card>
          <Card title="Terms">
            <p className="text-ink2">Your keys are encrypted before they are saved. You are responsible for them, and for your password and backups. <TermsLink>Read the terms</TermsLink>{isShared() && <> and the <TermsLink to="privacy">privacy policy</TermsLink></>}</p>
          </Card>
          {/\/v\/[^/]+$/.test(BASE) && <DeleteVault />}
        </div>
      </div>
    </Page>
  )
}

/** Somebody who replaces a password or a recovery key may do so because it was stolen. A thief can have added a way in of their own. */
function StillOpen() {
  const [n] = useLoad(async () => {
    const { api } = getVault()
    const [passkeys, tokens] = await Promise.all([api.json<PasskeyInfo[]>('GET', '/passkeys'), api.json<TokenInfo[]>('GET', '/tokens')])
    return { passkeys: passkeys.length, tokens: tokens.length }
  })
  if (!n || !(n.passkeys + n.tokens)) return null
  const what = [n.passkeys && plural(n.passkeys, 'passkey'), n.tokens && plural(n.tokens, 'token')].filter(Boolean).join(' and ')
  return (
    <p role="note" className="mt-4 rounded-xl bg-warn-soft p-4">{what} still {n.passkeys + n.tokens === 1 ? 'opens' : 'open'} this vault. Remove any you do not know, here and under <a href="#/connect" className="font-medium underline decoration-ink/30 underline-offset-3 hover:decoration-ink">Connect AI</a>. If somebody else may have been in the vault, give it new encryption keys.</p>
  )
}

/** Ways in that need no typing. The password keeps working next to them. */
function Passkeys() {
  const [list, reload] = useLoad(() => getVault().api.json<PasskeyInfo[]>('GET', '/passkeys'))
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [name, setName] = useState(() => deviceName(navigator.userAgent))
  const [error, setError] = useState('')
  const [busy, run] = useBusy()
  const close = () => (setOpen(false), setPassword(''), setError(''), setName(deviceName(navigator.userAgent)))
  const add = async () => {
    setError('')
    try {
      await makePasskey(getVault(), password, name.trim(), accountHere()?.email ?? (BASE.split('/').pop() || 'My vault'), list?.map((p) => p.id) ?? [])
      close()
      toast('Passkey added. Next time you can unlock with it.')
      reload()
    } catch (e) {
      setError(message(e))
    }
  }
  const remove = async (p: PasskeyInfo) => {
    if (!(await act((v) => v.api.json('POST', '/passkeys/remove', { id: p.id }), `${p.name} can no longer open the vault`))) return
    if (passkeyHere.get() === p.id) passkeyHere.clear()
    reload()
  }
  return (
    <Card title="Passkeys">
      <p className="mb-3 text-ink2">Unlock with your fingerprint, your face or a security key. It opens the vault in your browser, as the password does, and the server never sees what opens it. Your password keeps working.</p>
      {!!list?.length && <ul className="mb-3 border-t border-line">{list.map((p) => (
        <li key={p.id} className="flex items-center gap-3 border-b border-line py-2">
          <Fingerprint size={20} className="shrink-0 text-ink2" />
          <div className="min-w-0 flex-1"><p className="truncate font-medium">{p.name}</p><p className="text-[0.9rem] text-ink2">{p.lastUsedAt ? `Last used ${ago(p.lastUsedAt)}` : `Added ${ago(p.createdAt)}`}</p></div>
          <ConfirmButton label="Remove" small question={`${p.name} can no longer open this vault, and devices that signed in with a passkey have to sign in again. Afterwards you can delete the passkey from the device too.`} onConfirm={() => void remove(p)} />
        </li>
      ))}</ul>}
      {canUsePasskeys() ? <Button icon={Fingerprint} onClick={() => setOpen(true)}>Add a passkey</Button> : <p className="text-ink2">Passkeys need a name such as localhost or your own domain. Browsers do not allow them on an address with only numbers, or the browser is too old.</p>}
      <Dialog kind="modal" open={open} onClose={close} stay={busy} title="Add a passkey">
        <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void run(add))}>
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></Field>
          <Field label="Master password" hint="So nobody can do this on a computer you left open." error={error}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          {/^localhost$|\.localhost$/.test(location.hostname) && <p className="rounded-xl bg-warn-soft p-3.5 text-[0.94rem]">A passkey belongs to an address, and every program on this computer that shows a page at localhost has the same one. Only confirm it on this page. Other projects you run could ask for it too.</p>}
          <p className="text-[0.94rem] text-ink2">Many devices copy passkeys to your other devices through Apple, Google or a password manager. Whoever gets into that account could then open this vault too.</p>
          <div className="flex justify-end gap-2"><Button look="quiet" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" look="primary" busy={busy}>Add passkey</Button></div>
        </form>
      </Dialog>
    </Card>
  )
}

function NewRecoveryKey({ onMade }: { onMade: (key: string) => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const make = async () => {
    setBusy(true)
    await act(async (v) => onMade(await replaceRecoveryKey(v, password))) && await saveSettings({ recoveryUnsaved: true })
    setBusy(false)
  }
  return (
    <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void make())}>
      <Field label="Your password" hint="So nobody can do this on a computer you left open."><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
      <Button type="submit" busy={busy}>Create new recovery key</Button>
    </form>
  )
}

/** For when somebody may have the old keys. */
function NewKeys({ onBackup }: { onBackup: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [done, setDone] = useState<number | null>(null)
  const [recovery, setRecovery] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [tokens, reload] = useLoad(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  const busy = done !== null
  useEffect(() => {
    if (!busy) return
    const stay = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', stay)
    return () => removeEventListener('beforeunload', stay)
  }, [busy])
  const close = () => {
    if (recovery && saved) void saveSettings({ recoveryUnsaved: undefined })
    setOpen(false)
    setPassword('')
    setRecovery(null)
    setSaved(false)
    reload()
  }
  const start = async () => {
    setDone(0)
    // Written down first thing, because a page that locks or closes now takes the only copy with it.
    await act(async (v) => setRecovery(await changeLocks(v, password, (p) => (stillHere(), setDone(p))))) && await saveSettings({ recoveryUnsaved: true })
    setDone(null)
  }
  return (
    <Card title="New encryption keys">
      <p className="mb-3 text-ink2">For when someone may have got hold of an AI token or a copy of your vault. Your browser encrypts everything again, and whatever they have stops opening it.</p>
      <Button icon={KeyRound} onClick={() => setOpen(true)}>Change the encryption keys</Button>
      <Dialog kind="modal" open={open} onClose={close} stay={busy || (!!recovery && !saved)} title={recovery ? 'Your vault has new keys' : 'Change the encryption keys'}>
        {recovery ? (
          <>
            <p className="mb-4 text-ink2">Save your new recovery key. The old one no longer works, and this one is shown once.</p>
            <RecoveryKeyBox recoveryKey={recovery} />
            <label className="mt-5 flex min-h-10 cursor-pointer items-center gap-2.5 font-medium"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-[18px] accent-(--c-accent)" />I saved it somewhere safe</label>
            <p className="mt-3 text-ink2">Next, download a fresh backup and delete the old ones, because those still open with the old keys.{tokens?.length ? ' Then connect your AI tools again.' : ''}</p>
            <div className="mt-5 flex justify-end gap-2"><Button icon={Download} onClick={() => void onBackup()}>Download backup</Button><Button look="primary" disabled={!saved} onClick={close}>Done</Button></div>
          </>
        ) : (
          <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void start())}>
            <ul className="list-disc space-y-1.5 pl-5 text-ink2 marker:text-ink3">
              <li>Your password stays the same.</li>
              <li>You get a new recovery key. The old one stops working.</li>
              <li>{tokens?.length ? `Your ${tokens.length === 1 ? 'AI token stops' : `${tokens.length} AI tokens stop`} working. Connect those tools again afterwards.` : 'AI tokens stop working. You have none.'}</li>
              <li>Passkeys stop working. Add them again afterwards.</li>
              <li>Other devices have to sign in again.</li>
            </ul>
            <p className="rounded-xl bg-warn-soft px-4 py-3 text-[0.94rem]">This cannot take back what was already copied. If someone may have read a key, also replace it at the service it belongs to.</p>
            <Field label="Master password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required disabled={busy} /></Field>
            {busy && (
              <div role="status">
                <div className="h-2 overflow-hidden rounded-full bg-ink/8"><svg aria-hidden width="100%" height="8"><rect width={`${Math.round(done * 100)}%`} height="8" rx="4" className="fill-accent transition-[width]" /></svg></div>
                <p className="mt-2 text-[0.9rem] text-ink2">Encrypting everything again. Keep this page open. If it closes, nothing has changed.</p>
              </div>
            )}
            <div className="flex justify-end gap-2"><Button look="quiet" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" look="primary" busy={busy}>Change the keys</Button></div>
          </form>
        )}
      </Dialog>
    </Card>
  )
}

/** Only on a server that holds many vaults: whoever owns one can take it away again. */
function DeleteVault() {
  const [password, setPassword] = useState('')
  const [open, setOpen] = useState(false)
  const remove = async () => {
    if (await act(async (v) => v.api.json('DELETE', '/vault', { currentAuth: await passwordProof(v, password) }))) {
      if (accountHere()) account.clear()
      seen.clear()
      location.assign(`${FRONT}/`)
    }
  }
  return (
    <Card title="Delete this vault">
      <p className="mb-3 text-ink2">Removes everything in it from this server for good: apps, keys, files and log. Download a backup first if you may need it again.</p>
      <Button look="danger" onClick={() => setOpen(true)}>Delete this vault</Button>
      <Dialog kind="modal" open={open} onClose={() => setOpen(false)} title="Delete this vault?">
        <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void remove())}>
          <p className="text-ink2">This cannot be undone. Type your master password to confirm.</p>
          <Field label="Master password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          <div className="flex justify-end gap-2"><Button look="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" look="danger">Delete for good</Button></div>
        </form>
      </Dialog>
    </Card>
  )
}

function Rate({ from, to, value, onSave }: { from: string; to: string; value?: number; onSave: (n: number) => void }) {
  const [v, setV] = useState(value ? String(value) : '')
  const n = readAmount(v, true) ?? NaN
  return (
    <Field label={`1 ${from} in ${to}`}>
      <div className="flex gap-2"><Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="1.00" /><Button disabled={!(n > 0) || n === value} onClick={() => onSave(n)}>Save</Button></div>
    </Field>
  )
}
