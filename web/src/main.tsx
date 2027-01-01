import { Component, StrictMode, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Gate } from './gate.tsx'
import { redraw, theme, toast, useVaultOrNull } from './store.ts'
import './styles.css'
import { Button, Toasts } from './ui.tsx'

// Everything behind the lock is fetched while someone types their password, so it is there when the vault opens.
// Not with React.lazy, which holds back what it shows for half a second even when the file has long arrived.
let Shell: ComponentType | null = null
let tries = 0
const fetchShell = (): void =>
  void import('./shell.tsx').then(
    (m) => ((Shell = m.default), redraw()),
    () => (tries++ < 3 ? setTimeout(fetchShell, 1000 * tries) : toast('Part of the app did not load. Reload the page.', true)),
  )
addEventListener('load', fetchShell)

function Root() {
  const vault = useVaultOrNull()
  return <>{!vault ? <Gate /> : Shell && <Shell />}<Toasts /></>
}

class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  override render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="mx-auto max-w-[460px] px-5 pt-[20vh]">
        <h1 className="font-display text-[2.2rem] leading-[1.1] font-semibold tracking-[-0.025em]">This page stopped working</h1>
        <p className="mt-2 mb-5 text-ink2">Your data is safe on the server. Reload and unlock again to continue. The browser reported: {this.state.error.message}</p>
        <Button look="primary" onClick={() => location.reload()}>Reload</Button>
      </main>
    )
  }
}

theme.apply()
createRoot(document.getElementById('root')!).render(<StrictMode><Crash><Root /></Crash></StrictMode>)
