import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mend } from '../shared/mend.ts'
import { DEFAULT_SETTINGS, toData, type Rec, type Settings, type Widget } from '../shared/model.ts'
import { arrange, dashboardOf, layout, LAYOUTS, MOST, move, nearest, shown, sizesOf, SPAN, step, toSave, WIDGETS, type Layout, type Place, type Shown, type Type } from '../shared/widgets.ts'

const rec = (o: object) => ({ rev: 1, updatedAt: 0, hasSecret: false, ...o }) as unknown as Rec
const settings = (o: object) => rec({ id: 'settings', ...DEFAULT_SETTINGS, ...o })
const app = (id: string, o: object = {}) => rec({ id, kind: 'app', name: id, slug: id, status: 'live', ...o })
const live = (connectionId: string, project: object) => rec({ id: `${connectionId}-live`, kind: 'live', connectionId, at: 1, account: '', notes: [], projects: [project], events: [], costs: [], domains: [], alerts: [] })
const vault = (o: object = {}) => toData([app('a'), app('b'), rec({ id: 's', kind: 'service', name: 's', provider: 's', category: 'ai', appIds: ['a'] }), rec({ id: 'c', kind: 'connection', provider: 'vercel', name: 'v', projects: { p: 'a' } }),
  live('c', { id: 'p', name: 'p' }), rec({ id: 'g', kind: 'connection', provider: 'google-analytics', name: 'g', projects: { p: 'a' } }), live('g', { id: 'p', name: 'p', visits: { until: '2027-01-01', span: 28, people: 3 } }), settings(o)])
const w = (id: string, type: Type, size: string, o: object = {}) => ({ id, type, size, ...o }) as Shown
const cells = (p: Place) => Array.from({ length: p.w * p.h }, (_, i) => `${p.row + Math.floor(i / p.w)}/${p.col + (i % p.w)}`)
/** A number that looks random and is the same in each run. */
const dice = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647

test('widgets never lie on each other, and the eye follows their order', () => {
  const roll = dice(7)
  const types = Object.keys(WIDGETS) as Type[]
  for (let round = 0; round < 300; round++) {
    const list = Array.from({ length: 1 + Math.floor(roll() * 12) }, (_, i) => {
      const type = types[Math.floor(roll() * types.length)]!
      return w(`w${i}`, type, sizesOf(type)[Math.floor(roll() * sizesOf(type).length)]!)
    })
    for (const cols of [1, 2, 3]) for (const fill of [true, false]) {
      const at = arrange(list, cols, fill)
      const all = at.flatMap(cells)
      assert.equal(new Set(all).size, all.length, 'no cell is used twice')
      at.forEach((p, i) => {
        assert.ok(p.col >= 1 && p.col - 1 + p.w <= cols)
        assert.ok(p.w >= Math.min(cols, SPAN[list[i]!.size]))
        if (p.w === cols) assert.equal(p.h, 1, 'nothing stands beside it')
        const before = at[i - 1]
        if (before) assert.ok(p.row > before.row || (p.row === before.row && p.col > before.col), 'the next one starts to the right or below')
      })
    }
  }
})

test('the ready-made layouts leave no hole on a computer, and hardly one on a tablet', () => {
  for (const d of [vault(), toData([app('a')]), toData([app('a'), { id: 'c', rev: 1, updatedAt: 0, kind: 'connection', provider: 'openai', name: 'OpenAI', projects: {} } as never])]) for (const name of Object.keys(LAYOUTS) as Layout[]) {
    const list = layout(name, d)
    assert.equal(new Set(list.map((x) => x.id)).size, list.length, name)
    for (const x of list) assert.ok(sizesOf(x.type).includes(x.size), `${name} ${x.type} ${x.size}`)
    for (const cols of [3, 2]) {
      const at = arrange(list, cols)
      const rows = Math.max(...at.map((p) => p.row - 1 + p.h))
      assert.ok(rows * cols - at.flatMap(cells).length <= (cols === 3 ? 0 : 1), `${name} in ${cols} columns`)
    }
  }
  assert.ok(layout('app', vault(), 'b').every((x) => x.app === 'b'))
  assert.equal(layout('app', vault())[0]!.app, 'a', 'a live one when nobody chose')
  assert.ok(!layout('overview', toData([app('a')])).some((x) => ['lanes', 'wall', 'map', 'visitors'].includes(x.type)), 'the usual one has nothing in it that this vault has no data for')
  assert.ok(layout('overview', toData([app('a', { needs: { tags: [{ provider: 'google-analytics', id: 'G-1' }] } })])).some((x) => x.type === 'visitors'), 'a script that counts visitors is worth a hint')
})

