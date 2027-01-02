import { ArrowUpRight, Check, ClipboardCopy, KeyRound, Monitor, OctagonAlert, ShieldCheck, Smartphone, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import type { SecondStep, SignedIn, TokenInfo } from '../../../shared/api.ts'
import { allLeaks } from '../../../shared/leaks.ts'
import { liveAlerts, liveRows } from '../../../shared/live.ts'
import { ASKABLE, deadKeys } from '../../../shared/alive.ts'
import { LEVELS, safeUrl, type AlertLevel, type Data, type Rec, type Secret } from '../../../shared/model.ts'
import { keyReview } from '../../../shared/report.ts'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { Leaks } from '../leaks.tsx'
import { loadCounts, useLastBackup, useLive, useLoad } from '../log.tsx'
import { ReplaceButton } from '../replace.tsx'
import { act, getVault, go, useData, isOwnCopy } from '../store.ts'
import { ago, Button, Card, CodeBlock, ConfirmButton, copy, cx, Empty, Page, Segmented, Tag } from '../ui.tsx'
import { plain, plural } from '../../../shared/text.ts'

type Alert = ReturnType<typeof liveAlerts>[number]
const LEVEL: Record<AlertLevel, { name: string; look: string; number: string; Icon: LucideIcon }> = {
  critical: { name: 'Critical', look: 'bg-danger text-surface', number: 'text-danger', Icon: OctagonAlert },
  high: { name: 'High', look: 'bg-danger-soft text-danger', number: 'text-danger', Icon: OctagonAlert },
  medium: { name: 'Medium', look: 'bg-warn-soft text-warn', number: 'text-warn', Icon: TriangleAlert },
  low: { name: 'Low', look: 'bg-ink/6 text-ink2', number: 'text-ink', Icon: TriangleAlert },
}

export function AlertRows({ list, compact }: { list: Alert[]; compact?: boolean }) {
  return (
    <ul>{list.map((a) => {
      const { name, look, Icon } = LEVEL[a.level]
      return (
        <li key={`${a.row.key} ${a.url} ${a.package}`} className="border-b border-line last:border-0">
          <a href={safeUrl(a.url)} target="_blank" rel="noreferrer noopener" className={cx('group flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-ink/4 md:grid', compact ? 'md:grid-cols-[6.2rem_minmax(0,1fr)]' : 'md:grid-cols-[6.2rem_minmax(0,5fr)_minmax(0,2fr)_minmax(0,2fr)_1rem]')}>
            <span className={cx('inline-flex h-7 w-fit items-center gap-1.5 rounded-lg px-2.5 text-[0.88rem] font-semibold', look)}><Icon size={15} aria-hidden />{name}</span>
            <span className="min-w-0 max-md:w-full"><span className="block truncate font-semibold">{a.package}</span><span className="line-clamp-2 text-[0.92rem] text-ink2">{a.title}</span></span>
            {!compact && <span className="flex min-w-0 items-center gap-2">{a.row.app ? <AppIcon app={a.row.app} size={22} /> : <ProviderIcon id={a.row.provider} size={22} />}<span className="truncate">{a.row.app?.name ?? a.row.name}</span></span>}
            <span className={cx('text-[0.95rem]', compact && 'md:col-start-2')}>{a.fixedIn ? <>Fixed in <span className="font-mono text-[0.9rem]">{a.fixedIn}</span></> : <span className="text-ink2">No fix yet</span>}</span>
            {!compact && <ArrowUpRight aria-hidden size={17} className="text-ink3 transition-colors group-hover:text-ink max-md:hidden" />}
          </a>
        </li>
      )
    })}</ul>
  )
}

/** A request an AI coding tool can work from. Package names and versions only. */
const forAi = (list: Alert[]) =>
  `Update these vulnerable packages, run the tests of each project, and tell me about anything that breaks. Change only what is needed.\n\n${[...new Set(list.map((a) => a.row.key))].map((k) => {
    const mine = list.filter((a) => a.row.key === k)
    return `${plain(mine[0]!.row.repo ?? mine[0]!.row.name)}\n${mine.map((a) => `- ${plain(a.package)} (${a.ecosystem}, ${a.level}): ${a.fixedIn ? `update to ${a.fixedIn} or newer` : 'no fixed version yet, suggest a replacement'}. ${a.url}`).join('\n')}`
  }).join('\n\n')}`

export function SecurityPage() {
  const d = useData()
  const [level, setLevel] = useState<'all' | AlertLevel>('all')
  const tokens = useLive(() => getVault().api.json<TokenInfo[]>('GET', '/tokens')) ?? []
  const counts = useLive(loadCounts) ?? []
  const alerts = liveAlerts(d)
  const shown = alerts.filter((a) => level === 'all' || a.level === level)
  const keys = keyReview(d)
  const watched = liveRows(d).filter((r) => r.alerts).length
  const github = d.connections.some((c) => c.provider === 'github')
  const monthAgo = Date.now() - 30 * 86400000
  const wrong = counts.filter((c) => c.action === 'login.failed' && c.at >= monthAgo).reduce((n, c) => n + c.n, 0)
  const live = tokens.filter((t) => !t.scopes.backup).filter((t) => t.expiresAt === null || t.expiresAt > Date.now())
  const open = live.filter((t) => t.scopes.secrets === 'reveal')
  const forever = live.filter((t) => t.expiresAt === null)
  const backup = useLastBackup()
  const second = useLive(() => getVault().api.json<SecondStep>('GET', '/second'))
  const checks: [ok: boolean, title: string, text: string, to: string][] = [
    [!!backup && backup > monthAgo, 'Backup', backup ? `The last one was ${ago(backup)}.` : backup === null ? 'You have not made one yet.' : 'Looking it up.', 'settings'],
    [!!second?.on, 'A stolen password', second?.on ? 'Not enough to get in. A new browser needs a code from your phone too.' : second ? 'Would open this vault. Ask for a code from your phone too.' : 'Looking it up.', 'settings'],
    [!!getVault().browserKey, 'A stolen backup', getVault().browserKey ? 'Nobody can try passwords on it. It also needs a key that only your browsers keep.' : 'Somebody could try passwords on it. Let your password work only in browsers you used.', 'settings'],
    [!open.length, 'AI tools that can show keys', open.length ? `${open.map((t) => t.name).join(', ')} can put keys into a conversation.` : 'None can show a key in a conversation.', 'connect'],
    [!forever.length, 'Tokens that never end', forever.length ? `${forever.map((t) => t.name).join(', ')}. Give them an end date.` : 'Every token has an end date.', 'connect'],
    ...(isOwnCopy ? [[true, 'This page', 'Comes from your own copy of the code, so the server of your vault cannot change it.', 'help/what-the-server-can-see'] as [boolean, string, string, string]] : []),
    [!wrong, 'Wrong passwords', wrong ? `${plural(wrong, 'wrong try', )} in the last 30 days.`.replace('trys', 'tries') : 'None in the last 30 days.', 'activity'],
  ]
  return (
    <Page title="Security" sub="Keys that others may see, known weak spots in the packages you use, and who can get into this vault.">
      <Leaks d={d} list={allLeaks(d)} apps />
      <div className="grid grid-cols-2 gap-3 sm:gap-5 xl:grid-cols-4">{LEVELS.map((l) => {
        const n = alerts.filter((a) => a.level === l).length
        const { Icon, name, number } = LEVEL[l]
        return (
          <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(level === l ? 'all' : l)} className={cx('rounded-2xl bg-surface p-5 text-left shadow-card transition-shadow hover:shadow-card-hover', level === l && 'outline-2 outline-accent-ink')}>
            <span className="flex items-center gap-2 text-ink2"><Icon size={17} aria-hidden className={n ? number : 'text-ink3'} />{name}</span>
            <span className={cx('mt-1 block font-display text-[2.8rem] leading-none font-semibold tracking-[-0.04em]', n ? number : 'text-ink3')}>{n}</span>
          </button>
        )
      })}</div>
      <Card title="Vulnerable packages" flush action={alerts.length > 0 && <Button small look="quiet" icon={ClipboardCopy} onClick={() => void copy(forAi(shown), 'Copied. Paste it into your AI tool.')}>Copy as a task for AI</Button>}>
        {alerts.length > 0 && <div className="px-5 pt-1 pb-3"><Segmented label="Level" value={level} onChange={setLevel} options={[{ value: 'all', label: 'All', count: alerts.length }, ...LEVELS.map((l) => ({ value: l, label: LEVEL[l].name })).filter((o) => alerts.some((a) => a.level === o.value))]} /></div>}
        {shown.length ? <AlertRows list={shown} /> : (
          <Empty title={!github ? 'Connect GitHub to check your packages' : watched ? 'No known problems' : 'Nothing could be checked'} action={!github && <Button look="primary" onClick={() => go('accounts')}>Connect GitHub</Button>}>
            {!github ? 'GitHub checks the packages in your repositories against known vulnerabilities. They show up here with the version that fixes them.' : watched ? `GitHub reports no open alert in ${plural(watched, 'repository')}.`.replace('repositorys', 'repositories') : 'Switch on Dependabot alerts in your repositories, and give the token "Dependabot alerts: Read".'}
          </Empty>
        )}
      </Card>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="grid gap-5"><Card title="Keys to replace" flush><KeyRows d={d} keys={keys} /><StillWork d={d} /></Card><SignedInNow /></div>
        <Card title="This vault" flush>
          <ul>{checks.map(([ok, title, text, to]) => (
            <li key={title}><a href={`#/${to}`} className="flex gap-3 px-5 py-3 transition-colors hover:bg-ink/4"><span className={cx('grid size-7 shrink-0 place-items-center rounded-lg', ok ? 'bg-good-soft text-good' : 'bg-warn-soft text-warn')}>{ok ? <Check size={16} strokeWidth={2.4} aria-label="Fine" /> : <TriangleAlert size={16} aria-label="Look at this" />}</span><span className="min-w-0"><span className="block font-medium">{title}</span><span className="block text-[0.92rem] text-ink2">{text}</span></span></a></li>
          ))}</ul>
        </Card>
      </div>
    </Page>
  )
}

