import { ImageUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ICON_SIDE, toPicture, typeOf } from '../../shared/icon.ts'
import { appColor, AppIcon } from './icons.tsx'
import { Button, cx, useBusy } from './ui.tsx'

/** Turns any picture that the browser can show into one that fits in the vault. Nothing when it is none. */
export async function shrink(file: Blob): Promise<string | undefined> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const as = toPicture(bytes)
  if (as && as !== 'large') return as
  // The browser decides what a file is by this type, and a file from a folder does not always have one.
  const type = typeOf(bytes)
  const url = URL.createObjectURL(type ? new Blob([bytes], { type: `image/${type}` }) : file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const by = Math.min(1, ICON_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    if (!Number.isFinite(by) || Math.max(img.naturalWidth, img.naturalHeight) < 32) return undefined
    const canvas = document.createElement('canvas')
    for (const less of [1, 0.75, 0.5]) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * by * less))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * by * less))
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      // Safari has no WebP here, and makes a PNG of it.
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.9))
      const small = blob && toPicture(new Uint8Array(await blob.arrayBuffer()))
      if (small && small !== 'large') return small
    }
    return undefined
  } catch {
    return undefined
  } finally {
    URL.revokeObjectURL(url)
  }
}

const pictureIn = (x: DataTransfer | null): File | undefined => [...(x?.files ?? [])].find((f) => f.type.startsWith('image/') || /\.(ico|svg)$/i.test(f.name))

/** Shows the icon of an app in its form, and takes another one: chosen, dropped or pasted. An empty picture is the letter. */
export function IconField({ app, picture, onChange }: { app: { name: string; color?: string }; picture: string; onChange: (picture: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [error, setError] = useState('')
  const [busy, run] = useBusy()
  const take = (file?: File) => file && void run(async () => {
    const small = await shrink(file)
    setError(small ? '' : 'That picture cannot be used. Try a PNG, JPEG, WebP or SVG of at least 32 pixels.')
    if (small) onChange(small)
  })
  const latest = useRef(take)
  latest.current = take
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const file = pictureIn(e.clipboardData)
      if (!file) return
      e.preventDefault()
      latest.current(file)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [])
  return (
    <div
      role="group" aria-label="Icon"
      onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={(e) => (e.preventDefault(), setOver(false), take(pictureIn(e.dataTransfer)))}
      className={cx('flex items-center gap-4 rounded-2xl p-3 shadow-card transition-colors', over ? 'bg-soft' : 'bg-surface')}
    >
      <AppIcon app={{ name: app.name || '?', color: appColor(app) }} picture={picture} size={64} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept="image/*,.ico,.svg" className="sr-only" tabIndex={-1} aria-label="Choose a picture" onChange={(e) => (take(e.target.files?.[0]), (e.target.value = ''))} />
          <Button small icon={ImageUp} busy={busy} onClick={() => input.current!.click()}>{picture ? 'Change icon' : 'Add icon'}</Button>
          {picture && <Button small look="quiet" onClick={() => onChange('')}>Use the letter</Button>}
        </div>
        <p className="mt-1.5 text-[0.88rem] text-pretty text-ink2">Choose, drop or paste a picture. A scan of the project finds its icon by itself, and your AI can take it from a website.</p>
        {error && <p role="alert" className="mt-1 text-[0.9rem] text-danger">{error}</p>}
      </div>
    </div>
  )
}
