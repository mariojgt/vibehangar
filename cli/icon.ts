import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { ICON_SIDE, isStarter, saveIcon, toPicture } from '../shared/icon.ts'
import { parseUrl, safeUrl, type App, type Rec } from '../shared/model.ts'
import type { Vault } from '../shared/vault.ts'
import { exists, join } from './disk.ts'
import { checkReadForTools, expand, folderOf, readSmallFile } from './files.ts'
import { scanProject } from './scan.ts'
import { shrinkPng } from './shrink.ts'

/** Gives an app its picture, from a file, from its project folder, or from its website. */

const MB = 1024 * 1024

/** A file as a picture of the right size, or nothing when it cannot be used. */
export function pictureFrom(bytes: Uint8Array): string | undefined {
  const as = toPicture(bytes)
  if (as !== 'large') return as
  for (const side of [ICON_SIDE, 96, 64]) {
    const small = shrinkPng(bytes, side)
    const then = small && toPicture(small)
    if (!then) return undefined
    if (then !== 'large') return then
  }
  return undefined
}
const fileAt = (path: string) => {
  try {
    return readSmallFile(path, 5)
  } catch {
    return undefined
  }
}
/** The icon of a project, unless it is still the logo of what the project was made with. */
export async function pictureAt(path: string): Promise<string | undefined> {
  const file = fileAt(path)
  return file && !(await isStarter(file)) ? pictureFrom(file) : undefined
}

// ---- from a website

/** Addresses inside a home or company network, and of the computer itself. */
const INSIDE = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) INSIDE.addSubnet(net, bits)
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) INSIDE.addSubnet(net, bits, 'ipv6')
const isInside = (ip: string) => INSIDE.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')

/** An AI tool may be talked into asking for an address that only this computer can reach. So for tools it has to be a public website. */
async function checkPublic(u: URL): Promise<void> {
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const found = u.protocol === 'https:' && (isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []))
  if (!found || !found.length || found.some((x) => isInside(x.address))) throw new Error(`${u.host} is not a public website with https.`)
}

interface Loaded { url: URL; bytes: Uint8Array<ArrayBuffer> }
async function load(from: URL, forTool: boolean): Promise<Loaded> {
  let url = from
  for (let hops = 0; hops < 5; hops++) {
    if (!/^https?:$/.test(url.protocol)) break
    if (forTool) await checkPublic(url)
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { accept: 'text/html,image/*,*/*;q=0.5' } })
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location')
    if (next) {
      await res.body?.cancel()
      url = new URL(next, url)
      continue
    }
    if (!res.ok) throw new Error(`${url.host} answered with an error (${res.status}).`)
    const parts: Uint8Array[] = []
    let size = 0
    for await (const x of res.body ?? []) {
      // The start of a page is enough, because its icons are named at the top.
      if ((size += x.length) > 5 * MB) break
      parts.push(x)
    }
    return { url, bytes: new Uint8Array(Buffer.concat(parts)) }
  }
  throw new Error(`${from.host} sends visitors around in circles.`)
}

/** The icons that a page names, best first, and after them the places where browsers look by themselves. */
export function iconsIn(html: string, page: URL): string[] {
  const named = [...html.matchAll(/<link\s[^>]{1,2000}>/gi)].flatMap(([tag]) => {
    const get = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((x) => x !== undefined)
    const [rel, href] = [get('rel')?.toLowerCase().split(/\s+/) ?? [], get('href')?.replaceAll('&amp;', '&')]
    const apple = rel.some((x) => x.startsWith('apple-touch-icon'))
    if (!href || !(apple || rel.includes('icon'))) return []
    const side = Number.parseInt(get('sizes') ?? '', 10) || 0
    return [{ href, rank: apple ? 3000 : /\.svg(\?|$)|image\/svg/i.test(`${href} ${get('type') ?? ''}`) ? 2000 : Math.min(side, 1000) }]
  })
  const all = [...named.sort((a, b) => b.rank - a.rank).map((x) => x.href), '/apple-touch-icon.png', '/favicon.svg', '/favicon.ico']
  return [...new Set(all.flatMap((href) => (URL.canParse(href, page) ? [new URL(href, page).href] : [])))]
}

export async function pictureOnline(address: string, forTool: boolean): Promise<{ image: string; from: string }> {
  const start = parseUrl(safeUrl(address))
  if (!start) throw new Error(`${address} is not a web address.`)
  let first: Loaded
  try {
    first = await load(start, forTool)
  } catch (e) {
    throw e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError') ? new Error(`Could not reach ${start.host}.`) : e
  }
  const direct = pictureFrom(first.bytes)
  if (direct) return { image: direct, from: first.url.href }
  for (const href of iconsIn(Buffer.from(first.bytes).toString('utf8', 0, MB), first.url).slice(0, 8)) {
    const file = href.startsWith('data:') ? new Uint8Array(await (await fetch(href)).arrayBuffer()) : (await load(new URL(href), forTool).catch(() => undefined))?.bytes
    const image = file && !(await isStarter(file)) && pictureFrom(file)
    if (image) return { image, from: href.startsWith('data:') ? first.url.href : href }
  }
  throw new Error(`No icon that can be used was found at ${start.host}.`)
}

// ---- for an app

/** Where an app can be visited. */
const siteOf = (v: Vault, app: Rec<App>) => v.data.environments.find((e) => e.appId === app.id && e.type === 'production' && e.url)?.url

/** Returns what was done, for a person to read. Without `from` it looks in the project folder first, and then on the app's own website. */
export async function giveIcon(v: Vault, app: Rec<App>, from?: string, forTool = false): Promise<string> {
  const save = async (image: string, where: string, found?: string) => (await saveIcon(v, app.id, image, found), `${app.name} now shows the icon from ${where}.`)
  if (from) {
    if (/^https?:\/\//i.test(from)) {
      const x = await pictureOnline(from, forTool)
      return save(x.image, x.from)
    }
    const path = expand(from)
    // Asked first, so that a tool does not even learn which private files there are.
    if (forTool) checkReadForTools(path)
    if (exists(path)) {
      const file = fileAt(path)
      const image = file && pictureFrom(file)
      if (!image) throw new Error(`${path} cannot be used as an icon. It has to be a PNG, SVG, WebP, JPEG, GIF or ICO picture of at least 32 pixels. A large one that is no PNG can be added in the web app, which makes it smaller.`)
      return save(image, path)
    }
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(from) && !/\.(png|svg|webp|jpe?g|gif|ico)$/i.test(from)) {
      const x = await pictureOnline(from, forTool)
      return save(x.image, x.from)
    }
    throw new Error(`There is no file ${path}.`)
  }
  const folder = folderOf(app)
  const file = folder && exists(folder) ? scanProject(folder).icon?.path : undefined
  const image = file && (await pictureAt(join(folder!, file)))
  if (image) return save(image, file, file)
  const site = siteOf(v, app)
  if (!site) throw new Error(`${app.name} has no icon in its folder, and no address of a live site is saved. Say which picture to use: a file, or a web address.`)
  const x = await pictureOnline(site, forTool)
  return save(x.image, x.from)
}
