import { afterEach, describe, expect, test } from 'vitest'
import { createLink, LINK_CHANNEL, PENDING_PREFIX, type Link, type LinkStorage } from '../src/core/link'

/** In-memory localStorage shared by the pages of one "site". */
function memoryStorage(limit = Infinity): LinkStorage & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map, get length() { return map.size }, key: i => [...map.keys()][i] ?? null,
    getItem: k => map.get(k) ?? null, removeItem: k => { map.delete(k) },
    setItem: (k, v) => { if (v.length > limit) throw new Error('QuotaExceededError'); map.set(k, v) },
  }
}
const open: Link[] = []
afterEach(() => { for (const l of open.splice(0)) l.close() })
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms))
function page(app: 'voss' | 'vav', storage: LinkStorage, got: unknown[], opts: Partial<Parameters<typeof createLink>[0]> = {}) {
  const l = createLink({ app, appVersion: 't', peerUrl: 'https://x/' + app, storage, heartbeat: false, onReceive: d => { got.push(d); return { ok: true } }, ...opts })
  open.push(l)
  return l
}

describe('VOSS ↔ Auto Viewer link', () => {
  test('to an open tab: delivered there and acknowledged, no new tab', async () => {
    const storage = memoryStorage(), toViewer: unknown[] = [], opened: string[] = []
    const voss = page('voss', storage, [], { open: u => { opened.push(u); return {} } })
    page('vav', storage, toViewer)
    await tick()
    expect(voss.peer()?.app).toBe('vav')
    const r = await voss.send({ kind: 'voss-run', text: '#S,1' })
    expect(r).toEqual({ ok: true, via: 'tab', detail: undefined })
    expect(toViewer).toEqual([{ kind: 'voss-run', text: '#S,1' }])
    expect(opened).toEqual([])
  })

  test('no tab open: a new tab with ?link=<id> takes it from storage and acknowledges; nothing is left behind', async () => {
    const storage = memoryStorage(), got: unknown[] = []
    let viewer: Link | undefined
    const voss = page('voss', storage, [], { open: u => { setTimeout(() => { viewer = page('vav', storage, got); void viewer.takeFromUrl(new URL(u).search) }, 20); return {} } })
    const r = await voss.send({ n: 1 })
    expect(r).toMatchObject({ ok: true, via: 'new-tab' })
    expect(got).toEqual([{ n: 1 }])
    expect([...storage.map.keys()].filter(k => k.startsWith(PENDING_PREFIX))).toEqual([])
  })

  test('storage full: the new tab asks the sender for the data by id', async () => {
    const storage = memoryStorage(10), got: unknown[] = []
    const voss = page('voss', storage, [], { open: u => { setTimeout(() => void page('vav', storage, got).takeFromUrl(new URL(u).search), 20); return {} } })
    const r = await voss.send({ big: 'x'.repeat(100) })
    expect(r.ok).toBe(true)
    expect(got).toHaveLength(1)
  })

  test('pop-up blocked, refused and version mismatch are reported', async () => {
    const storage = memoryStorage()
    const voss = page('voss', storage, [], { open: () => null })
    expect(await voss.send({})).toEqual({ ok: false, reason: 'blocked' })
    expect(storage.length).toBe(0)
    page('vav', storage, [], { onReceive: () => ({ ok: false, reason: 'no step records' }) })
    await tick()
    expect(await voss.send({})).toEqual({ ok: false, reason: 'refused', detail: 'no step records' })
    // A page that speaks another version of the link answers "version".
    const old = new BroadcastChannel(LINK_CHANNEL)
    old.onmessage = e => { const m = e.data; if (m.t === 'offer') old.postMessage({ v: 1, app: 'vav', tab: 'old', t: 'ack', id: m.id, ok: false, reason: 'version' }) }
    open[open.length - 1].close(); open.pop()
    await tick()
    const voss2 = page('voss', storage, [])
    old.postMessage({ v: 1, app: 'vav', tab: 'old', t: 'hello', visible: true })
    await tick()
    expect(await voss2.send({})).toMatchObject({ ok: false, reason: 'version' })
    old.close()
  })

  test('a tab that stopped answering: no-answer, and a retry opens a new tab', async () => {
    const storage = memoryStorage(), opened: string[] = []
    const voss = page('voss', storage, [], { open: u => { opened.push(u); return {} } })
    const ghost = new BroadcastChannel(LINK_CHANNEL)
    ghost.postMessage({ v: 1, app: 'vav', tab: 'gone', t: 'hello', visible: true })
    await tick()
    expect((await voss.send({})).ok).toBe(false)
    expect(voss.peer()).toBeUndefined()
    void voss.send({}, true)
    expect(opened).toHaveLength(1)
    ghost.close()
  }, 10000)

  test('old hand-over keys and pending entries older than two minutes are cleared', () => {
    const storage = memoryStorage()
    let t = 1_000_000
    storage.setItem('voss.run', '{}'); storage.setItem('vav.toSim', '{}'); storage.setItem('vav.runs', '[]')
    storage.setItem(PENDING_PREFIX + 'old', JSON.stringify({ v: 1, ts: t - 200000, data: 1 }))
    storage.setItem(PENDING_PREFIX + 'new', JSON.stringify({ v: 1, ts: t - 1000, data: 1 }))
    page('voss', storage, [], { now: () => t }).cleanup()
    expect([...storage.map.keys()].sort()).toEqual([PENDING_PREFIX + 'new', 'vav.runs'])
  })

  test('two simulator tabs: the offer goes to one of them only', async () => {
    const storage = memoryStorage(), a: unknown[] = [], b: unknown[] = []
    page('voss', storage, a, { visible: () => false }); page('voss', storage, b, { visible: () => true })
    const viewer = page('vav', storage, [])
    await tick()
    expect((await viewer.send({ x: 1 })).ok).toBe(true)
    expect(a.length + b.length).toBe(1)
    expect(b).toHaveLength(1)
  })
})
