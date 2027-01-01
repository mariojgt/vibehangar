import { Download, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AuditEntry, Revision, SecretsScope, TokenInfo } from '../../../shared/api.ts'
import { changePassword, createToken, replaceRecoveryKey } from '../../../shared/auth.ts'
import type { Entity } from '../../../shared/model.ts'
import { CURRENCIES, MIN_PASSWORD, RecoveryKeyBox } from '../gate.tsx'
import { act, getVault, lockMinutes, message, saveSettings, theme, toast, useData, type Theme } from '../store.ts'
import { ago, Button, Card, CodeBlock, ConfirmButton, Dialog, download, Empty, Field, Input, Page, PasswordInput, Segmented, Select, Tag } from '../ui.tsx'

/** Loads something from the server and keeps it fresh after `reload`. */
function useLoad<T>(load: () => Promise<T>): [T | null, () => void] {
  const [v, setV] = useState<T | null>(null)
  const reload = () => void load().then(setV, (e: unknown) => toast(message(e), true))
  useEffect(reload, [])
  return [v, reload]
}

// ------------------------------------------------------------------ connect AI

const SECRETS: Record<SecretsScope, { label: string; text: string }> = {
  use: { label: 'Use, without showing them', text: 'It can save keys and write .env files. The tools only return key names. An AI with access to your files could still open a .env it wrote.' },
  none: { label: 'No access', text: 'It sees names, services and costs. It never receives the key that decrypts values.' },
  reveal: { label: 'Show values', text: 'Values can appear in the AI conversation, which usually means they are sent to the AI provider.' },
}

export function ConnectPage() {
  const [tokens, reload] = useLoad(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  const [name, setName] = useState('Claude Code')
  const [write, setWrite] = useState(true)
  const [secrets, setSecrets] = useState<SecretsScope>('use')
  const [days, setDays] = useState('90')
  const [token, setToken] = useState<string | null>(null)
  const url = location.origin
  const add = async () => {
    await act(async (v) => setToken(await createToken(v, name.trim(), { write, secrets }, days ? Date.now() + Number(days) * 86400000 : null)))
    reload()
  }
  return (
    <Page title="Connect AI" sub="Your AI tools read and update App Tracker through a small program on your computer. It decrypts there, so the server still only sees encrypted data.">
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card title="1. Create a token">
          <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void add())}>
            <Field label="Name" hint="Shown in the activity log."><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Apps, services and costs"><Select value={String(write)} onChange={(e) => setWrite(e.target.value === 'true')}><option value="true">Read and edit</option><option value="false">Read only</option></Select></Field>
              <Field label="Stops working after"><Select value={days} onChange={(e) => setDays(e.target.value)}><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never</option></Select></Field>
            </div>
            <Field label="Secret values" hint={SECRETS[secrets].text}><Select value={secrets} onChange={(e) => setSecrets(e.target.value as SecretsScope)}>{(['use', 'none', 'reveal'] as const).map((s) => <option key={s} value={s}>{SECRETS[s].label}</option>)}</Select></Field>
            <Button type="submit" look="primary">Create token</Button>
          </form>
        </Card>
        <Card title="2. Set it up on your computer">
          <div className="space-y-4">
            <div><p className="mb-1.5 font-medium">Get the program and sign in</p><p className="mb-2 text-ink2">Needs Node 22 or newer. It asks for the token.</p><CodeBlock wrap code={`mkdir -p ~/.app-tracker\ncurl -fsSL ${url}/cli.mjs -o ~/.app-tracker/cli.mjs\nnode ~/.app-tracker/cli.mjs login ${url}`} /></div>
            <div><p className="mb-1.5 font-medium">Claude Code</p><CodeBlock wrap code="claude mcp add --scope user app-tracker -- node ~/.app-tracker/cli.mjs mcp" /></div>
            <div><p className="mb-1.5 font-medium">Cursor, Claude Desktop and others</p><p className="mb-2 text-ink2">Use the full path to your home folder.</p><CodeBlock wrap code={JSON.stringify({ mcpServers: { 'app-tracker': { command: 'node', args: ['/Users/you/.app-tracker/cli.mjs', 'mcp'] } } }, null, 2)} /></div>
          </div>
        </Card>
      </div>
      <Card title="3. Bring in your apps">
        <p className="mb-3 max-w-[75ch] text-ink2">Ask your AI tool: <strong className="font-medium text-ink">"Scan my projects folder with App Tracker, show me what you found, then save it."</strong> Or use the command line. The first command only looks, the second one saves.</p>
        <CodeBlock wrap code={'node ~/.app-tracker/cli.mjs scan ~/code\nnode ~/.app-tracker/cli.mjs scan ~/code --save'} />
      </Card>
      <Card title="Tokens" flush>
        {tokens?.length ? <ul>{tokens.map((t) => {
          const expired = t.expiresAt !== null && t.expiresAt < Date.now()
          return (
            <li key={t.id} className="flex items-center gap-4 border-b border-line py-2.5 pr-3 pl-5 last:border-0">
              <div className="min-w-0 flex-1"><p className="flex items-center gap-2 font-medium">{t.name}{expired && <Tag tone="bad">Expired</Tag>}</p><p className="text-[0.9rem] text-ink2">{t.scopes.write ? 'Can edit' : 'Read only'}. Secrets: {SECRETS[t.scopes.secrets].label.toLowerCase()}. {t.lastUsedAt ? `Last used ${ago(t.lastUsedAt)}` : 'Never used'}.{t.expiresAt && !expired ? ` Ends ${new Date(t.expiresAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}.` : ''}</p></div>
              <ConfirmButton label="Revoke" small question={`${t.name} loses access at once. If you think the token was stolen, also replace the keys it could read.`} onConfirm={() => void act((v) => v.api.json('DELETE', `/tokens/${t.id}`), 'Token revoked').then(reload)} />
            </li>
          )
        })}</ul> : tokens && <p className="px-5 pb-4 text-ink2">No tokens yet.</p>}
      </Card>
      <Dialog kind="modal" className="wide" open={!!token} onClose={() => setToken(null)} title="Copy your token" footer={<><span className="flex-1" /><Button look="primary" onClick={() => setToken(null)}>Done</Button></>}>
        <p className="mb-3 text-ink2">It is shown once. Paste it when the login command asks for it. Anyone who has it gets the access you chose.</p>
        {token && <CodeBlock wrap code={token} label="Copy token" />}
      </Dialog>
    </Page>
  )
}

