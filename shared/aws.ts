/** Signing requests to AWS. The secret key never travels: only a signature that it made. */
const enc = new TextEncoder()
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)))
async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, s: string): Promise<ArrayBuffer> {
  return crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(s))
}
export interface AwsKeys { accessKeyId: string; secretAccessKey: string }
/** AWS Signature Version 4. Returns the headers to send; the browser adds Host by itself. */
export async function signAws(r: { method: string; url: string; headers: Record<string, string>; body: string }, keys: AwsKeys, region: string, service: string, now: number): Promise<Record<string, string>> {
  const url = new URL(r.url)
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, '')
  const date = stamp.slice(0, 8)
  const headers: Record<string, string> = { ...Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), v.trim()])), host: url.host, 'x-amz-date': stamp }
  const names = Object.keys(headers).sort()
  const query = [...url.searchParams].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).sort().join('&')
  // What was escaped for the address is escaped once more here. Amazon does the same, except for its storage.
  const path = url.pathname.split('/').map(encodeURIComponent).join('/')
  const canonical = [r.method, path, query, ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), await sha256(r.body)].join('\n')
  const scope = `${date}/${region}/${service}/aws4_request`
  let key: ArrayBuffer | Uint8Array<ArrayBuffer> = enc.encode(`AWS4${keys.secretAccessKey}`)
  for (const part of [date, region, service, 'aws4_request']) key = await hmac(key, part)
  const signature = hex(await hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, await sha256(canonical)].join('\n')))
  const { host: _, ...send } = headers
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${keys.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` }
}
