import { MonitorCheck } from 'lucide-react'
import { useState } from 'react'
import type { PasskeyInfo } from '../../shared/api.ts'
import { setBrowsers } from '../../shared/auth.ts'
import { useLoad } from './log.tsx'
import { browserKeys, getVault, knownHere, message, redraw, toast } from './store.ts'
import { Button, Card, Dialog, Field, Input, LITERAL, PasswordInput, useBusy } from './ui.tsx'

type Want = 'on' | 'again' | 'off'
/** In the settings: a key that only the owner's browsers have, mixed into the password. */
export function BrowsersCard({ reload }: { reload: () => void }) {
  const [want, setWant] = useState<Want | null>(null)
  const on = !!getVault().browserKey
  return (
    <Card title="Where your password works">
      <p className="mb-3 text-ink2">{on
        ? 'Only in browsers that you used before. They keep a key that is mixed into your password, so nobody can try passwords on a stolen copy of this vault. A new browser needs your recovery key or a passkey, once.'
        : 'In every browser. Somebody who steals a copy of this vault, such as a backup, can try passwords on it. To stop that, mix in a random key that only your own browsers keep.'}</p>
      <div className="flex flex-wrap gap-2">
        {on ? <><Button onClick={() => setWant('again')}>Forget all other browsers</Button><Button look="quiet" onClick={() => setWant('off')}>Turn off</Button></> : <Button icon={MonitorCheck} onClick={() => setWant('on')}>Only in browsers I used</Button>}
      </div>
      {want && <Ask want={want} onClose={() => (setWant(null), reload())} />}
    </Card>
  )
}

const TEXT: Record<Want, { title: string; button: string; done: string }> = {
  on: { title: 'Only in browsers I used', button: 'Turn on', done: 'Your password now only works in browsers you used' },
  again: { title: 'Forget all other browsers?', button: 'Forget them', done: 'All other browsers are new again' },
  off: { title: 'Let the password work everywhere?', button: 'Turn off', done: 'Your password works in every browser again' },
}
function Ask({ want, onClose }: { want: Want; onClose: () => void }) {
  const [passkeys] = useLoad(() => getVault().api.json<PasskeyInfo[]>('GET', '/passkeys'))
  const [password, setPassword] = useState('')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [error, setError] = useState('')
  const [busy, run] = useBusy()
  const { title, button, done } = TEXT[want]
  const aboutKey = want === 'on' && /recovery key/i.test(error)
  const save = async () => {
    setError('')
    try {
      if (want !== 'off' && !browserKeys.possible()) throw new Error('This browser does not keep anything for websites, so it would forget the key. A private window is often like that.')
      const v = getVault()
      await setBrowsers(v, password, want === 'off' ? 'all' : 'known', { device: knownHere.get(), ...(want === 'on' && { recoveryKey }) })
      browserKeys.keep(v)
      // Without this some browsers throw it away when the disk is nearly full.
      if (want !== 'off') void navigator.storage?.persist?.().catch(() => false)
      redraw()
      toast(done)
      onClose()
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Dialog kind="modal" open onClose={onClose} stay={busy} typed={() => !!password || !!recoveryKey} title={title}>
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void run(save))}>
        {want === 'on' && <p className="text-ink2">This browser gets a random key and keeps it. From then on your password opens the vault only together with it. In a new browser you enter your recovery key once, next to your password. Or you use a passkey.</p>}
        {want === 'again' && <p className="text-ink2">For when you lost a computer, or used one that is not yours. This browser makes a new key. All others are signed out and need your recovery key or a passkey again.</p>}
        {want === 'off' && <p className="text-ink2">Your password is then enough in every browser. Somebody who steals a copy of this vault can try passwords on it.</p>}
        <Field label="Master password" error={aboutKey ? '' : error}><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus required /></Field>
        {want === 'on' && <Field label="Recovery key" error={aboutKey ? error : ''} hint="So you know that you still have it. If you do not, make a new one in Settings first."><Input value={recoveryKey} onChange={(e) => setRecoveryKey(e.target.value)} required {...LITERAL} className="font-mono" placeholder="XXXX-XXXX-XXXX-…" /></Field>}
        {want === 'on' && <p className="rounded-xl bg-ink/5 p-3.5 text-[0.94rem]">If you lose your recovery key, your passkeys and every browser you used, nobody can open this vault again. {passkeys?.length ? 'You have a passkey, which also works in a new browser.' : 'A passkey is a good second way in. Add one in Settings.'} Safari forgets a website that you do not visit for a week, so you need one there.</p>}
        {want !== 'again' && <p className="text-ink2">Every other browser gets signed out. AI tools and the command line keep working.{want === 'on' && ' Backups from before this can still be guessed, so delete the ones you no longer need.'}</p>}
        <div className="flex justify-end gap-2"><Button look="quiet" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy}>{button}</Button></div>
      </form>
    </Dialog>
  )
}
