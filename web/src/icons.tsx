import {
  siAlgolia, siAnthropic, siApple, siAuth0, siBackblaze, siBetterstack, siBrevo, siBunnydotnet, siClerk, siCloudflare, siCloudinary, siConvex, siCoolify, siDatadog,
  siDigitalocean, siDiscord, siElevenlabs, siExpo, siFigma, siFirebase, siFlydotio, siGithub, siGitlab, siGodaddy, siGoogleanalytics, siGooglecloud, siGooglegemini,
  siGooglemaps, siGoogleplay, siHetzner, siHuggingface, siLaravel, siLemonsqueezy, siLinear, siMailchimp, siMailgun, siMapbox, siMeilisearch, siMeta, siMistralai,
  siMongodb, siMysql, siNamecheap, siNeon, siNetlify, siNgrok, siNotion, siOpenrouter, siOvh, siPaddle, siPaypal, siPerplexity, siPlanetscale, siPorkbun, siPortainer,
  siPostgresql, siPosthog, siPusher, siRailway, siRedis, siRender, siReplicate, siResend, siSentry, siSpotify, siSquarespace, siStripe, siSupabase, siTailscale, siTelegram,
  siClaude, siCline, siCursor, siGithubcopilot, siJetbrains, siLmstudio, siModelcontextprotocol, siOpencode, siWindsurf, siZedindustries,
  siTurso, siUmami, siUpstash, siVercel, siVimeo, siYoutube,
} from 'simple-icons'
import type { CSSProperties } from 'react'
import { PROVIDER } from '../../shared/providers.ts'
import { cx } from './ui.tsx'

const ICONS: Record<string, { path: string; hex: string }> = {
  algolia: siAlgolia, anthropic: siAnthropic, 'apple-developer': siApple, auth0: siAuth0, backblaze: siBackblaze, betterstack: siBetterstack, brevo: siBrevo,
  bunny: siBunnydotnet, clerk: siClerk, cloudflare: siCloudflare, 'cloudflare-r2': siCloudflare, 'cloudflare-turnstile': siCloudflare, cloudinary: siCloudinary,
  convex: siConvex, coolify: siCoolify, datadog: siDatadog, digitalocean: siDigitalocean, discord: siDiscord, elevenlabs: siElevenlabs, expo: siExpo, figma: siFigma,
  firebase: siFirebase, fly: siFlydotio, github: siGithub, 'github-pages': siGithub, gitlab: siGitlab, godaddy: siGodaddy, 'google-analytics': siGoogleanalytics,
  'google-cloud': siGooglecloud, gemini: siGooglegemini, 'google-maps': siGooglemaps, 'google-play': siGoogleplay, hetzner: siHetzner, huggingface: siHuggingface,
  'laravel-cloud': siLaravel, lemonsqueezy: siLemonsqueezy, linear: siLinear, mailchimp: siMailchimp, mailgun: siMailgun, mapbox: siMapbox, meilisearch: siMeilisearch,
  meta: siMeta, mistral: siMistralai, mongodb: siMongodb, mysql: siMysql, namecheap: siNamecheap, neon: siNeon, netlify: siNetlify, ngrok: siNgrok, notion: siNotion,
  openrouter: siOpenrouter, ovh: siOvh, paddle: siPaddle, paypal: siPaypal, perplexity: siPerplexity, planetscale: siPlanetscale, porkbun: siPorkbun,
  portainer: siPortainer, postgresql: siPostgresql, posthog: siPosthog, pusher: siPusher, railway: siRailway, redis: siRedis, render: siRender, replicate: siReplicate,
  resend: siResend, sentry: siSentry, spotify: siSpotify, squarespace: siSquarespace, stripe: siStripe, supabase: siSupabase, tailscale: siTailscale,
  telegram: siTelegram, turso: siTurso, umami: siUmami, upstash: siUpstash, vercel: siVercel, vimeo: siVimeo, youtube: siYoutube,
}

/** The provider's own color, for cables. */
export const brandHex = (id?: string): string => (id === 'aws' ? '#ff9900' : `#${(id && ICONS[id]?.hex) || '868c90'}`)

/** Feeds a color to the .brand class, which makes it readable on the current surface. */
export const brandVar = (hex: string) => ({ '--b': hex }) as CSSProperties

export const APP_COLORS = ['#0b6e4f', '#2f5fc4', '#8b3fb0', '#b3402e', '#a86400', '#1c7c8c', '#b0336e', '#55606b']
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)
export const appColor = (a: { name: string; color?: string }): string => (a.color && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : APP_COLORS[hash(a.name) % APP_COLORS.length]!)

function onColor(hex: string): string {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#111' : '#fff'
}

function Tile({ size, color, children, className }: { size: number; color: string; children: React.ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('grid shrink-0 place-items-center font-semibold outline-1 -outline-offset-1 outline-black/10 dark:outline-white/15', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), background: color, color: onColor(color.slice(1)), fontSize: size * 0.44 }}
    >
      {children}
    </span>
  )
}
export function ProviderIcon({ id, size = 28 }: { id?: string; size?: number }) {
  const icon = id ? ICONS[id] : undefined
  if (icon)
    return (
      <Tile size={size} color={`#${icon.hex}`}>
        <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="currentColor"><path d={icon.path} /></svg>
      </Tile>
    )
  // Its logo is not in the icon set, so the name stands in.
  if (id === 'aws') return <Tile size={size} color="#232f3e"><span style={{ fontSize: size * 0.34, letterSpacing: '-0.02em', color: '#ff9900' }}>aws</span></Tile>
  const name = (id && PROVIDER.get(id)?.name) || id || '?'
  return <Tile size={size} color="#55606b">{name[0]!.toUpperCase()}</Tile>
}
export function AppIcon({ app, size = 32 }: { app: { name: string; color?: string }; size?: number }) {
  return <Tile size={size} color={appColor(app)}>{[...app.name][0]?.toUpperCase() ?? '?'}</Tile>
}

const AI: Record<string, { path: string; hex: string }> = {
  'claude-code': siClaude, 'claude-desktop': siClaude, cline: siCline, copilot: siGithubcopilot, cursor: siCursor, devin: siWindsurf, gemini: siGooglegemini, jetbrains: siJetbrains,
  'lm-studio': siLmstudio, opencode: siOpencode, other: siModelcontextprotocol, zed: siZedindustries,
}
export function AiIcon({ id, name, size = 28 }: { id: string; name: string; size?: number }) {
  const icon = AI[id]
  return (
    <Tile size={size} color={icon ? `#${icon.hex}` : '#3d4742'}>
      {icon ? <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="currentColor"><path d={icon.path} /></svg> : name[0]}
    </Tile>
  )
}
