import { crc32, deflateSync, inflateSync } from 'node:zlib'

/**
 * Makes a PNG smaller, for app icons. They are often 1024 pixels wide, and a vault has better uses for its room.
 * Returns nothing for the few kinds of PNG that it does not read.
 */
const MAX_SIDE = 4096
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

interface Pixels { width: number; height: number; rgba: Uint8Array }

const paeth = (a: number, b: number, c: number): number => {
  const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)]
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function read(file: Uint8Array): Pixels | undefined {
  const png = Buffer.from(file.buffer, file.byteOffset, file.byteLength)
  const parts: Buffer[] = []
  let [head, colors, clear]: (Buffer | undefined)[] = []
  for (let at = 8; at + 12 <= png.length; ) {
    const size = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const data = png.subarray(at + 8, at + 8 + size)
    if (type === 'IHDR') head = data
    else if (type === 'PLTE') colors = data
    else if (type === 'tRNS') clear = data
    else if (type === 'IDAT') parts.push(data)
    else if (type === 'IEND') break
    at += size + 12
  }
  if (!head || head.length < 13) return undefined
  const [width, height, depth, color, lace] = [head.readUInt32BE(0), head.readUInt32BE(4), head[8]!, head[9]!, head[12]!]
  const channels = CHANNELS[color]
  if (!channels || !width || !height || width > MAX_SIDE || height > MAX_SIDE || lace || (depth !== 8 && depth !== 16) || (color === 3 && (!colors || depth !== 8))) return undefined
  const [step, wide] = [(channels * depth) / 8, (width * channels * depth) / 8]
  const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (wide + 1) * height })
  if (raw.length < (wide + 1) * height) return undefined

  const rgba = new Uint8Array(width * height * 4)
  let above = new Uint8Array(wide)
  for (let y = 0; y < height; y++) {
    const from = y * (wide + 1)
    const filter = raw[from]!
    const row = new Uint8Array(raw.subarray(from + 1, from + 1 + wide))
    for (let i = 0; i < wide; i++) {
      const [left, up, corner] = [i >= step ? row[i - step]! : 0, above[i]!, i >= step ? above[i - step]! : 0]
      row[i]! += filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, corner) : 0
    }
    above = row
    for (let x = 0; x < width; x++) {
      // Of 16 bits the first 8 are enough.
      const v = (n: number) => row[x * step + (n * depth) / 8]!
      const to = (y * width + x) * 4
      if (color === 3) rgba.set([colors![v(0) * 3]!, colors![v(0) * 3 + 1]!, colors![v(0) * 3 + 2]!, clear?.[v(0)] ?? 255], to)
      else if (channels < 3) rgba.set([v(0), v(0), v(0), channels === 2 ? v(1) : 255], to)
      else rgba.set([v(0), v(1), v(2), channels === 4 ? v(3) : 255], to)
    }
  }
  return { width, height, rgba }
}

/** Every new pixel is the average of the ones it stands for. */
function scale({ width, height, rgba }: Pixels, side: number): Pixels {
  const by = Math.min(1, side / Math.max(width, height))
  const [w, h] = [Math.max(1, Math.round(width * by)), Math.max(1, Math.round(height * by))]
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    const [top, bottom] = [Math.floor((y * height) / h), Math.max(Math.floor(((y + 1) * height) / h), Math.floor((y * height) / h) + 1)]
    for (let x = 0; x < w; x++) {
      const [left, right] = [Math.floor((x * width) / w), Math.max(Math.floor(((x + 1) * width) / w), Math.floor((x * width) / w) + 1)]
      let [r, g, b, a] = [0, 0, 0, 0]
      for (let j = top; j < bottom; j++)
        for (let i = left; i < right; i++) {
          const at = (j * width + i) * 4
          const alpha = rgba[at + 3]!
          r += rgba[at]! * alpha
          g += rgba[at + 1]! * alpha
          b += rgba[at + 2]! * alpha
          a += alpha
        }
      if (a) out.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / ((bottom - top) * (right - left)))], (y * w + x) * 4)
    }
  }
  return { width: w, height: h, rgba: out }
}

function write({ width, height, rgba }: Pixels): Buffer {
  const wide = width * 4
  const raw = Buffer.alloc((wide + 1) * height)
  for (let y = 0; y < height; y++) {
    const at = y * (wide + 1)
    raw[at] = 4
    for (let i = 0; i < wide; i++) {
      const here = y * wide + i
      const [left, up, corner] = [i >= 4 ? rgba[here - 4]! : 0, y ? rgba[here - wide]! : 0, i >= 4 && y ? rgba[here - wide - 4]! : 0]
      raw[at + 1 + i] = rgba[here]! - paeth(left, up, corner)
    }
  }
  const part = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', deflateSync(raw, { level: 9 })), part('IEND', Buffer.alloc(0))])
}

export function shrinkPng(file: Uint8Array, side: number): Uint8Array | undefined {
  try {
    const all = read(file)
    return all && new Uint8Array(write(scale(all, side)))
  } catch {
    return undefined
  }
}
