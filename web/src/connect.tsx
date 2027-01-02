import { ExternalLink, FileKey } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { BY_PROGRAM, CONNECTOR_NAME, googleKey, readAccount, type LiveResult } from '../../shared/connectors.ts'
import { newId } from '../../shared/crypto.ts'
import { addConnection, connectedAs, refresh, replaceToken } from '../../shared/live.ts'
import type { Connection, LinkProvider, Rec } from '../../shared/model.ts'
import { ProviderIcon } from './icons.tsx'
import { act, getVault, message } from './store.ts'
import { Button, CodeBlock, cx, Dialog, Ext, Field, Input, PasswordInput } from './ui.tsx'

const GITHUB = (org: string) => `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'Vibehangar', description: 'Reads builds, security alerts and costs', expires_in: '90', ...(org && { target_name: org }),
  contents: 'read', actions: 'read', statuses: 'read', issues: 'read', pull_requests: 'read', vulnerability_alerts: 'read', secrets: 'read', ...(org ? { organization_administration: 'read' } : { plan: 'read' }),
})}`
/** Opens the form with these four filled in. They can only read. */
const CLOUDFLARE = `https://dash.cloudflare.com/profile/api-tokens?${new URLSearchParams({ permissionGroupKeys: JSON.stringify(['account_settings', 'page', 'workers_scripts', 'zone', 'billing', 'account_analytics', 'd1'].map((key) => ({ key, type: 'read' }))), accountId: '*', zoneId: 'all', name: 'Vibehangar' })}`
const POLICY = JSON.stringify({
  Version: '2012-10-17',
  Statement: [{
    Effect: 'Allow', Resource: '*',
    Action: ['ce:GetCostAndUsage', ...['ListApps', 'GetApp', 'ListEnvironments', 'ListAliases', 'ListDeploymentsForApp', 'ListDomainAssociationsForApp', 'ListEnvironmentVariables'].map((x) => `amplifygen3:${x}`), ...['ListApps', 'ListBranches', 'ListJobs', 'ListDomainAssociations'].map((x) => `amplify:${x}`)],
  }],
}, null, 2)

