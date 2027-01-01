import { Api, type BackupHead } from './api.ts'

/**
 * Makes and restores backup files in the browser. The server hands out and takes back small pieces, so the size of a
 * vault is never a problem for it, and the same file works on your own server and on Cloudflare.
 */

type Row = Record<string, unknown> & { seq?: number }
interface BackupFile extends Omit<BackupHead, 'fileIds'> {
  records: Row[]
  files: { id: string; data: string }[]
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(s)
}
const fromBase64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/** The pieces of one JSON file. Everything secret in it is still encrypted. */
export async function makeBackup(api: Api): Promise<string[]> {
  // An item that an AI tool changes meanwhile turns up again further on, and then the newer one counts.
  const records = new Map<unknown, Row>()
  for (let after = 0; ; ) {
    const page = await api.json<Row[]>('GET', `/backup/records?after=${after}`)
    if (!page.length) break
    for (const { seq, ...r } of page) {
      records.set(r.id, r)
      after = seq!
    }
  }
  // After the records, so that every file they mention is in the list.
  const { fileIds, ...head } = await api.json<BackupHead>('GET', '/backup')
  const out = [JSON.stringify(head).slice(0, -1), ',"records":', JSON.stringify([...records.values()]), ',"files":[']
  for (const [i, id] of fileIds.entries()) out.push(`${i ? ',' : ''}{"id":${JSON.stringify(id)},"data":"`, toBase64(await api.getBytes(`/backup/files/${id}`)), '"}')
  out.push(']}')
  return out
}

/** Fills an empty vault. Nothing counts until the last step, so a failed try can simply be repeated. */
export async function restoreBackup(base: string, setupCode: string, text: string): Promise<void> {
  const api = new Api(base)
  api.setupCode = setupCode
  let b: BackupFile
  try {
    b = JSON.parse(text) as BackupFile
  } catch {
    throw new Error('That is not a Vibehangar backup.')
  }
  const { records, files, ...head } = b
  if (!Array.isArray(records) || !Array.isArray(files) || !head.vault) throw new Error('That is not a Vibehangar backup.')
  await api.json('POST', '/restore/start', {})
  // By size as well as by number: one note can be long.
  for (let i = 0; i < records.length; ) {
    const part: Row[] = []
    for (let size = 0; i < records.length && part.length < 250 && size < 1e6; i++) {
      part.push(records[i]!)
      size += String(records[i]!.meta).length + String(records[i]!.secret).length
    }
    await api.json('POST', '/restore/records', { records: part })
  }
  for (const f of files) await api.putBytes(`/restore/files/${f.id}`, fromBase64(f.data))
  await api.json('POST', '/restore/finish', { ...head, recordCount: records.length, fileCount: files.length })
}