// ------------------------------------------------------------------ activity

const ACTIONS: Record<string, string> = {
  'vault.created': 'created the vault', login: 'signed in', 'login.recovery': 'signed in with the recovery key', 'login.failed': 'tried a wrong password',
  'record.created': 'added', 'record.updated': 'changed', 'record.deleted': 'deleted', 'record.restored': 'restored', 'secret.read': 'read the value of', 'file.read': 'downloaded',
  'token.created': 'created a token', 'token.revoked': 'revoked a token', 'password.changed': 'changed the password', 'recovery.changed': 'replaced the recovery key',
  'backup.downloaded': 'downloaded a backup', 'backup.restored': 'restored a backup', 'history.cleared': 'emptied the trash and history',
}
const nameOf = (r: Entity | undefined) => (!r ? undefined : r.kind === 'secret' ? r.key : r.kind === 'task' ? r.title : r.kind === 'settings' ? 'settings' : r.name)

export function ActivityPage() {
  const d = useData()
  const [view, setView] = useState<'log' | 'trash'>('log')
  const [log, reloadLog] = useLoad(() => getVault().api.json<AuditEntry[]>('GET', '/audit'))
  const [trash, reloadTrash] = useLoad(async () => {
    const v = getVault()
    const list = await v.api.json<Revision[]>('GET', '/revisions')
    return Promise.all(list.map(async (r) => ({ ...r, data: await v.openRevision(r) })))
  })
  useEffect(() => (reloadLog(), reloadTrash()), [d])
  const gone = new Map(trash?.map((t) => [t.recordId, t.data]))
  const describe = (ids: string[]) => {
    const names = ids.map((id) => nameOf(getVault().get(id) ?? gone.get(id)) ?? 'a deleted item')
    return names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ')
  }
  const appOf = (r: Entity) => ('appId' in r ? (nameOf(getVault().get(r.appId) ?? gone.get(r.appId)) ?? '') : '')
  /** An app comes back together with what was inside it. */
  const restore = (t: { recordId: string; data: Entity }) => {
    const items = trash!.filter((x) => x.recordId === t.recordId || (t.data.kind === 'app' && 'appId' in x.data && x.data.appId === t.recordId) || (t.data.kind === 'environment' && 'environmentId' in x.data && x.data.kind === 'secret' && x.data.environmentId === t.recordId))
    void act(async (v) => {
      await v.api.json('POST', '/revisions/restore', { items: items.map((x) => ({ id: x.recordId, rev: x.rev })) })
      await v.sync()
    }, items.length > 1 ? `Restored ${items.length} items` : 'Restored')
  }
  return (
    <Page title="Activity" actions={<Segmented label="View" value={view} onChange={setView} options={[{ value: 'log', label: 'Log' }, { value: 'trash', label: 'Trash', count: trash?.length }]} />}>
      {view === 'log' ? (
        <Card flush>{log?.length ? <ul>{log.map((l) => (
          <li key={l.id} className="flex items-baseline gap-4 border-b border-line px-5 py-2.5 last:border-0">
            <p className="min-w-0 flex-1"><strong className="font-semibold">{l.actor}</strong> <span className={l.action === 'login.failed' ? 'text-danger' : ''}>{ACTIONS[l.action] ?? l.action}</span>{!l.action.startsWith('token.') && l.recordIds.length > 0 && <> <span className="text-ink2">{describe(l.recordIds)}</span></>}</p>
            <time dateTime={new Date(l.at).toISOString()} title={new Date(l.at).toLocaleString()} className="shrink-0 text-[0.9rem] text-ink3 tabular-nums">{ago(l.at)}</time>
          </li>
        ))}</ul> : log && <Empty title="Nothing yet" />}</Card>
      ) : (
        <Card flush>{trash?.length ? <ul>{trash.map((t) => (
          <li key={t.recordId} className="flex items-center gap-4 border-b border-line py-2 pr-3 pl-5 last:border-0">
            <div className="min-w-0 flex-1"><p className="truncate font-medium">{nameOf(t.data)}</p><p className="text-[0.9rem] text-ink2">{[t.data.kind === 'secret' ? 'Variable' : t.data.kind[0]!.toUpperCase() + t.data.kind.slice(1), appOf(t.data)].filter(Boolean).join(' in ')}</p></div>
            <Button look="quiet" small icon={RotateCcw} onClick={() => restore(t)}>Restore</Button>
          </li>
        ))}</ul> : trash && <Empty title="The trash is empty">Deleted items wait here until you empty it in Settings.</Empty>}</Card>
      )}
    </Page>
  )
}

