/** Draws a QR code for a short text: bytes, error correction level M, up to 213 of them (ISO 18004, versions 1 to 10). */

/** Of each version: check words in a block, then how many blocks there are with how many data words each. */
const BLOCKS: [check: number, ...groups: [count: number, data: number][]][] = [
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
]
/** The middle of the small squares, in both directions. */
const SMALL = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]]

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

// ---- check words, with numbers that wrap around at 285

const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x
  LOG[x] = i
  x = x & 128 ? (x << 1) ^ 285 : x << 1
}
const times = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0)

function checkWords(data: number[], n: number): number[] {
  let by = [1]
  for (let i = 0; i < n; i++) by = [...by, 0].map((c, k) => c ^ (k ? times(by[k - 1]!, EXP[i]!) : 0))
  const rest = [...data, ...Array<number>(n).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const c = rest[i]!
    by.forEach((b, k) => (rest[i + k]! ^= times(b, c)))
  }
  return rest.slice(data.length)
}
/** So many bytes fit in. */
export const QR_ROOM = 213
/** The bits of a number, followed by what is left after dividing it. */
function withRest(value: number, by: number, bits: number): number {
  let rest = value << bits
  for (let i = 31; i >= bits; i--) if ((rest >>> i) & 1) rest ^= by << (i - bits)
  return (value << bits) | rest
}

/** The rows of the picture, true where it is dark. */
export function qr(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)]
  const room = (v: number) => (BLOCKS[v]!.slice(1) as [number, number][]).reduce((n, [count, data]) => n + count * data, 0)
  const version = BLOCKS.findIndex((_, v) => bytes.length + (v < 9 ? 2 : 3) <= room(v))
  if (version < 0) throw new Error('That is too long for a QR code.')

  // The text as words of eight bits: what it is, how long, the bytes, and filler.
  const bits = (version < 9 ? [4, 4, 8] : [4, 4, 16]) as [number, number, number]
  const all: number[] = []
  const add = (value: number, size: number) => { for (let i = size - 1; i >= 0; i--) all.push((value >> i) & 1) }
  add(4, bits[1])
  add(bytes.length, bits[2])
  for (const b of bytes) add(b, 8)
  add(0, Math.min(4, room(version) * 8 - all.length))
  while (all.length % 8) all.push(0)
  const words: number[] = []
  for (let i = 0; i < all.length; i += 8) words.push(parseInt(all.slice(i, i + 8).join(''), 2))
  for (let i = 0; words.length < room(version); i++) words.push(i % 2 ? 17 : 236)

  const [check, ...groups] = BLOCKS[version]!
  const blocks: { data: number[]; check: number[] }[] = []
  let at = 0
  for (const [count, size] of groups)
    for (let i = 0; i < count; i++) {
      const data = words.slice(at, (at += size))
      blocks.push({ data, check: checkWords(data, check) })
    }
  // First word of every block, then the second of every block, and so on.
  const mix = (of: 'data' | 'check') => Array.from({ length: Math.max(...blocks.map((b) => b[of].length)) }, (_, i) => blocks.flatMap((b) => b[of][i] ?? [])).flat()
  const stream = [...mix('data'), ...mix('check')].flatMap((w) => Array.from({ length: 8 }, (_, i) => (w >> (7 - i)) & 1))

  // ---- the fixed parts
  const size = 21 + version * 4
  const grid = Array.from({ length: size }, () => Array<boolean | undefined>(size).fill(undefined))
  const set = (x: number, y: number, dark: boolean) => { if (grid[y] && x >= 0 && x < size) grid[y]![x] = dark }
  const square = (cx: number, cy: number, reach: number, light: number[]) => {
    for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) set(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))))
  }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) square(x, y, 4, [2, 4])
  const middles = SMALL[version]!
  for (const x of middles) for (const y of middles) if (grid[y]![x] === undefined) square(x, y, 2, [1])
  for (let i = 8; i < size - 8; i++) {
    grid[6]![i] ??= i % 2 === 0
    grid[i]![6] ??= i % 2 === 0
  }
  const format = (mask: number) => {
    // 00 is level M.
    const f = withRest(mask, 0x537, 10) ^ 0x5412
    for (let i = 0; i < 15; i++) {
      const dark = ((f >> i) & 1) === 1
      if (i < 6) set(8, i, dark)
      else if (i < 8) set(8, i + 1, dark)
      else if (i === 8) set(7, 8, dark)
      else set(14 - i, 8, dark)
      if (i < 8) set(size - 1 - i, 8, dark)
      else set(8, size - 15 + i, dark)
    }
    set(8, size - 8, true)
  }
  format(0)
  if (version >= 6) {
    const v = withRest(version + 1, 0x1f25, 12)
    for (let i = 0; i < 18; i++) {
      const [a, b] = [Math.floor(i / 3), size - 11 + (i % 3)]
      set(a, b, ((v >> i) & 1) === 1)
      set(b, a, ((v >> i) & 1) === 1)
    }
  }

  // ---- the text, in columns of two, up and down from the lower right corner
  const free: [x: number, y: number][] = []
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--
    for (let i = 0; i < size; i++) for (const x of [right, right - 1]) if (grid[up ? size - 1 - i : i]![x] === undefined) free.push([x, up ? size - 1 - i : i])
  }
  let best: boolean[][] = []
  let least = Infinity
  MASKS.forEach((mask, n) => {
    format(n)
    free.forEach(([x, y], i) => (grid[y]![x] = (stream[i] === 1) !== mask(x, y)))
    const now = grid.map((row) => row.map(Boolean))
    const p = penalty(now)
    if (p < least) [best, least] = [now, p]
  })
  return best
}

/** How hard a picture is to read: long runs, blocks, things that look like a corner, and too much of one shade. */
function penalty(g: boolean[][]): number {
  const size = g.length
  let out = 0
  for (const rows of [g, g.map((_, x) => g.map((row) => row[x]!))])
    for (const row of rows) {
      const line = row.map(Number).join('')
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) out += run.length - 2
      for (let i = 0; i + 11 <= size; i++) if (/^(10111010000|00001011101)$/.test(line.slice(i, i + 11))) out += 40
    }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (g[y]![x] === g[y - 1]![x] && g[y]![x] === g[y]![x - 1] && g[y]![x] === g[y - 1]![x - 1]) out += 3
  const dark = g.flat().filter(Boolean).length / size / size
  return out + Math.floor(Math.abs(dark * 20 - 10)) * 10
}

/** As one path for an SVG with a viewBox of `size`, with the light edge that readers need. */
export function qrPath(text: string): { size: number; d: string } {
  const g = qr(text)
  return { size: g.length + 8, d: g.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join('') }
}
