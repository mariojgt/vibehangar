import { ExternalLink } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { BY_PROGRAM, CONNECTOR_NAME, readAccount, type LiveResult } from '../../shared/connectors.ts'
import { newId } from '../../shared/crypto.ts'
import { addConnection, connectedAs, refresh, replaceToken } from '../../shared/live.ts'
import type { Connection, LinkProvider, Rec } from '../../shared/model.ts'
import { ProviderIcon } from './icons.tsx'
import { act, getVault, message } from './store.ts'
import { Button, CodeBlock, Dialog, Ext, Field, Input, PasswordInput } from './ui.tsx'

const GITHUB = (org: string) => `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'Vibehangar', description: 'Reads builds, security alerts and costs', expires_in: '90', ...(org && { target_name: org }),
  contents: 'read', actions: 'read', statuses: 'read', issues: 'read', pull_requests: 'read', vulnerability_alerts: 'read', secrets: 'read', ...(org ? { organization_administration: 'read' } : { plan: 'read' }),
})}`
/** Opens the form with these four filled in. They can only read. */
const CLOUDFLARE = `https://dash.cloudflare.com/profile/api-tokens?${new URLSearchParams({ permissionGroupKeys: JSON.stringify(['account_settings', 'page', 'workers_scripts', 'zone'].map((key) => ({ key, type: 'read' }))), accountId: '*', zoneId: 'all', name: 'Vibehangar' })}`
const POLICY = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'ce:GetCostAndUsage', Resource: '*' }] }, null, 2)

