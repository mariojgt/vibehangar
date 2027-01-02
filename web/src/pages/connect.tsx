import { ArrowRight, Check, LockKeyhole, TerminalSquare } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SecretsScope, TokenInfo } from '../../../shared/api.ts'
import { createToken } from '../../../shared/auth.ts'
import { CLIENTS, shortName, type AiClient } from '../../../shared/clients.ts'
import { checkCode, seal, setUpCommand, type Asking } from '../../../shared/handoff.ts'
import { AiCard } from '../ai.tsx'
import { AiIcon } from '../icons.tsx'
import { useLoad } from '../log.tsx'
import { act, ADDRESS, computer, FRONT, getVault, SITE, useData } from '../store.ts'
import { ago, Button, Card, CodeBlock, ConfirmButton, CopyButton, cx, Dialog, Ext, Field, Input, Page, Segmented, Select, Tag, Toggle, useBusy } from '../ui.tsx'

/** Connect AI, and the same for the command line. */

export const CLI = 'node ~/.vibehangar/cli.mjs'
export const getProgram = () => `mkdir -p ~/.vibehangar && curl -fsSL ${location.origin + FRONT}/cli.mjs -o ~/.vibehangar/cli.mjs`

const SECRETS: Record<SecretsScope, { label: string; short: string; text: string }> = {
  use: { label: 'Use, without showing them', short: 'Best for most people. It saves keys and writes .env files for you, and only gets their names back.', text: 'An AI that can open your files could still read a .env file it wrote.' },
  none: { label: 'No access', short: 'It sees which keys, services and costs there are. It cannot open any value.', text: 'The token does not contain the key that decrypts values, so nothing can talk it into showing one.' },
  reveal: { label: 'Show values', short: 'It can also show you a value in the chat.', text: 'What is in the chat is usually sent to the company behind the AI, and stays in your history there.' },
}

const signIn = `${CLI} login ${SITE}`
const setUp = () => setUpCommand(SITE, `${getProgram()} && ${signIn}`)
/** For a computer without a browser. */
const withToken = () => `${CLI} login ${ADDRESS} --token`

/** So that an AI can do the setup. It never sees a token: the browser hands that to the program, and the owner agrees there. */
const setupPrompt = () => `Set up Vibehangar for yourself. It is my private record of my apps, .env keys, services and costs, and it gives you MCP tools for them.

1. Check that Node 22 or newer is installed.
2. Run: ${setUp().replace(/^npx/, 'npx -y')} --browser
   It opens my browser, where I sign in, choose my AI tools and agree. It waits for me for up to 10 minutes, so do not stop it early. Show me the code that it prints.
3. Tell me to restart you. After that, call the Vibehangar tool "overview" and tell me in one sentence what you see.

Never ask me for a password or a token, and never read ~/.vibehangar/config.json.`

// ---------------------------------------------------------------- the picture

const Stop = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => (
  <div className="min-w-0 flex-1 rounded-2xl bg-surface p-4 shadow-card">
    <div className="flex h-10 items-center gap-1.5">{icon}</div>
    <h3 className="mt-3 font-semibold">{title}</h3>
    <p className="mt-0.5 text-[0.94rem] text-ink2">{children}</p>
  </div>
)
const Way = ({ children, locked }: { children: ReactNode; locked?: boolean }) => (
  <div className="flex shrink-0 items-center justify-center gap-2 py-2 text-[0.9rem] font-medium text-ink2 lg:w-24 lg:flex-col lg:gap-1 lg:py-0">
    {locked && <LockKeyhole size={15} className="text-accent" aria-hidden />}{children}<ArrowRight size={18} className="max-lg:rotate-90" aria-hidden />
  </div>
)
function HowItWorks() {
  return (
    <section data-theme="dark" aria-label="How it works" className="board dots rounded-3xl p-5 sm:p-7">
      <div className="flex flex-col lg:flex-row lg:items-stretch">
        <div className="flex min-w-0 flex-col rounded-3xl border border-dashed border-ink/25 p-3 lg:flex-[2_1_0%] lg:flex-row lg:items-stretch">
          <Stop title="Your AI tool" icon={['claude-code', 'cursor', 'gemini', 'copilot'].map((id) => <AiIcon key={id} id={id} name="" size={34} />)}>You ask it something in normal words.</Stop>
          <Way>MCP</Way>
          <Stop title="The Vibehangar program" icon={<img src="./app-icon.svg" alt="" width={40} height={40} />}>It opens your vault and does what the AI asks, as far as you allow it.</Stop>
        </div>
        <Way locked>encrypted</Way>
        <div className="flex p-3 lg:flex-[1_1_0%]"><Stop title={location.host} icon={<span className="grid size-10 place-items-center rounded-xl bg-accent text-on-accent"><LockKeyhole size={20} aria-hidden /></span>}>It only ever sees encrypted data, also when an AI uses it.</Stop></div>
      </div>
      <p className="mt-3 max-w-[85ch] px-3 text-[0.94rem] text-ink2">The two inside the dashed line run on your computer, and your vault is only opened there. What your AI tool reads, such as names and costs, also goes to the company behind it, like the rest of your chat.</p>
    </section>
  )
}