const VIA = { password: 'with the password', passkey: 'with a passkey', recovery: 'with the recovery key' }

/** Every browser that can read the vault at this moment. */
function SignedInNow() {
  const [list, reload] = useLoad(() => getVault().api.json<SignedIn[]>('GET', '/sessions'))
  const end = async (s: SignedIn) => (await act((v) => v.api.json('POST', '/sessions/end', { id: s.id }), 'Signed out')) && reload()
  return (
    <Card title="Signed in now" flush>
      <ul>{list?.map((s) => {
        const Icon = /iPhone|iPad|Android/.test(s.device ?? '') ? Smartphone : Monitor
        return (
          <li key={s.id} className="flex items-center gap-3 px-5 py-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-ink/6 text-ink2"><Icon size={16} aria-hidden /></span>
            <p className="min-w-0 flex-1"><span className="font-medium">{s.device ?? 'A browser'}</span>{s.here && <> <Tag tone="good">This one</Tag></>}<span className="block text-[0.92rem] text-ink2">Signed in {ago(s.since)} {VIA[s.via]}{!s.here && `, last used ${ago(s.lastUsedAt)}`}</span></p>
            {!s.here && <ConfirmButton small label="Sign out" question={`${s.device ?? 'That browser'} then needs the password again.`} onConfirm={() => void end(s)} />}
          </li>
        )
      })}</ul>
      <p className="px-5 pt-1.5 pb-4 text-[0.92rem] text-ink2">You do not know one of these? Somebody may have your password. <a href="#/settings" className="underline underline-offset-3">Change it now</a>, which signs out everybody else.</p>
    </Card>
  )
}