test('dragging goes where the card is, and arrow keys reach every place', () => {
  const list = [w('a', 'total', 'small'), w('b', 'budget', 'small'), w('c', 'money', 'wide'), w('d', 'tasks', 'small'), w('e', 'late', 'small'), w('f', 'inventory', 'large'), w('g', 'note', 'small')]
  for (const cols of [1, 2, 3]) for (const { id } of list) {
    const now = list.findIndex((x) => x.id === id)
    for (let i = 0; i < list.length; i++) {
      const want = arrange(move(list, id, i), cols, false)[i]!
      const to = nearest(list, id, cols, { x: (want.col - 1 + want.w / 2) * 370, y: (want.row - 1 + want.h / 2) * 220 }, { x: 370, y: 220 })
      const got = arrange(move(list, id, to), cols, false)[to]!
      assert.deepEqual([got.col, got.row], [want.col, want.row], `${id} to ${i} in ${cols} columns`)
    }
    const own = arrange(list, cols, false)[now]!
    assert.equal(nearest(list, id, cols, { x: (own.col - 1 + own.w / 2) * 370 + 9, y: (own.row - 1 + own.h / 2) * 220 - 9 }, { x: 370, y: 220 }), now, 'a small move changes nothing')
  }
  assert.deepEqual(move(list, 'g', 0).map((x) => x.id).join(''), 'gabcdef')
  assert.equal(move(list, 'nobody', 2), list)
  assert.deepEqual([step(list, 'c', 3, 'ArrowLeft'), step(list, 'c', 3, 'ArrowRight'), step(list, 'a', 3, 'ArrowLeft'), step(list, 'g', 3, 'ArrowRight'), step(list, 'c', 3, 'Home'), step(list, 'c', 3, 'End')], [1, 3, 0, 6, 0, 6])
  // In one column down and right are the same.
  assert.equal(step(list, 'a', 1, 'ArrowDown'), 1)
  const down = step(list, 'a', 3, 'ArrowDown')
  assert.ok(arrange(move(list, 'a', down), 3, false)[down]!.row > 1)
  const up = step(list, 'g', 3, 'ArrowUp')
  assert.ok(arrange(move(list, 'g', up), 3, false)[up]!.row < arrange(list, 3, false)[6]!.row)
  assert.deepEqual([step(list, 'a', 3, 'ArrowUp'), step(list, 'g', 3, 'ArrowDown')], [0, 6])
})

test('a broken or newer layout shows what it can, and falls back when that is nothing', () => {
  const usual = layout('overview', vault()).map((x) => x.type)
  const types = (dashboard: unknown) => {
    const s = mend({ ...DEFAULT_SETTINGS, dashboard }) as Settings
    return dashboardOf(vault(), s.dashboard).map((x) => x.type)
  }
  assert.deepEqual(types(undefined), usual)
  assert.ok(['lanes', 'wall', 'map', 'visitors'].every((x) => (usual as string[]).includes(x)))
  for (const broken of ['x', 5, null, { a: 1 }, [null, 7, 'x', {}, { id: 'a' }, { type: 'money' }, { id: 1, type: 'money' }], [{ id: 'a', type: 'hologram', size: 'small' }]]) assert.deepEqual(types(broken), usual, JSON.stringify(broken))
  assert.deepEqual(types([]), [], 'emptied on purpose')
  assert.deepEqual(types([{ id: 'a', type: 'hologram' }, { id: 'b', type: 'money', size: 'enormous', app: 7 }, { id: 'b', type: 'constructor' }, { id: 'b', type: 'note', text: 't' }]), ['money', 'note'])
  const twice = shown([{ id: 'b', type: 'money', size: 'small' }, { id: 'b', type: 'note', size: 'large' }])
  assert.deepEqual(twice.map((x) => [x.id, x.size]), [['b', 'wide'], ['b-1', 'small']], 'each has its own id, and a size that it has')
  assert.equal(shown(Array.from({ length: 5000 }, (_, i) => ({ id: `n${i}`, type: 'note', size: 'small' }))).length, MOST)
})

test('what only a newer version knows is still there after this one saved the layout', () => {
  const newer: (Widget & { glow?: number })[] = [{ id: 'x', type: 'hologram', size: 'huge', glow: 3 }, { id: 'm', type: 'money', size: 'wide', glow: 4 }]
  const s = mend({ ...DEFAULT_SETTINGS, dashboard: structuredClone(newer), budgets: [{ id: 'b', of: 'weekday', key: 'mon', limit: 3, currency: 'USD', color: 'red' }], theme: { new: true } }) as Settings
  const d = vault(s)
  const saved = toSave(d.settings.dashboard, move([...dashboardOf(d, d.settings.dashboard), w('n', 'note', 'small')], 'n', 0))
  assert.deepEqual(saved.map((x) => x.id), ['n', 'm', 'x'])
  assert.deepEqual(saved.slice(1), [newer[1], newer[0]])
  assert.deepEqual(s.budgets, [{ id: 'b', of: 'weekday', key: 'mon', limit: 3, currency: 'USD', color: 'red' }])
  // This is how every program saves the settings, also those from before there were widgets.
  assert.deepEqual({ ...d.settings, currency: 'EUR' }.dashboard, newer)
})