// ------------------------------------------------------------------ settings

export function SettingsPage() {
  const d = useData()
  const s = d.settings
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [recovery, setRecovery] = useState<string | null>(null)
  const [minutes, setMinutes] = useState(String(lockMinutes.get()))
  const used = [...new Set([...d.services, ...d.domains].flatMap((x) => (x.cost?.amount ? [x.cost.currency] : [])))].filter((c) => c !== s.currency)

  const change = async () => {
    if (next.length < MIN_PASSWORD) return toast(`Use at least ${MIN_PASSWORD} characters.`, true)
    setBusy(true)
    if (await act((v) => changePassword(v, current, next), 'Password changed')) (setCurrent(''), setNext(''))
    setBusy(false)
  }
  const backup = () => act(async (v) => {
    download(`app-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await v.api.json('GET', '/backup')), 'application/json')
    await v.commit([{ id: 'settings', put: { ...v.data.settings, lastBackupAt: Date.now() } }])
  }, 'Backup downloaded')

  return (
    <Page title="Settings">
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Card title="Backup">
            <p className="mb-3 text-ink2">One encrypted file with everything, including stored files. To restore it, start an empty App Tracker and choose "Restore from a backup file". You need your master password.</p>
            <div className="flex flex-wrap items-center gap-3"><Button look="primary" icon={Download} onClick={() => void backup()}>Download backup</Button><p className="text-ink2">{s.lastBackupAt ? `Last one ${ago(s.lastBackupAt)}` : 'No backup yet'}</p></div>
          </Card>
          <Card title="Currency">
            <div className="space-y-4">
              <Field label="Main currency" hint={s.currency !== 'USD' || used.length ? 'Check the rates below after changing this.' : undefined}><Select value={s.currency} onChange={(e) => void saveSettings({ currency: e.target.value, rates: {} }, 'Saved')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
              {used.map((c) => <Rate key={`${s.currency}${c}`} from={c} to={s.currency} value={s.rates[c]} onSave={(n) => void saveSettings({ rates: { ...s.rates, [c]: n } }, 'Saved')} />)}
              {used.length > 0 && <p className="text-[0.9rem] text-ink2">You set the rates yourself, because App Tracker never contacts other services.</p>}
            </div>
          </Card>
          <Card title="Look and lock">
            <div className="space-y-4">
              <Field label="Theme"><div><Segmented<Theme> label="Theme" value={theme.get()} onChange={theme.set} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></div></Field>
              <Field label="Lock when idle" hint="Reloading the page always locks it."><Select value={minutes} onChange={(e) => (setMinutes(e.target.value), lockMinutes.set(Number(e.target.value)))}><option value="5">After 5 minutes</option><option value="15">After 15 minutes</option><option value="60">After 1 hour</option></Select></Field>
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
          </Card>
          <Card title="Recovery key">
            <p className="mb-3 text-ink2">Opens the vault if you forget the password. Create a new one if the old one was lost or seen by someone. The old one stops working.</p>
            {recovery ? <RecoveryKeyBox recoveryKey={recovery} /> : <Button onClick={() => void act(async (v) => setRecovery(await replaceRecoveryKey(v)))}>Create new recovery key</Button>}
          </Card>
          <Card title="Trash and history">
            <p className="mb-3 text-ink2">Deleted items and older versions stay, encrypted, so mistakes can be undone. Empty them to remove old values for good.</p>
            <ConfirmButton label="Empty trash and history" question="Deleted items, older versions and deleted files are removed for good. This cannot be undone." onConfirm={() => void act((v) => v.api.json('DELETE', '/revisions'), 'Trash and history emptied')} className="-ml-3" />
          </Card>
        </div>
      </div>
    </Page>
  )
}

function Rate({ from, to, value, onSave }: { from: string; to: string; value?: number; onSave: (n: number) => void }) {
  const [v, setV] = useState(value ? String(value) : '')
  const n = Number(v.replace(',', '.'))
  return (
    <Field label={`1 ${from} in ${to}`}>
      <div className="flex gap-2"><Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="1.00" /><Button disabled={!(n > 0) || n === value} onClick={() => onSave(n)}>Save</Button></div>
    </Field>
  )
}
