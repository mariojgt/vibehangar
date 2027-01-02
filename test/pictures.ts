import { crc32, deflateSync } from 'node:zlib'

/** A PNG in one color, or one that hardly gets smaller. */
export function png(width: number, height: number, kind: 'rgba' | 'rgb' | 'gray' | 'palette' | 'noise' = 'rgba'): Uint8Array {
  const pixel = { rgba: [200, 40, 90, 255], rgb: [200, 40, 90], gray: [200], palette: [1], noise: [0, 0, 0, 0] }[kind]
  const raw = Buffer.alloc((width * pixel.length + 1) * height)
  let seed = 7
  for (let y = 0; y < height; y++)
    for (let i = 0; i < width * pixel.length; i++) raw[y * (width * pixel.length + 1) + 1 + i] = kind === 'noise' ? (i % 4 === 3 ? 255 : (seed = (seed * 1103515245 + 12345) % 2147483648) >> 16) : pixel[i % pixel.length]!
  const part = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, { rgba: 6, rgb: 2, gray: 0, palette: 3, noise: 6 }[kind], 0, 0, 0], 8)
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), ...(kind === 'palette' ? [part('PLTE', Buffer.from([0, 0, 0, 200, 40, 90]))] : []),
    part('IDAT', deflateSync(raw)), part('IEND', Buffer.alloc(0)),
  ]))
}