const GOOGLE_APIS = `https://console.cloud.google.com/flows/enableapi?${new URLSearchParams({ apiid: 'analyticsdata.googleapis.com,analyticsadmin.googleapis.com,searchconsole.googleapis.com' })}`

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
    gives: 'Workers and Pages projects with their releases, the names of their variables, failed builds, requests and databases, your domains, and what your plans cost', link: () => CLOUDFLARE, open: 'Create the token on Cloudflare',
    steps: ['The page opens with seven permissions filled in, all of them read only: Account Settings, Cloudflare Pages, Workers Scripts, Zone, Billing, Account Analytics and D1.', 'To hear about failed builds of your Workers, add "Workers Builds Configuration: Read" yourself. The link cannot do that.', 'Choose "Continue to summary", create the token and paste it here.'],
    note: 'With those permissions the token can only read. What you use beyond a plan is not part of the cost, because Cloudflare does not share it.', scope: 'Account', scopeHint: 'Only needed when the token can see several accounts.',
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
  railway: {
    gives: 'Projects with their services, releases, addresses and the names of your variables', link: () => 'https://railway.com/account/tokens', open: 'Create the token on Railway',
    steps: ['Give it a name and choose your workspace, so that it sees nothing else.', 'Create it and paste it here. The token of a project does not work.'],
    note: 'Railway has no tokens that can only read, so keep this one nowhere else. Vibehangar only reads, and never asks for the values of your variables.', scope: 'Workspace', scopeHint: 'Only needed when the token sees several workspaces.',
  },
  neon: {
    gives: 'Your databases, how big they are and when they were last used', link: () => 'https://console.neon.tech/app/settings/api-keys', open: 'Create the key on Neon',
    steps: ['Create an API key and give it a name.', 'Paste it here.'],
    note: 'Neon has no keys that can only read, so keep this one nowhere else. Vibehangar only reads, and never asks for the passwords of your databases.', scope: 'Organization', scopeHint: 'Only needed when the key sees several organizations.',
  },
  fly: {
    gives: 'Apps, releases, machines, addresses and the names of your secrets', link: () => 'https://fly.io/dashboard', open: 'Open Fly.io',
    steps: [<>Open a terminal and run <code className="font-mono text-[0.9em] text-ink">fly tokens create readonly --name vibehangar --expiry 8760h</code></>, 'Choose your organization. Copy all of the token, also the word FlyV1 in front.', 'Paste it here. It works for a year.'],
    note: 'This token can only read, and only one organization. Connect it again for another one. Fly.io shows the values of secrets to nobody in its dashboard, and Vibehangar never asks for them.', scope: '', scopeHint: '',
  },
  digitalocean: {
    gives: 'Apps with their releases and the names of their variables, servers, domains and what you were really charged', link: () => 'https://cloud.digitalocean.com/account/api/tokens/new', open: 'Create the token on DigitalOcean',
    steps: ['Give it a name and an end date, and choose "Read Only".', 'Create it and paste it here.'],
    note: 'This token can only read.', scope: '', scopeHint: '',
  },
  aws: {
    gives: 'Your apps on AWS Amplify, the new one and Amplify Hosting, with their releases, addresses and the names of their variables. And what each AWS service really charged in the last 12 months', link: () => 'https://console.aws.amazon.com/iam/home#/users/create', open: 'Create a user in AWS',
    steps: ['Create a user without access to the console, with only the policy below. It can read and change nothing.', 'Open the user, choose "Create access key", and paste both parts here.', 'If you never used Cost Explorer, open it once in the billing console. AWS needs about a day to prepare it. Without costs, leave out the line ce:GetCostAndUsage.'],
    note: 'AWS charges you $0.01 each time the costs are read, so Vibehangar does that once a day at most, and only while it is open. Everything else is free. AWS sends the values of variables along with their names. Vibehangar drops them at once.', scope: '', scopeHint: '',
  },
  'google-analytics': {
    gives: 'How many people use each app, from Google Analytics, and how often it is shown and clicked in Google Search, from Search Console', link: () => 'https://console.cloud.google.com/iam-admin/serviceaccounts/create', open: 'Create a service account',
    steps: [
      'Give the service account a name, such as Vibehangar, and choose "Done". It needs no role.', 'Open it, go to "Keys", and choose "Add key", "Create new key" and JSON. Google downloads a file. Choose that file below.',
      <><Ext href={GOOGLE_APIS}>Turn on the three APIs</Ext> in the same project. They are free.</>,
      <>Allow the address of the service account to look. In <Ext href="https://analytics.google.com/analytics/web/#/admin">Google Analytics</Ext>: Admin, Account access management, as Viewer. In <Ext href="https://search.google.com/search-console/users">Search Console</Ext>: Settings, Users and permissions, as Restricted. One of the two is enough.</>,
    ],
    note: 'With those roles the key can only read, and only the sites you added it to. Vibehangar reads totals and nothing about single visitors. Delete the downloaded file when you are done.', scope: '', scopeHint: '',
  },
  'microsoft-clarity': {
    gives: 'How many visits a site had in the last three days, and in how many of them something went wrong', link: () => 'https://clarity.microsoft.com/projects', open: 'Open Microsoft Clarity',
    steps: ['Open your project, then Settings, Data Export, and choose "Generate new API token".', 'Paste it here. Each project has a token of its own, so connect each site once.'],
    note: 'This token can only read the numbers of that project. Microsoft allows 10 questions a day for each project, and Vibehangar asks about 4 times.', scope: '', scopeHint: '',
  },
  stripe: {
    gives: 'What each app earns: subscriptions, payments, refunds, fees, payouts, and disputes that need an answer', link: () => 'https://dashboard.stripe.com/apikeys', open: 'Open the API keys in Stripe',
    steps: [
      'Choose "Create secret key", and then custom permissions, not full access. Give it a name, such as Vibehangar.',
      <>Set these to <strong className="font-medium text-ink">Read</strong>: Balance, Subscriptions, Products, Payouts, Disputes and Webhook Endpoints. Leave all others on None.</>,
      'Create the key and paste it here. It starts with rk_live_.',
    ],
    note: 'With those permissions the key can only read. Keys that can move money start with sk_, and Vibehangar refuses them. Only totals are kept: no names, no addresses and no cards of your customers.', scope: '', scopeHint: '',
  },
  sentry: {
    gives: 'Open errors, how often they happen and how many people they hit', link: () => 'https://sentry.io/settings/account/api/auth-tokens/', open: 'Create the token on Sentry',
    steps: ['Create a token with these permissions set to "Read": Project, Issue & Event, and Organization.', 'Paste it here.'],
    note: 'With those permissions the token can only read.', scope: 'Organization', scopeHint: 'Only needed when the token can see several organizations.',
  },
  openai: {
    gives: 'What you spend on OpenAI each month, by model and by project, so that you see what each app costs', link: () => 'https://platform.openai.com/settings/organization/admin-keys', open: 'Open the admin keys at OpenAI',
    steps: ['Create an admin key. Normal keys cannot see costs. If OpenAI asks what it may do, choose only reading.', 'Paste it here. It starts with sk-admin-.', 'To see the costs of each app, give each app a project of its own at OpenAI.'],
    note: 'An admin key without limits can also change your projects and members at OpenAI, so keep it nowhere else. It cannot use any model. Vibehangar only reads.', scope: '', scopeHint: '',
  },
  anthropic: {
    gives: 'What you spend on Claude each month through the API, by model and by workspace, so that you see what each app costs', link: () => 'https://platform.claude.com/keys/admin-keys', open: 'Open the admin keys at Anthropic',
    steps: ['Create an admin key and give it an end date. Normal keys cannot see costs.', 'Paste it here. It starts with sk-ant-admin.', 'To see the costs of each app, give each app a workspace of its own in the Claude Console.'],
    note: 'Anthropic has no admin keys that only read, so this one could also change members and keys of your organization. Vibehangar only reads. A plan such as Pro or Max is not part of this, so write that down as a service.', scope: '', scopeHint: '',
  },
  openrouter: {
    gives: 'What you spend at OpenRouter each month, by model and by key, and how much credit is left', link: () => 'https://openrouter.ai/settings/management-keys', open: 'Open the management keys at OpenRouter',
    steps: ['Create a management key with "Read only" and an end date. Normal keys cannot see costs.', 'Paste it here.', 'To see the costs of each app, give each app a key of its own and name it after the app.'],
    note: 'With "Read only" this key can change nothing, and no management key can use a model. The fee for buying credit is not in these numbers.', scope: '', scopeHint: '',
  },
  elevenlabs: {
    gives: 'Your plan at ElevenLabs, the next bill, and how much of this month is used', link: () => 'https://elevenlabs.io/app/settings/api-keys', open: 'Open the API keys at ElevenLabs',
    steps: ['Create a key with limits. Set "User" to "Read" and leave everything else without access.', 'Paste it here.'],
    note: 'With that limit the key can only read your plan. It cannot make any sound.', scope: '', scopeHint: '',
  },
}

