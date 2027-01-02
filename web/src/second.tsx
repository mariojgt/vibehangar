import { Smartphone } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { PasskeyInfo, SecondStep } from '../../shared/api.ts'
import { turnOffSecond, turnOnSecond } from '../../shared/auth.ts'
import { qrPath } from '../../shared/qr.ts'
import { codeLink, newCodeSecret, newDevice } from '../../shared/second.ts'
import { plural } from '../../shared/text.ts'
import { useLoad } from './log.tsx'
import { accountHere, BASE, getVault, knownHere, message, toast } from './store.ts'
import { ago, Button, Card, CodeInput, CopyButton, Dialog, Field, PasswordInput, useBusy } from './ui.tsx'

/** In the settings: a code from the phone next to the password. */
export function SecondStepCard({ state, reload }: { state?: SecondStep; reload: () => void }) {
  const [open, setOpen] = useState(false)
  if (!state) return null
  return (
    <Card title="Code from your phone">
      <p className="mb-3 text-ink2">{state.on
        ? `On since ${ago(state.since!)}. A browser that is new here needs a code from your authenticator app next to the password. ${state.devices ? `${plural(state.devices, 'browser')} ${state.devices === 1 ? 'has' : 'have'} given one in the last 30 days.` : ''}`
        : 'Asks for a code from an authenticator app when somebody signs in with your password in a new browser. A password that somebody else found is then not enough.'}</p>
      <Button icon={Smartphone} onClick={() => setOpen(true)}>{state.on ? 'Turn off' : 'Turn on'}</Button>
      {open && (state.on ? <Off onClose={() => (setOpen(false), reload())} /> : <On onClose={() => (setOpen(false), reload())} />)}
    </Card>
  )
}

function On({ onClose }: { onClose: () => void }) {
  const [passkeys] = useLoad(() => getVault().api.json<PasskeyInfo[]>('GET', '/passkeys'))
  const [secret] = useState(newCodeSecret)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, run] = useBusy()
  const link = useMemo(() => codeLink(secret, accountHere()?.email ?? (BASE.split('/').pop() || location.hostname)), [secret])
  const { size, d } = useMemo(() => qrPath(link), [link])
  const save = async () => {
    setError('')
    try {
      const device = newDevice()
      await turnOnSecond(getVault(), password, secret, { code, device })
      knownHere.set(device)
      toast('New browsers now need a code from your phone')
      onClose()
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Dialog kind="modal" open onClose={onClose} stay={busy} typed={() => !!code || !!password} title="Code from your phone">
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void run(save))}>
        <p className="text-ink2">Scan this with an authenticator app, such as the one in your password manager, Google Authenticator or Microsoft Authenticator.</p>
        <div className="flex flex-wrap items-center gap-5">
          <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges" className="size-44 shrink-0 rounded-xl bg-white shadow-card"><path d={d} fill="#000" /></svg>
          <div className="min-w-0 flex-1 basis-44">
            <p className="font-medium">Cannot scan it?</p>
            <p className="text-ink2"><a href={link} className="underline underline-offset-3">Open it on this device</a>, or type this key into the app:</p>
            <p className="mt-2 font-mono text-[0.92rem] break-words">{secret.match(/.{4}/g)!.join(' ')}</p>
            <div className="mt-2"><CopyButton text={secret} /></div>
          </div>
        </div>
        <Field label="The code it shows now"><CodeInput value={code} onChange={setCode} /></Field>
        <Field label="Master password" hint="So nobody can do this on a computer you left open." error={error}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        <p className="rounded-xl bg-ink/5 p-3.5 text-[0.94rem]">If you lose your phone, your recovery key opens the vault without a code. Make sure you still have it.</p>
        <p className="text-ink2">Every other browser gets signed out.{!!passkeys?.length && ` A passkey opens the vault without a code. You have ${plural(passkeys.length, 'passkey')}: check the list under Passkeys, and remove what is not yours.`}</p>
        <div className="flex justify-end gap-2"><Button look="quiet" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy}>Turn on</Button></div>
      </form>
    </Dialog>
  )
}

function Off({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, run] = useBusy()
  const save = async () => {
    setError('')
    try {
      await turnOffSecond(getVault(), password)
      knownHere.clear()
      toast('The password alone opens this vault again')
      onClose()
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Dialog kind="modal" open onClose={onClose} stay={busy} title="Turn off the code?">
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void run(save))}>
        <p className="text-ink2">Whoever knows your password can then open this vault from any browser. You can delete the entry in your authenticator app afterwards.</p>
        <Field label="Master password" error={error}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus required /></Field>
        <div className="flex justify-end gap-2"><Button look="quiet" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy}>Turn off</Button></div>
      </form>
    </Dialog>
  )
}