// ---------------------------------------------------------------- setting it up

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 border-t border-line py-5 first:border-0 first:pt-2 last:pb-1">
    <span aria-hidden className="grid size-8 place-items-center rounded-full bg-accent font-display font-semibold text-on-accent">{n}</span>
    <div><h3 className="mb-3 pt-0.5 font-display text-[1.1rem] font-semibold tracking-[-0.005em]">{title}</h3>{children}</div>
  </li>
)

/** What a token may do, and the button that makes one. */
function NewToken({ onMade, computer: called, button = 'Create token', children }: { onMade: (token: string) => void | Promise<void>; computer?: string; button?: string; children?: ReactNode }) {
  const [name, setName] = useState(called ?? 'My computer')
  const [write, setWrite] = useState(true)
  const [secrets, setSecrets] = useState<SecretsScope>('use')
  const [days, setDays] = useState('90')
  const [busy, run] = useBusy()
  const add = () => act(async (v) => await onMade(await createToken(v, name.trim(), { write, secrets }, days ? Date.now() + Number(days) * 86400000 : null)))
  return (
    <form onSubmit={(e) => (e.preventDefault(), void run(add))}>
      <fieldset>
        <legend className="mb-2 text-ink2">How may it use the values of your keys?</legend>
        <div className="grid gap-2.5 md:grid-cols-3">{(['use', 'none', 'reveal'] as const).map((s) => (
          <label key={s} className={cx('flex cursor-pointer flex-col rounded-xl p-3.5 transition-[background-color,box-shadow] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-ink', secrets === s ? 'bg-soft shadow-[inset_0_0_0_2px_var(--color-accent-ink)]' : 'shadow-card hover:bg-ink/4')}>
            <input type="radio" name="secrets" checked={secrets === s} onChange={() => setSecrets(s)} className="sr-only" />
            <span className="flex items-start justify-between gap-x-2 font-semibold">{SECRETS[s].label}{secrets === s && <Check size={18} className="mt-1 shrink-0 text-accent-ink" aria-hidden />}</span>
            <span className="mt-1 text-[0.92rem] text-ink2">{SECRETS[s].short}</span>
          </label>
        ))}</div>
      </fieldset>
      <p className="mt-2.5 text-[0.92rem] text-ink2">{SECRETS[secrets].text}</p>
      <details className="mt-3">
        <summary className="w-fit cursor-pointer text-ink2 hover:text-ink">More options</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></Field>
          <Field label="Apps, services and costs"><Select value={String(write)} onChange={(e) => setWrite(e.target.value === 'true')}><option value="true">Read and edit</option><option value="false">Read only</option></Select></Field>
          <Field label="Stops working after"><Select value={days} onChange={(e) => setDays(e.target.value)}><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never</option></Select></Field>
        </div>
      </details>
      <div className="mt-5 flex flex-wrap gap-2"><Button type="submit" look="primary" busy={busy}>{button}</Button>{children}</div>
    </form>
  )
}

/** Shown once, with the one place where it goes. */
function TokenDialog({ token, onClose }: { token: string | null; onClose: () => void }) {
  return (
    <Dialog kind="modal" className="wide" open={!!token} onClose={onClose} title="Your token" footer={<><span className="flex-1" /><Button look="primary" onClick={onClose}>Done</Button></>}>
      <p className="mb-2 text-ink2">Copy it now, because it is shown once. Paste it where this command asks for it, and nowhere else, also not into a chat with an AI.</p>
      {token && <CodeBlock wrap code={token} label="Copy token" />}
      <p className="mt-4 mb-2 text-ink2">On the other computer, run this:</p>
      <CodeBlock wrap code={withToken()} label="Copy the command" />
    </Dialog>
  )
}

