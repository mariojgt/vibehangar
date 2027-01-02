import { Box, fromB64, hkdf, randomBytes, toB64, utf8, type Bytes } from './crypto.ts'

/** The live version. The program signs in there when nobody says where the vault is. */
export const LIVE = 'https://vibehangar.com'
/** What connects a computer to a site. Somebody's own server hands out the program that fits it, and works without the internet. */
export const setUpCommand = (site: string, fromServer: string): string => (site === LIVE ? 'npx vibehangar@latest login' : fromServer)

/**
 * Lets a program on this computer in from the browser, so that nobody has to copy a token.
 *
 * The program makes up a key pair and opens the web app with the public half. The owner signs in there and agrees. The page makes a
 * token, locks it so that only that program can open it, and sends it to the program on the same computer. The server never gets it.
 * The page only ever sends to 127.0.0.1, so a link from a stranger leads nowhere.
 */
export interface Asking {
  /** Where the program listens on this computer. */
  port: number
  /** Made up for this one time. */
  state: string
  /** The public half of the key pair. */
  key: string
  /** What the computer calls itself. Anybody can write anything here. */
  name: string
  /** The AI tool that needs it, as an id of shared/clients.ts. */
  by?: string
  /** AI tools on this computer that could be connected at the same time. */
  tools?: string[]
}
export interface Handed {
  /** The address of the vault. */
  address: string
  token: string
  /** The ones the owner chose. */
  tools?: string[]
}

const CURVE = { name: 'ECDH', namedCurve: 'P-256' }
/** 32 letters and numbers that nobody mixes up. */
const CLEAR = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CONTEXT = 'computer'

const newPair = () => crypto.subtle.generateKey(CURVE, false, ['deriveBits']) as Promise<CryptoKeyPair>
const half = async (pair: CryptoKeyPair) => toB64(new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer))
async function boxFor(mine: CryptoKey, theirs: string, sender: string, asking: Asking): Promise<Box> {
  const other = await crypto.subtle.importKey('raw', fromB64(theirs), CURVE, false, [])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: other } as unknown as AlgorithmIdentifier, mine, 256)) as Bytes
  return new Box(await hkdf(bits, `vibehangar/computer/1/${asking.state}/${asking.port}/${asking.key}/${sender}`))
}

/** For the program: what it asks with, and how it opens the answer. */
export async function ask(port: number, name: string, more: Pick<Asking, 'by' | 'tools'> = {}): Promise<{ asking: Asking; open: (sealed: string) => Promise<Handed> }> {
  const pair = await newPair()
  const asking: Asking = { port, state: toB64(randomBytes(16)), key: await half(pair), name, ...more }
  return {
    asking,
    open: async (sealed) => {
      const [sender = '', box = ''] = sealed.split('~')
      const said = JSON.parse(await (await boxFor(pair.privateKey, sender, sender, asking)).open(box, CONTEXT)) as Partial<Handed>
      if (typeof said.address !== 'string' || typeof said.token !== 'string') throw new Error('Incomplete answer.')
      return { address: said.address, token: said.token, ...(Array.isArray(said.tools) && { tools: said.tools.map(String) }) }
    },
  }
}

/** For the page: a token that only the program that asked can open. */
export async function seal(asking: Asking, handed: Handed): Promise<string> {
  const pair = await newPair()
  const sender = await half(pair)
  return `${sender}~${await (await boxFor(pair.privateKey, asking.key, sender, asking)).seal(JSON.stringify(handed), CONTEXT)}`
}

/** The same six signs in the terminal and on the page, so that people see that both belong together. */
export async function checkCode(a: Asking): Promise<string> {
  const print = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`${a.state}/${a.port}/${a.key}`)))
  const signs = Array.from(print.slice(0, 6), (b) => CLEAR[b % 32]).join('')
  return `${signs.slice(0, 3)}-${signs.slice(3)}`
}

/** It goes behind the # of an address, which browsers never send to the server. */
export const askingHash = (a: Asking): string =>
  `#/computer/${a.port}/${a.state}/${a.key}/${encodeURIComponent(a.name)}${a.by || a.tools?.length ? `/${a.by ?? ''}~${(a.tools ?? []).join('.')}` : ''}`
export function readAsking(hash: string): Asking | null {
  const m = /^#\/computer\/(\d{4,5})\/([\w-]{22})\/([\w-]{87})\/([^/]{0,400})(?:\/([a-z-]{0,30})~([a-z.-]{0,400}))?$/.exec(hash)
  const port = Number(m?.[1])
  if (!m || port < 1024 || port > 65535) return null
  let name = ''
  try {
    // Without signs that are invisible, or that turn the text around.
    name = decodeURIComponent(m[4]!).replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, '').trim().slice(0, 60)
  } catch {
    // Cut off in the middle of a letter.
  }
  const tools = m[6]?.split('.').filter(Boolean)
  return { port, state: m[2]!, key: m[3]!, name: name || 'This computer', ...(m[5] && { by: m[5] }), ...(tools?.length && { tools }) }
}
