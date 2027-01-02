import { ExternalLink } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { CONNECTOR_NAME, readAccount } from '../../shared/connectors.ts'
import { newId } from '../../shared/crypto.ts'
import { addConnection, refresh } from '../../shared/live.ts'
import type { Connection, LinkProvider, Rec } from '../../shared/model.ts'
import { ProviderIcon } from './icons.tsx'
import { act, getVault, message } from './store.ts'
import { Button, CodeBlock, Dialog, Ext, Field, Input, PasswordInput } from './ui.tsx'

const GITHUB = (org: string) => `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'Vibehangar', description: 'Reads builds, security alerts and costs', expires_in: '90', ...(org && { target_name: org }),
  contents: 'read', actions: 'read', statuses: 'read', issues: 'read', pull_requests: 'read', vulnerability_alerts: 'read', secrets: 'read', ...(org ? { organization_administration: 'read' } : { plan: 'read' }),
})}`
const POLICY = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'ce:GetCostAndUsage', Resource: '*' }] }, null, 2)

interface Guide { gives: string; link: (scope: string) => string; open: string; steps: ReactNode[]; note: string; scope: string; scopeHint: string }
export const GUIDE: Record<LinkProvider, Guide> = {
  github: {
    gives: 'Builds, pull requests, security alerts, the names of Actions secrets and what Actions and Packages cost', link: GITHUB, open: 'Create the token on GitHub',
    steps: ['The page opens with the right permissions filled in, all of them read only.', <>Under <strong className="font-medium text-ink">Repository access</strong>, choose "All repositories" or the ones you want to see.</>, 'Create the token and paste it here.'],
    note: 'This token can read your code, your alerts and the names of your Actions secrets. GitHub shows their values to nobody. It cannot change anything.', scope: 'Organization', scopeHint: 'Leave empty for your own account. Fill it in before you open the link.',
  },
  vercel: {
    gives: 'Releases, addresses, domains, the names of your variables and real charges for each project', link: () => 'https://vercel.com/account/settings/tokens', open: 'Create the token on Vercel',
    steps: ['Give it a name and choose your team as the scope.', 'Set an end date, create it and paste it here.'],
    note: 'Vercel has no read-only tokens, so this one could also make changes. Vibehangar only reads. Costs need a paid team.', scope: 'Team', scopeHint: 'Only needed when the token can see several teams.',
  },
  netlify: {
    gives: 'Releases, addresses, the names of your variables and the plan you are on', link: () => 'https://app.netlify.com/user/applications#personal-access-tokens', open: 'Create the token on Netlify',
    steps: ['Choose "New access token" and give it a name.', 'Set an end date, create it and paste it here.'],
    note: 'Netlify has no read-only tokens, so this one could also make changes. Vibehangar only reads. Netlify does not share costs, so you type those in yourself.', scope: 'Team', scopeHint: 'Only needed when the token can see several teams.',
  },
  aws: {
    gives: 'What each AWS service really charged in the last 12 months', link: () => 'https://console.aws.amazon.com/iam/home#/users/create', open: 'Create a user in AWS',
    steps: ['Create a user without access to the console, with only the policy below.', 'Open the user, choose "Create access key", and paste both parts here.', 'If you never used Cost Explorer, open it once in the billing console. AWS needs about a day to prepare it.'],
    note: 'AWS charges you $0.01 each time the costs are read. By itself Vibehangar does that once a day at most, and only while it is open.', scope: 'Name for this account', scopeHint: 'Helps when you have more than one.',
  },
  sentry: {
    gives: 'Open errors, how often they happen and how many people they hit', link: () => 'https://sentry.io/settings/account/api/auth-tokens/', open: 'Create the token on Sentry',
    steps: ['Create a token with these permissions set to "Read": Project, Issue & Event, and Organization.', 'Paste it here.'],
    note: 'With those permissions the token can only read.', scope: 'Organization', scopeHint: 'Only needed when the token can see several organizations.',
  },
}

/** Asks for a token and checks it with the provider before anything is saved. With `existing` it replaces the saved one. */
export function ConnectDialog({ provider, existing, onClose }: { provider: LinkProvider | null; existing?: Rec<Connection>; onClose: () => void }) {
  const name = provider && CONNECTOR_NAME[provider]
  return <Dialog kind="sheet" open={!!provider} onClose={onClose} title={existing ? `New token for ${existing.name}` : `Connect ${name ?? ''}`}>{provider && <ConnectForm provider={provider} existing={existing} onClose={onClose} />}</Dialog>
}
function ConnectForm({ provider, existing, onClose }: { provider: LinkProvider; existing?: Rec<Connection>; onClose: () => void }) {
  const g = GUIDE[provider]
  const aws = provider === 'aws'
  const [token, setToken] = useState('')
  const [keyId, setKeyId] = useState('')
  const [scope, setScope] = useState(existing?.scope ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Chosen once, so that a second try after a lost answer does not connect it twice.
  const [id] = useState(() => existing?.id ?? newId())
  const save = async () => {
    setBusy(true)
    setError(null)
    const secret = aws ? JSON.stringify({ accessKeyId: keyId.trim(), secretAccessKey: token.trim() }) : token.trim()
    try {
      const first = await readAccount(provider, secret, { scope })
      const ok = await act(async (v) => {
        const saved = v.data.connections.find((x) => x.id === id)
        if (!saved && !existing) return addConnection(v, newId, { id, provider, scope, secret, first })
        if (!saved) throw new Error('This account was disconnected somewhere else.')
        const { id: _, rev: _r, updatedAt: _u, hasSecret: _h, ...c } = saved
        await v.commit([{ id, put: { ...c, scope: scope.trim() || undefined }, secret }])
        // AWS bills each look, and the check above was one.
        if (!aws) await refresh(getVault(), id)
      }, existing ? 'Token replaced' : `${CONNECTOR_NAME[provider]} connected`)
      if (ok) onClose()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="space-y-5" onSubmit={(e) => (e.preventDefault(), void save())}>
      <div className="flex items-center gap-4"><ProviderIcon id={provider} size={52} /><p className="text-ink2">{g.gives}.</p></div>
      <Field label={`${g.scope} (optional)`} hint={g.scopeHint}><Input value={scope} onChange={(e) => setScope(e.target.value)} maxLength={80} /></Field>
      <div>
        <Ext href={g.link(scope.trim())} className="inline-flex h-10 items-center gap-2 rounded-lg bg-surface px-3.5 font-medium no-underline! shadow-card transition-shadow hover:shadow-card-hover"><ExternalLink size={16} />{g.open}</Ext>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-ink2">{g.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        {aws && <div className="mt-3"><CodeBlock code={POLICY} label="Copy policy" /></div>}
      </div>
      {aws && <Field label="Access key ID"><Input value={keyId} onChange={(e) => setKeyId(e.target.value)} required className="font-mono" /></Field>}
      <Field label={aws ? 'Secret access key' : 'Token'} error={error}><PasswordInput value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" /></Field>
      <p className="rounded-xl bg-sunken px-4 py-3 text-[0.95rem] text-ink2">{g.note} It is encrypted here like your other keys, and your browser talks to {CONNECTOR_NAME[provider]} directly. The Vibehangar server never sees it.</p>
      <div className="flex justify-end gap-2"><Button look="quiet" onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy}>{existing ? 'Replace token' : 'Check and connect'}</Button></div>
    </form>
  )
}