/** For a server, or any computer that one reaches over SSH. */
const ByToken = ({ onMade }: { onMade: (token: string) => void }) => (
  <details className="mt-5 max-w-[78ch]">
    <summary className="w-fit cursor-pointer text-ink2 hover:text-ink">For a computer without a browser, such as a server</summary>
    <div className="mt-3">
      <p className="mb-4 text-ink2">It needs a token, which is the key to your vault for one computer. Get the program there, and sign in with the token instead of the browser.</p>
      <NewToken onMade={onMade} />
      <p className="mt-5 mb-2 text-ink2">This is the command to sign in there. It has the address of your vault, which opens nothing by itself.</p>
      <CodeBlock wrap code={withToken()} label="Copy the command with a token" />
    </div>
  </details>
)

function SetUp({ again, onMade }: { again: boolean; onMade: (token: string) => void }) {
  const [by, setBy] = useState<'me' | 'ai'>('me')
  return (
    <Card title={again ? 'Connect another computer' : 'Set it up'}>
      <ol className="px-0">
        <Step n={1} title={again ? 'Do this on that computer' : 'Connect this computer'}>
          <Segmented label="Who does it" value={by} onChange={setBy} options={[{ value: 'me', label: 'I paste one command' }, { value: 'ai', label: 'My AI does it' }]} />
          <div className="mt-3 max-w-[78ch]">{by === 'me' ? (
            <>
              <p className="mb-2 text-ink2">Paste this into a terminal. Your browser opens, and you choose which AI tools on this computer to connect and what they may do. It needs Node 22 or newer.</p>
              <CodeBlock wrap code={setUp()} label="Copy the command" />
            </>
          ) : (
            <>
              <p className="mb-2 text-ink2">Paste this into Claude Code, Cursor or another AI that can run commands. Your browser opens, and only you can agree there. The AI never sees your password or a token.</p>
              <CodeBlock wrap code={setupPrompt()} label="Copy the text for your AI" />
            </>
          )}</div>
          <ByToken onMade={onMade} />
        </Step>
        <Step n={2} title="Restart your AI tool and ask it something">
          <p className="max-w-[70ch] text-ink2">Start with <strong className="font-medium text-ink">"Scan my projects folder with Vibehangar, show me what you found, then save it."</strong> After that it knows your apps, and you find them here as well.</p>
        </Step>
      </ol>
    </Card>
  )
}

/** What `login` found on this computer. It connects the chosen ones, so that there is nothing else to run. */
const FoundTools = ({ found, chosen, onChange }: { found: AiClient[]; chosen: string[]; onChange: (ids: string[]) => void }) => (
  <fieldset className="mt-6">
    <legend className="mb-2 text-ink2">Which AI tools on it should use Vibehangar?</legend>
    <div className="flex flex-wrap gap-2">{found.map((c) => {
      const on = chosen.includes(c.id)
      return (
        <label key={c.id} className={cx('flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl py-2 pr-3.5 pl-2.5 font-medium transition-[background-color,box-shadow] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-ink', on ? 'bg-soft shadow-[inset_0_0_0_2px_var(--color-accent-ink)]' : 'shadow-card hover:bg-ink/4')}>
          <input type="checkbox" checked={on} onChange={() => onChange(on ? chosen.filter((x) => x !== c.id) : [...chosen, c.id])} className="sr-only" />
          <AiIcon id={c.id} name={c.name} size={28} />{shortName(c)}<Check size={18} className={cx('text-accent-ink', !on && 'invisible')} aria-hidden />
        </label>
      )
    })}</div>
  </fieldset>
)

