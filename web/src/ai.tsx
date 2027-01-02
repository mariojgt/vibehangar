import { Bot } from 'lucide-react'
import { act, getVault, useData } from './store.ts'
import { Button, Card, Toggle, Track } from './ui.tsx'

const HOUR = 3600000
const useAi = () => (useData(), getVault().ai)
const turn = (on: boolean, until: number | null = null) => void act((v) => v.setAi(on, until), on ? 'AI access is on' : 'AI access is off')
const clock = (t: number, day = new Date(t).toDateString() !== new Date().toDateString()) => new Date(t).toLocaleTimeString('en', { ...(day && { weekday: 'short' }), hour: 'numeric', minute: '2-digit' })

/** In the side bar, so it is one click away on every page. */
export function AiSwitch() {
  const ai = useAi()
  return (
    <button type="button" role="switch" aria-checked={ai.on} aria-label="AI access" onClick={() => turn(!ai.on)} className="flex h-10 w-full shrink-0 items-center gap-3 rounded-lg px-3 text-left font-medium text-ink2 transition-colors hover:bg-ink/6 hover:text-ink">
      <Bot size={18} strokeWidth={1.9} />
      <span className="min-w-0 flex-1 truncate">{ai.on ? (ai.until ? `AI on until ${clock(ai.until, false)}` : 'AI access on') : 'AI access off'}</span>
      <Track on={ai.on} />
    </button>
  )
}

export function AiCard() {
  const ai = useAi()
  return (
    <Card title="AI access">
      <Toggle checked={ai.on} onChange={(on) => turn(on)} label={ai.on ? (ai.until ? `On until ${clock(ai.until)}` : 'On') : 'Off'} />
      <p className="mt-1 max-w-[75ch] text-ink2">
        {ai.on
          ? 'Your AI tools and the command line can use this vault, each within the limits of its token. Turning this off stops all of them at once.'
          : 'No AI tool can read or change anything here, and neither can the command line. Your tokens are kept for when you turn this on again. What an AI tool already read, and .env files already on your computer, stay where they are.'}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="mr-1 text-ink2">{ai.on ? 'Turn off by itself after' : 'Turn on for'}</span>
        {[1, 8, 24].map((h) => <Button key={h} small onClick={() => turn(true, Date.now() + h * HOUR)}>{h === 1 ? '1 hour' : `${h} hours`}</Button>)}
        {ai.on && ai.until && <Button small look="quiet" onClick={() => turn(true)}>Keep it on</Button>}
      </div>
    </Card>
  )
}