/** What the services said about the keys, and how to ask them. */
function StillWork({ d }: { d: Data }) {
  const asked = d.secrets.filter((s) => s.checkedAt && s.checkedAt >= s.changedAt)
  const works = asked.filter((s) => s.works).length
  return (
    <div className="border-t border-line px-5 pt-3.5 pb-4">
      <p className="mb-2.5 text-[0.92rem] text-ink2">{asked.length
        ? <><strong className="font-medium text-ink">{works} of {plural(asked.length, 'key')} still {works === 1 ? 'works' : 'work'}.</strong> The services were last asked {ago(Math.max(...asked.map((s) => s.checkedAt!)))}. To ask them again:</>
        : <><strong className="font-medium text-ink">Do your keys still work?</strong> This command asks {plural(ASKABLE.length, 'service')}, from OpenAI and Stripe to GitHub and Resend. A key goes from your computer to the company that made it, and nowhere else.</>}</p>
      <CodeBlock wrap code="node ~/.vibehangar/cli.mjs keys" />
    </div>
  )
}

function KeyRows({ d, keys }: { d: Data; keys: ReturnType<typeof keyReview> }) {
  const [all, setAll] = useState(false)
  const at = (x: Rec<Secret>) => `${d.apps.find((a) => a.id === x.appId)?.name}, ${d.environments.find((e) => e.id === x.environmentId)?.name}`
  const rows = [
    ...deadKeys(d).map((k) => ({ id: `d${k.secret.id}`, name: k.key, secret: k.secret.id, text: `${at(k.secret)}. Its service refused it ${ago(k.secret.checkedAt!)}`, app: d.apps.find((a) => a.id === k.secret.appId)! })),
    ...keys.shared.map((x) => ({ id: `s${x.key}${x.apps.map((a) => a.id)}`, name: x.key, secret: x.id, text: `The same value in ${x.apps.map((a) => a.name).join(' and ')}`, app: x.apps[0]! })),
    ...keys.old.map((x) => ({ id: x.secret.id, secret: x.secret.id, name: x.secret.key, text: `${d.apps.find((a) => a.id === x.secret.appId)!.name}, ${d.environments.find((e) => e.id === x.secret.environmentId)?.name}. Not changed for ${plural(Math.floor(x.days / 30), 'month')}`, app: d.apps.find((a) => a.id === x.secret.appId)! })),
  ]
  if (!rows.length) return <div className="flex gap-3 px-5 pb-4 text-ink2"><ShieldCheck size={20} aria-hidden className="shrink-0 text-good" /><p>Nothing to replace. Keys show up here when they are older than six months or used in more than one app.</p></div>
  return (
    <>
      <ul>{(all ? rows : rows.slice(0, 6)).map((r) => (
        <li key={r.id} className="flex items-center pr-3"><a href={`#/apps/${r.app.slug}/variables`} className="flex min-w-0 flex-1 items-center gap-3 px-5 py-2.5 transition-colors hover:bg-ink/4"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-ink/6 text-ink2"><KeyRound size={15} aria-hidden /></span><span className="min-w-0"><span className="block truncate font-mono text-[0.92rem] font-medium">{r.name}</span><span className="block text-[0.92rem] text-ink2">{r.text}</span></span></a><ReplaceButton text id={r.secret} name={`${r.name} of ${r.app.name}`} /></li>
      ))}</ul>
      {rows.length > 6 && <Button look="quiet" small className="mt-1 ml-3" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>}
    </>
  )
}