/** The whole page, when `login` or an AI tool on this computer opened it. Nothing is made before the owner agrees. */
export function ConnectComputer({ asking }: { asking: Asking }) {
  const [code, setCode] = useState('')
  const [answer, setAnswer] = useState<['box' | 'no', string] | null>(null)
  const by = asking.by ? CLIENTS.find((c) => c.id === asking.by) : undefined
  const found = CLIENTS.filter((c) => asking.tools?.includes(c.id))
  const [chosen, setChosen] = useState(() => found.map((c) => c.id))
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => void checkCode(asking).then(setCode), [asking])
  useEffect(() => {
    if (!answer) return
    // The browser takes it to the program itself, which then says how it went.
    addEventListener('pagehide', computer.forget, { once: true })
    form.current!.submit()
  }, [answer])
  return (
    <main className="grid min-h-dvh place-items-center overflow-y-auto px-5 py-10">
      <div className="rise w-full max-w-[760px]">
        <div className="mb-6 flex items-center gap-3">
          <img src="./app-icon.svg" alt="" width={56} height={56} />
          {by && <><span aria-hidden className="h-0.5 w-10 rounded-full bg-accent" /><AiIcon id={by.id} name={by.name} size={56} /></>}
        </div>
        <h1 className="font-display text-[2.3rem] leading-[1.05] font-semibold tracking-[-0.03em]">{by ? `Let ${shortName(by)} use your vault?` : 'Connect this computer?'}</h1>
        <p className="mt-3 max-w-[62ch] text-ink2">{by ? shortName(by) : 'The Vibehangar program'} on <strong className="font-semibold break-words text-ink">{asking.name}</strong> asks for access to your vault. {by ? 'The access is for this computer, so your other AI tools there use it too.' : 'Your AI tools there use it too.'}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl bg-surface p-5 shadow-card">
          <p className="font-mono text-[1.7rem] font-semibold tracking-[0.06em]" aria-label="Code">{code}</p>
          <p className="min-w-0 flex-1 basis-64 text-ink2">{by ? `${shortName(by)} tells you the same code. If it does not, or if you did not ask it for anything, choose Cancel.` : 'Your terminal shows the same code. If it does not, or if you did not start this yourself, choose Cancel.'}</p>
        </div>
        {!!found.length && <FoundTools found={found} chosen={chosen} onChange={setChosen} />}
        <div className="mt-6">
          <NewToken computer={asking.name} button="Connect" onMade={async (token) => setAnswer(['box', await seal(asking, { address: ADDRESS, token, ...(found.length && { tools: chosen }) })])}>
            <Button onClick={() => setAnswer(['no', asking.state])}>Cancel</Button>
          </NewToken>
        </div>
        <form ref={form} method="post" action={`http://127.0.0.1:${asking.port}/done`} hidden>{answer && <input type="hidden" name={answer[0]} value={answer[1]} />}</form>
      </div>
    </main>
  )
}

// ---------------------------------------------------------------- what to ask

/** Real questions about the apps in this vault, so that they work as they are. */
function Ask() {
  const d = useData()
  const app = d.apps.find((a) => d.environments.some((e) => e.appId === a.id && e.type === 'production')) ?? d.apps[0]
  const name = app?.name ?? 'my app'
  const env = d.environments.find((e) => e.appId === app?.id && e.type === 'production') ?? d.environments.find((e) => e.appId === app?.id)
  const list = [
    [`What does ${name} need before it runs on this computer?`, 'Missing keys, tools, accounts and the setup steps.'],
    [`Write the ${env?.name ?? 'local'} .env of ${name} into its folder.`, 'The file gets the real values. The AI gets the names.'],
    ['Where is each of my projects, and when did I last work on it?', 'Folders and repositories, on all your computers.'],
    ['What do my apps cost each month, and what renews soon?', 'By app and by service.'],
    ['Which of my keys are old or used in several apps?', 'And which packages have a known security problem.'],
    [`I added a new service to ${name}. Record it in Vibehangar.`, 'So the next AI, and you in a year, know about it.'],
  ] as const
  return (
    <Card title="Things to ask your AI">
      <ul className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">{list.map(([ask, get]) => (
        <li key={ask} className="flex items-start gap-2 rounded-xl py-3 pr-2 pl-4 shadow-card"><div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">"{ask}"</p><p className="mt-0.5 text-[0.92rem] text-ink2">{get}</p></div><CopyButton text={ask} label={`Copy: ${ask}`} /></li>
      ))}</ul>
    </Card>
  )
}

// ---------------------------------------------------------------- one tool at a time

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
    <Card title="One AI tool at a time">
      <p className="mb-5 max-w-[75ch] text-ink2">The setup above connects all of them. Use this for a tool that you installed later, or one that was not found.</p>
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

