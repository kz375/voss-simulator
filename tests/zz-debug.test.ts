import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { firstStackCheckStart } from '../src/core/model'
import { Simulation } from '../src/core/simulation'

test.each([6, 15, 25])('debug first stack grab clearance %i', async (clr) => {
  (globalThis as any).__vossClearance = clr
  const program = await parseBlocks(new Uint8Array(readFileSync('public/reference/v32-legacy.v5blocks')))
  const s = await Simulation.create(program, { layout: 'match', start: firstStackCheckStart })
  const out: string[] = []
  try {
    s.step(1600)
    for (const f of s.frames) {
      if (f.time < 3 || f.time > 8 || Math.round(f.time * 1000) % 200 !== 0) continue
      const ps = f.pieces.filter(p => ['p23', 'c22', 'c20', 'p21'].includes(p.id))
      out.push(`${f.time.toFixed(2)} step${f.step} pose ${f.pose.x.toFixed(0)},${f.pose.y.toFixed(0)},${f.pose.heading.toFixed(1)} lift ${f.lift.toFixed(3)} | ` +
        ps.map(p => `${p.id}${p.held ? '*' : ''}${p.stackOn ? '>' + p.stackOn : ''} ${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)}${p.horizontal ? ' H' : ''}`).join(' | '))
    }
    out.push('collisions: ' + s.hardware.collisions.filter(c => c.time < 8).map(c => `${c.time.toFixed(2)} ${c.with}/${c.part} ${c.impulseNs?.toFixed(2)} ${c.approachMmps?.toFixed(0)}`).join('; '))
    out.push('logs: ' + s.runtime.logs.map(l => `${l.time.toFixed(2)} ${l.tag} ${l.code}`).join('; '))
    console.log('CLEARANCE '+clr+'\n'+out.filter((l,i)=>i>=14||l.startsWith('6.')).join('\n'))
  } finally { s.dispose() }
  expect(true).toBe(true)
})
