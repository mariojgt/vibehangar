import { brandHex, brandVar, ProviderIcon } from './icons.tsx'

const ART: [provider: string, x: number, y: number][] = [
  ['github', 300, 20], ['cloudflare', 500, 88], ['vercel', 350, 160], ['supabase', 540, 236], ['anthropic', 380, 308],
  ['stripe', 540, 380], ['google-play', 350, 452], ['firebase', 500, 524], ['hetzner', 300, 596],
]
const HUB = { x: 90, y: 360 }
/** Decoration for the locked screens: every service on one board, wired to one hangar. Shows nothing from the vault. */
export default function PatchArt() {
  return (
    <div aria-hidden data-theme="dark" className="board dots relative hidden overflow-hidden lg:block">
      <div className="absolute top-1/2 left-1/2 h-[720px] w-[640px] -translate-x-1/2 -translate-y-1/2">
        <svg className="absolute inset-0 overflow-visible" width="640" height="720" fill="none" strokeLinecap="round">
          {ART.map(([id, x, y], i) => {
            const s = { x: HUB.x + 46, y: HUB.y - 32 + (64 * i) / (ART.length - 1) }
            return <path key={id} d={`M${s.x} ${s.y}C${s.x + 100} ${s.y} ${x > 450 ? x - 270 : x - 130} ${y + 28} ${x} ${y + 28}`} className="brand cable" style={{ ...brandVar(brandHex(id)), animationDelay: `${200 + i * 60}ms` }} stroke="var(--brand)" strokeWidth={3} pathLength={1} />
          })}
        </svg>
        {ART.map(([id, x, y], i) => <span key={id} className="appear absolute" style={{ left: x, top: y, animationDelay: `${i * 60}ms` }}><ProviderIcon id={id} size={56} /></span>)}
        <img src="./mark.svg" alt="" width={148} height={148} className="absolute max-w-none" style={{ left: HUB.x - 102, top: HUB.y - 74 }} />
      </div>
    </div>
  )
}