// ---------------------------------------------------------------- who has access

function Tokens({ list, reload }: { list: TokenInfo[] | null; reload: () => void }) {
  return (
    <Card title="Tokens" flush>
      {list?.length ? <ul>{list.map((t) => {
        const expired = t.expiresAt !== null && t.expiresAt < Date.now()
        return (
          <li key={t.id} className="flex items-center gap-4 border-b border-line py-2.5 pr-3 pl-5 last:border-0">
            <div className="min-w-0 flex-1"><p className="flex items-center gap-2 font-medium">{t.name}{expired ? <Tag tone="bad">Expired</Tag> : t.paused && <Tag tone="warn">Off</Tag>}</p><p className="text-[0.9rem] text-ink2">{t.scopes.write ? 'Can edit' : 'Read only'}. Secrets: {SECRETS[t.scopes.secrets].label.toLowerCase()}. {t.lastUsedAt ? `Last used ${ago(t.lastUsedAt)}` : 'Never used'}.{t.expiresAt && !expired ? ` Ends ${new Date(t.expiresAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}.` : ''}</p></div>
            {!expired && <Toggle labelHidden label={`${t.name} can be used`} checked={!t.paused} onChange={(on) => void act((v) => v.api.json('POST', `/tokens/${t.id}`, { paused: !on }), on ? `${t.name} is on` : `${t.name} is off`).then(reload)} />}
            <ConfirmButton label="Revoke" small question={`${t.name} loses access for good. If you think the token was stolen, also replace the keys it could read.`} onConfirm={() => void act((v) => v.api.json('DELETE', `/tokens/${t.id}`), 'Token revoked').then(reload)} />
          </li>
        )
      })}</ul> : list && <p className="px-5 pb-4 text-ink2">No tokens yet.</p>}
    </Card>
  )
}

export function ConnectPage({ cli }: { cli?: boolean }) {
  const [tokens, reload] = useLoad(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  // Those for backups are under Settings.
  const list = tokens?.filter((t) => !t.scopes.backup) ?? null
  const used = list?.filter((t) => t.lastUsedAt) ?? []
  const [token, setToken] = useState<string | null>(null)
  const made = (t: string) => (setToken(t), reload())
  const dialog = <TokenDialog token={token} onClose={() => setToken(null)} />
  if (cli)
    return (
      <Page title="Use the command line" sub="A small program on your computer finds your projects and fills in their keys. It decrypts there, so the server still only sees encrypted data.">
        <Card title="Set it up">
          <ol>
            <Step n={1} title="Get the program and sign in"><p className="mb-2 max-w-[75ch] text-ink2">Paste this into a terminal. Your browser opens, and you agree there. It needs Node 22 or newer.</p><CodeBlock wrap code={setUp()} /><ByToken onMade={made} /></Step>
            <Step n={2} title="Bring in your apps"><p className="mb-2 max-w-[75ch] text-ink2">The first command only looks, the second one saves. Put your own projects folder in place of ~/code.</p><CodeBlock wrap code={`${CLI} scan ~/code\n${CLI} scan ~/code --save`} /></Step>
          </ol>
        </Card>
        <Tokens list={list} reload={reload} />
        {dialog}
      </Page>
    )
  const access = <div className="grid items-start gap-5 lg:grid-cols-2"><Tokens list={list} reload={reload} /><AiCard /></div>
  return (
    <Page title="Connect AI" sub="Let Claude, Cursor, Codex and other AI tools find things here, write .env files and keep your apps up to date. They connect through MCP, the standard way to give an AI more tools." actions={list && (used.length ? <Tag tone="good">Connected</Tag> : <Tag>Not connected yet</Tag>)}>
      <HowItWorks />
      {used.length > 0 && access}
      {used.length > 0 && <Ask />}
      {list && <SetUp again={used.length > 0} onMade={made} />}
      <ChooseAi />
      {!used.length && <Ask />}
      {!used.length && access}
      <p className="flex items-center gap-2 text-[0.94rem] text-ink2"><TerminalSquare size={17} aria-hidden />Without AI, the same program works in a terminal: <code className="font-mono text-[0.86rem] text-ink">{CLI} scan ~/code</code></p>
      {dialog}
    </Page>
  )
}