interface Guide { gives: string; link: (scope: string) => string; open: string; steps: ReactNode[]; note: string; scope: string; scopeHint: string }
export const GUIDE: Record<LinkProvider, Guide> = {
  github: {
    gives: 'Builds, pull requests, security alerts, the names of Actions secrets and what Actions and Packages cost', link: GITHUB, open: 'Create the token on GitHub',
    steps: ['The page opens with the right permissions filled in, all of them read only.', <>Under <strong className="font-medium text-ink">Repository access</strong>, choose "All repositories" or the ones you want to see.</>, 'Create the token and paste it here.'],
    note: 'This token can read your code, your alerts and the names of your Actions secrets. GitHub shows their values to nobody. It cannot change anything.', scope: 'Organization', scopeHint: 'Leave empty for your own account. Fill it in before you open the link.',
  },
  gitlab: {
    gives: 'Pipelines, open merge requests and issues of your projects on gitlab.com', link: () => `https://gitlab.com/-/user_settings/personal_access_tokens?${new URLSearchParams({ name: 'Vibehangar', scopes: 'read_api' })}`, open: 'Create the token on GitLab',
    steps: ['The page opens with the permission "read_api" filled in, which can only read.', 'Set an end date, create it and paste it here.'],
    note: 'This token can read your code and your projects. It cannot change anything.', scope: 'Group', scopeHint: 'Leave empty for all projects that you are a member of.',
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
  cloudflare: {
    gives: 'Workers, Pages projects with their releases and the names of their variables, and your domains', link: () => CLOUDFLARE, open: 'Create the token on Cloudflare',
    steps: ['The page opens with four permissions filled in, all of them read only: Account Settings, Cloudflare Pages, Workers Scripts and Zone.', 'Choose "Continue to summary", create the token and paste it here.'],
    note: 'With those permissions the token can only read.', scope: 'Account', scopeHint: 'Only needed when the token can see several accounts.',
  },
  supabase: {
    gives: 'Your databases, the plan, and which free ones were paused', link: () => 'https://supabase.com/dashboard/account/tokens', open: 'Create the token on Supabase',
    steps: ['Create a token that is limited to your organization. Give it "Read only" for Projects, Organizations and Organization settings.', 'Set an end date, create it and paste it here.'],
    note: 'A token without such limits can change everything in your Supabase account, so choose the limited one. Vibehangar only reads.', scope: 'Organization', scopeHint: 'Only needed when the token can see several organizations.',
  },
  render: {
    gives: 'Services, releases, the names of your variables and what is suspended', link: () => 'https://dashboard.render.com/u/settings#api-keys', open: 'Create the key on Render',
    steps: ['Create an API key. If Render asks what it may do, choose only reading.', 'Paste it here.'],
    note: 'A key without limits could also make changes. Vibehangar only reads, and throws away the values of your variables at once.', scope: 'Workspace', scopeHint: 'Only needed when the key can see several workspaces.',
  },
  digitalocean: {
    gives: 'Apps with their releases and the names of their variables, servers, domains and what you were really charged', link: () => 'https://cloud.digitalocean.com/account/api/tokens/new', open: 'Create the token on DigitalOcean',
    steps: ['Give it a name and an end date, and choose "Read Only".', 'Create it and paste it here.'],
    note: 'This token can only read.', scope: '', scopeHint: '',
  },
  aws: {
    gives: 'What each AWS service really charged in the last 12 months', link: () => 'https://console.aws.amazon.com/iam/home#/users/create', open: 'Create a user in AWS',
    steps: ['Create a user without access to the console, with only the policy below.', 'Open the user, choose "Create access key", and paste both parts here.', 'If you never used Cost Explorer, open it once in the billing console. AWS needs about a day to prepare it.'],
    note: 'AWS charges you $0.01 each time the costs are read. By itself Vibehangar does that once a day at most, and only while it is open.', scope: '', scopeHint: '',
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
  const program = BY_PROGRAM.has(provider)
  const [token, setToken] = useState('')
  const [keyId, setKeyId] = useState('')
  const [scope, setScope] = useState(existing?.scope ?? '')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Chosen once, so that a second try after a lost answer does not connect it twice.
  const [id] = useState(() => existing?.id ?? newId())
  const [another] = useState(newId)
  /** The token works, but it belongs to an account that nobody expected here. */
  const [other, setOther] = useState<{ first: LiveResult; saved?: Rec<Connection>; was?: string } | null>(null)
  const secret = aws ? JSON.stringify({ accessKeyId: keyId.trim(), secretAccessKey: token.trim() }) : token.trim()
  // AWS does not say which account it is, so the name you give it stands in for that.
  const part = aws && !existing ? name : scope
  const check = async () => {
    setBusy(true)
    setError(null)
    try {
      if (program) return await save()
      const first = await readAccount(provider, secret, { scope: part })
      const d = getVault().data
      const saved = connectedAs(d, provider, first.account, id)
      const was = existing && !aws ? d.live.find((l) => l.connectionId === id && l.at)?.account : undefined
      if (saved || (was && was !== first.account)) setOther({ first, saved, was })
      else await save(first)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const save = async (first?: LiveResult, into: { id: string; existing?: Rec<Connection> } = { id, existing }) => {
    setBusy(true)
    setError(null)
    const { id: at, existing: old } = into
    try {
      const ok = await act(async (v) => {
        const saved = v.data.connections.find((x) => x.id === at)
        if (!saved && !old) return addConnection(v, newId, { id: at, provider, name, scope: part, secret, first })
        await replaceToken(v, at, secret, part)
        // AWS bills each look, and the check above was one.
        if (!aws && !program) await refresh(getVault(), at)
      }, old ? 'Token replaced' : program ? `Saved. Your computer reads ${CONNECTOR_NAME[provider]} next.` : `${CONNECTOR_NAME[provider]} connected`)
      if (ok) onClose()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  if (other) {
    const { first, saved, was } = other
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-4"><ProviderIcon id={provider} size={52} /><h3 className="font-display text-[1.2rem] font-semibold tracking-[-0.01em]">{saved ? 'This account is connected already' : 'This is another account'}</h3></div>
        <p className="text-ink2">{saved
          ? <>The token works. It belongs to <strong className="font-medium text-ink">{first.account}</strong>, which you connected as {saved.name}.</>
          : <>The token works. It belongs to <strong className="font-medium text-ink">{first.account}</strong>, and {existing!.name} was <strong className="font-medium text-ink">{was}</strong> until now.</>}</p>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {saved
            ? <><Button look="primary" busy={busy} onClick={() => void save(first, { id: saved.id, existing: saved })}>Use this token for {saved.name}</Button>{!existing && <Button disabled={busy} onClick={() => void save(first)}>Connect it a second time</Button>}</>
            : <><Button look="primary" busy={busy} onClick={() => void save(first, { id: another })}>Add it as another account</Button><Button disabled={busy} onClick={() => void save(first)}>Replace {was} with it</Button></>}
          <Button look="quiet" disabled={busy} onClick={() => (setOther(null), setToken(''))}>Use another token</Button>
        </div>
      </div>
    )
  }
  return (
    <form className="space-y-5" onSubmit={(e) => (e.preventDefault(), void check())}>
      <div className="flex items-center gap-4"><ProviderIcon id={provider} size={52} /><p className="text-ink2">{g.gives}.</p></div>
      {!existing && <Field label="Name (optional)" hint="Helps when you have several, such as Work or Client."><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>}
      {g.scope && <Field label={`${g.scope} (optional)`} hint={g.scopeHint}><Input value={scope} onChange={(e) => setScope(e.target.value)} maxLength={80} /></Field>}
      <div>
        <Ext href={g.link(scope.trim())} className="inline-flex h-10 items-center gap-2 rounded-lg bg-surface px-3.5 font-medium no-underline! shadow-card transition-shadow hover:shadow-card-hover"><ExternalLink size={16} />{g.open}</Ext>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-ink2">{g.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        {aws && <div className="mt-3"><CodeBlock code={POLICY} label="Copy policy" /></div>}
      </div>
      {aws && <Field label="Access key ID"><Input value={keyId} onChange={(e) => setKeyId(e.target.value)} required className="font-mono" /></Field>}
      <Field label={aws ? 'Secret access key' : 'Token'} error={error}><PasswordInput value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" /></Field>
      <p className="rounded-xl bg-sunken px-4 py-3 text-[0.95rem] text-ink2">{g.note} It is encrypted here like your other keys, and {program ? `the Vibehangar program on your computer talks to ${CONNECTOR_NAME[provider]} directly, because ${CONNECTOR_NAME[provider]} does not answer web pages` : `your browser talks to ${CONNECTOR_NAME[provider]} directly`}. The Vibehangar server never sees it.</p>
      <div className="flex justify-end gap-2"><Button look="quiet" onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy}>{existing ? 'Replace token' : program ? 'Save and connect' : 'Check and connect'}</Button></div>
    </form>
  )
}
