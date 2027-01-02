/**
 * The last day on which a key, a certificate or a provisioning profile works, when it says so itself. Most keys do not.
 * Everything here may come from somebody else, so nothing is trusted: whatever does not fit gives no date.
 */

/** In the time of this computer. What ends at midnight worked until the day before. */
const dayOf = (ms: number): string | undefined => {
  // Certificates without an end are dated to the year 9999.
  if (!Number.isFinite(ms) || ms < Date.UTC(2000, 0) || ms >= Date.UTC(2200, 0)) return undefined
  const d = new Date(ms - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fromBase64 = (s: string): Uint8Array | undefined => {
  try {
    const text = atob(s.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/'))
    return Uint8Array.from(text, (c) => c.charCodeAt(0))
  } catch {
    return undefined
  }
}

/** One item of DER: what it is, where its content starts and where it ends. */
function item(b: Uint8Array, at: number, end: number): { tag: number; from: number; to: number } | undefined {
  if (at + 2 > end) return undefined
  let size = b[at + 1]!
  let from = at + 2
  if (size & 0x80) {
    const n = size & 0x7f
    if (!n || n > 4 || from + n > end) return undefined
    size = 0
    for (let i = 0; i < n; i++) size = size * 256 + b[from + i]!
    from += n
  }
  return from + size <= end ? { tag: b[at]!, from, to: from + size } : undefined
}

/** The end of an X.509 certificate (RFC 5280): a list with the content first, in which the dates come after number, kind of signature and issuer. */
function certificateEnd(b: Uint8Array): string | undefined {
  const all = item(b, 0, b.length)
  const body = all?.tag === 0x30 ? item(b, all.from, all.to) : undefined
  if (body?.tag !== 0x30) return undefined
  const parts: NonNullable<ReturnType<typeof item>>[] = []
  for (let at = body.from; parts.length < 5; ) {
    const x = item(b, at, body.to)
    if (!x) return undefined
    at = x.to
    // The version may be left out.
    if (parts.length || x.tag !== 0xa0) parts.push(x)
  }
  const [number, sign, issuer, dates] = parts as [NonNullable<ReturnType<typeof item>>, ...NonNullable<ReturnType<typeof item>>[]]
  if (number.tag !== 0x02 || sign!.tag !== 0x30 || issuer!.tag !== 0x30 || dates!.tag !== 0x30) return undefined
  const start = item(b, dates!.from, dates!.to)
  const end = start && item(b, start.to, dates!.to)
  if (!end) return undefined
  const text = String.fromCharCode(...b.subarray(end.from, Math.min(end.to, end.from + 20)))
  const m = end.tag === 0x17 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/.exec(text) : end.tag === 0x18 ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/.exec(text) : null
  if (!m) return undefined
  const year = Number(m[1]) + (end.tag === 0x17 ? (Number(m[1]) < 50 ? 2000 : 1900) : 0)
  return dayOf(Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)))
}

const CERT = /-----BEGIN (?:TRUSTED |X509 )?CERTIFICATE-----([\sA-Za-z0-9+/=]{100,20000})-----END/

/** For the value of a variable. */
export function endOfValue(value: string): string | undefined {
  const v = value.trim()
  if (v.length < 40 || v.length > 200000) return undefined
  // A signed token (RFC 7519) has its end in the middle part.
  const jwt = /^(?:Bearer )?(eyJ[\w-]+)\.(eyJ[\w-]+)\.[\w-]*$/.exec(v)
  if (jwt) {
    try {
      const claims = JSON.parse(new TextDecoder().decode(fromBase64(jwt[2]!))) as { exp?: unknown }
      return typeof claims.exp === 'number' ? dayOf(claims.exp * 1000) : undefined
    } catch {
      return undefined
    }
  }
  // With several in one value, the first is the one that belongs to the app. The others say who signed it.
  const pem = CERT.exec(v.replaceAll('\\n', '\n'))?.[1]
  const b = pem ? fromBase64(pem) : /^MII[\w+/=\s-]+$/.test(v) ? fromBase64(v) : undefined
  return b && certificateEnd(b)
}

/** For a file: a certificate, or a profile from Apple, which has its dates in readable text inside. */
export function endOfFile(b: Uint8Array): string | undefined {
  if (b.length > 2 * 1024 * 1024) return undefined
  const der = certificateEnd(b)
  if (der) return der
  const text = new TextDecoder('latin1').decode(b)
  const profile = /<key>ExpirationDate<\/key>\s{0,20}<date>(\d{4}-\d\d-\d\dT[\d:]{8}Z)<\/date>/.exec(text)
  return profile ? dayOf(Date.parse(profile[1]!)) : endOfValue(text)
}
