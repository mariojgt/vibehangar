import { ArrowUpRight, ExternalLink, KeyRound, Pencil } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { byType } from '../../../shared/find.ts'
import { CATEGORY_LABEL, safeUrl } from '../../../shared/model.ts'
import { findProvider, keyPage, otherHost, PROVIDER } from '../../../shared/providers.ts'
import { daysUntil, money } from '../../../shared/report.ts'
import { edit } from '../editor.tsx'
import { AppIcon, brandHex, brandVar, ProviderIcon } from '../icons.tsx'
import { Markdown } from '../markdown.tsx'
import { go, useData } from '../store.ts'
import { ago, Button, Card, CopyButton, Empty, Ext, IconButton, LinkButton, Tag } from '../ui.tsx'
import { KeyRows, keyRows, Row } from './keys.tsx'
import { DomainRows, INTERVAL, StatusTag } from './lists.tsx'

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex min-h-11 items-center justify-between gap-4 border-b border-line py-2 last:border-0">
    <dt className="shrink-0 text-ink2">{name}</dt>
    <dd className="flex min-w-0 items-center gap-1 text-right font-medium [overflow-wrap:anywhere]">{children}</dd>
  </div>
)

/** Everything about one tool on one page: whose login it is, which apps use it, where its keys are and what it costs. */
export function ServicePage({ id }: { id: string }) {
  const d = useData()
  const s = d.services.find((x) => x.id === id)
  const keys = useMemo(() => keyRows(d, new Map(d.apps.map((a) => [a.id, a]))).filter((r) => r.in.some((x) => x.secret.serviceId === id)), [d, id])
  if (!s) return <Empty title="This service does not exist" action={<Button onClick={() => go('services')}>See all services</Button>}>It may have been deleted.</Empty>

  const provider = PROVIDER.get(s.provider)
  const apps = d.apps.filter((a) => s.appIds.includes(a.id))
  const dashboard = safeUrl(s.dashboardUrl)
  const makeKey = safeUrl(keyPage(provider))
  const domains = d.domains.filter((x) => [x.registrar, x.dnsProvider].some((n) => n && (n === s.name || findProvider(n)?.id === s.provider)))
  const linked = d.connections.filter((c) => c.serviceId === s.id || c.provider === s.provider)
  const days = daysUntil(s.renewsOn)
  return (
    <div className="brand" style={brandVar(brandHex(s.provider))}>
      <div className="band">
        <header className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-5 gap-y-4 px-5 py-8 sm:px-8">
          <ProviderIcon id={s.provider} size={68} />
          <div className="min-w-0 flex-1 basis-60">
            <h1 className="font-display text-[2.4rem] leading-[1.05] font-semibold tracking-[-0.03em] [overflow-wrap:anywhere]">{s.name}</h1>
            <p className="mt-1 text-ink2">{s.purpose || (provider && provider.name !== s.name ? provider.name : CATEGORY_LABEL[s.category])}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dashboard && <LinkButton href={dashboard} icon={ExternalLink}>{`Open ${otherHost(s.dashboardUrl, s.provider) ?? 'dashboard'}`}</LinkButton>}
            {makeKey && makeKey !== dashboard && <LinkButton href={makeKey} icon={KeyRound}>Get a key</LinkButton>}
            <Button icon={Pencil} onClick={() => edit(s.id)}>Edit</Button>
          </div>
        </header>
      </div>
      <div className="rise mx-auto grid max-w-[1240px] items-start gap-5 px-5 pt-6 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <Card title="Used by" flush>
            {apps.length ? <ul>{apps.map((a) => {
              const runs = d.environments.filter((e) => e.appId === a.id && e.hostId === s.id).sort(byType)
              const n = keys.filter((r) => r.app.id === a.id).length
              const line = [runs.length && `${runs.map((e) => e.name).join(' and ')} ${runs.length === 1 ? 'runs' : 'run'} here`, n && `${n} ${n === 1 ? 'key' : 'keys'}`, a.localPath].filter(Boolean).join(', ')
              return <Row key={a.id} icon={<AppIcon app={a} size={34} />} title={a.name} sub={line.replace(/^./, (c) => c.toUpperCase()) || 'No keys saved'}><StatusTag status={a.status} /><IconButton icon={ArrowUpRight} label={`Open ${a.name}`} onClick={() => go(`apps/${a.slug}`)} /></Row>
            })}</ul> : <Empty title="No app uses it" action={<Button onClick={() => edit(s.id)}>Choose apps</Button>}>{s.cost?.amount ? 'You may be paying for something you no longer need.' : 'Choose which apps depend on it, or delete it when you no longer need it.'}</Empty>}
          </Card>
          <Card title="Keys" flush>{keys.length ? <KeyRows rows={keys} /> : <p className="px-5 pt-1 pb-4 text-ink2">No key in your vault belongs to this service.</p>}</Card>
          {domains.length > 0 && <Card title="Domains" flush><DomainRows list={domains} d={d} /></Card>}
          {s.setup && <Card title="How to set it up"><Markdown text={s.setup} /></Card>}
          {s.notes && <Card title="Notes"><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{s.notes}</p></Card>}
        </div>
        <Card title="Account">
          <dl>
            <Fact name="Login">{s.account ? <>{s.account}<CopyButton text={s.account} label="Copy login" /></> : <Button small look="quiet" onClick={() => edit(s.id)}>Add the login</Button>}</Fact>
            <Fact name="Type">{CATEGORY_LABEL[s.category]}</Fact>
            <Fact name="Price">{s.cost?.amount ? <span className="tabular-nums">{money(s.cost.amount, s.cost.currency)} <span className="font-normal text-ink2">{INTERVAL[s.cost.interval]}</span></span> : <span className="font-normal text-ink3">{s.cost ? 'Free' : 'No price'}</span>}</Fact>
            {s.plan && <Fact name="Plan">{s.plan}</Fact>}
            {s.renewsOn && <Fact name="Renews">{days !== null && days <= 30 ? <Tag tone={days < 7 ? 'warn' : 'plain'}>{days < 0 ? 'Passed' : days === 0 ? 'Today' : `In ${days} ${days === 1 ? 'day' : 'days'}`}</Tag> : null}<span className="tabular-nums">{s.renewsOn}</span></Fact>}
            {linked.map((c) => <Fact key={c.id} name="Connected"><a href="#/accounts" className="underline decoration-ink/25 underline-offset-3 hover:decoration-accent">{c.name}</a></Fact>)}
            {dashboard && <Fact name="Dashboard"><Ext href={dashboard}>{new URL(dashboard).hostname.replace(/^www\./, '')}</Ext></Fact>}
            <Fact name="Last change"><span className="font-normal text-ink2">{ago(s.updatedAt)}</span></Fact>
          </dl>
        </Card>
      </div>
    </div>
  )
}
