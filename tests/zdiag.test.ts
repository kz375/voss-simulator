import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { Simulation, defaults, DT } from '../src/core/simulation'
test('boom', async () => {
  ;(globalThis as any).__noGuard = true
  const file = readdirSync('tests/fixtures').find(f => f.includes('plan'))!
  const prog = await parseBlocks(new Uint8Array(readFileSync('tests/fixtures/' + file)), file)
  const s = await Simulation.create(prog, { ...defaults, mode: 'skills', layout: 'skills', physics: 'physics', start: { x: -1525, y: 8, heading: 90 }, record: false })
  const h: any = s.hardware
  while (s.frame.time < 33.7) s.step()
  for (let i = 0; i < 50; i++) {
    s.step()
    const b = h.robot, v = b.linvel(), w = b.angvel(), t = b.translation()
    const pairs: string[] = []
    for (let k = 0; k < b.numColliders(); k++) {
      const c = b.collider(k)
      h.world.contactPairsWith(c, (o: any) => h.world.contactPair(c, o, (m: any) => { if (m.numContacts()) pairs.push(`${h.partByHandle.get(c.handle)?.id}~${h.solid.get(o.handle) ?? (o.parent() ? 'dyn' : 'tile')}:${m.contactDist(0).toFixed(4)}`) }))
    }
    console.log('B', s.frame.time.toFixed(3), `(${(t.x*1000).toFixed(0)},${(-t.z*1000).toFixed(0)},${(t.y*1000).toFixed(1)})`, 'v', v.x.toFixed(2), v.y.toFixed(2), v.z.toFixed(2), 'w', w.x.toFixed(2), w.y.toFixed(2), w.z.toFixed(2), 'sleep', b.isSleeping(), 'n', b.numColliders(), pairs.slice(0, 6).join(' '))
  }
  s.dispose()
}, 300000)
