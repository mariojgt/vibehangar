import { StrictMode, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { Gate } from './gate.tsx'
import { redraw, theme, toast, useVaultOrNull } from './store.ts'
import './styles.css'
import { Crash, Toasts } from './ui.tsx'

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

theme.apply()
createRoot(document.getElementById('root')!).render(<StrictMode><Crash><Root /></Crash></StrictMode>)