/** Asks for a token and checks it with the provider before anything is saved. With `existing` it replaces the saved one. */
export function ConnectDialog({ provider, existing, onClose }: { provider: LinkProvider | null; existing?: Rec<Connection>; onClose: () => void }) {
  const name = provider && CONNECTOR_NAME[provider]
  return <Dialog kind="sheet" open={!!provider} onClose={onClose} title={existing ? `New ${provider === 'google-analytics' ? 'key' : 'token'} for ${existing.name}` : `Connect ${name ?? ''}`}>{provider && <ConnectForm provider={provider} existing={existing} onClose={onClose} />}</Dialog>
}
function ConnectForm({ provider, existing, onClose }: { provider: LinkProvider; existing?: Rec<Connection>; onClose: () => void }) {
  const g = GUIDE[provider]
  const aws = provider === 'aws'
  const google = provider === 'google-analytics'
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
      const d = getVault().data
      const known = aws && existing && d.live.find((l) => l.connectionId === id)
      const first = await readAccount(provider, secret, { scope: part, ...(known && { before: { ...known, costsAt: 0 } }) })
      const saved = connectedAs(d, provider, first.account, id)
      const was = existing && !aws ? d.live.find((l) => l.connectionId === id && l.at)?.account : undefined
      if (saved || (was && first.account && was !== first.account)) setOther({ first, saved, was })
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
        // AWS bills each look at the costs, and the check above was one.
        if (!program) await refresh(getVault(), at, aws ? { first } : {})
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
      {google ? <KeyFile value={token} onChange={setToken} error={error} onError={setError} />
        : <Field label={aws ? 'Secret access key' : 'Token'} error={error}><PasswordInput value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" /></Field>}
      <p className="rounded-xl bg-sunken px-4 py-3 text-[0.95rem] text-ink2">{g.note} It is encrypted here like your other keys, and {program ? `the Vibehangar program on your computer talks to ${CONNECTOR_NAME[provider]} directly, because ${CONNECTOR_NAME[provider]} does not answer web pages` : `your browser talks to ${CONNECTOR_NAME[provider]} directly`}. The Vibehangar server never sees it.</p>
      <div className="flex justify-end gap-2"><Button look="quiet" onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy} disabled={google && !token}>{existing ? (google ? 'Replace key' : 'Replace token') : program ? 'Save and connect' : 'Check and connect'}</Button></div>
    </form>
  )
}

/** The key file of a service account. Only the three lines that are needed leave this box. */
function KeyFile({ value, onChange, error, onError }: { value: string; onChange: (key: string) => void; error: string | null; onError: (text: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const key = googleKey(value)
  const take = async (f?: File) => {
    if (!f) return
    const k = f.size < 20000 ? googleKey(await f.text()) : undefined
    onError(k ? null : `${f.name} is not the key file of a service account. That is the JSON file Google gives you after "Create new key".`)
    onChange(k ? JSON.stringify(k) : '')
  }
  return (
    <div onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={(e) => (e.preventDefault(), setOver(false), void take(e.dataTransfer.files[0]))} className={cx('rounded-xl border border-dashed px-4 py-4', over ? 'border-accent bg-soft' : 'border-ink/25')}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button icon={FileKey} onClick={() => input.current?.click()}>{key ? 'Choose another file' : 'Choose the key file'}</Button>
        <p className="text-[0.95rem] text-ink2">{key ? 'The key was read.' : 'Or drop it here.'}</p>
        <input ref={input} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label="Key file" onChange={(e) => (void take(e.target.files?.[0]), (e.target.value = ''))} />
      </div>
      {key && <div className="mt-3"><p className="mb-1.5 text-[0.95rem]">Add this address in Google Analytics and in Search Console, if you have not yet:</p><CodeBlock code={key.client_email} label="Copy address" wrap /></div>}
      {error && <p role="alert" className="mt-3 text-danger">{error}</p>}
    </div>
  )
}
