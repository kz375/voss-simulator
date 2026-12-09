import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { goals } from '../src/core/field'
import { headless, Simulation } from '../src/core/simulation'
test('diag', async () => {
  const v36 = await parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')), 'V36')
  const s = await Simulation.create(v36, { layout: 'match', start: { x: -1525, y: 8, heading: 90 } })
  s.step(3000)
  for (const c of s.hardware.collisions) console.log('HIT', c.time.toFixed(2), c.part, c.with, (c.approachMmps??0).toFixed(0), (c.impulseNs??0).toFixed(2))
  const f = s.frame
  for (const p of f.pieces.filter(p => p.kind === 'pin')) { const g = goals.find(g => Math.hypot(g.x-p.x, g.y-p.y) < 60); if (g) console.log('PINGOAL', p.id, g.id, (p.z-g.height).toFixed(1), Math.hypot(g.x-p.x,g.y-p.y).toFixed(1), p.goal ?? '-') }
  const held = s.frames.filter(fr => fr.pieces.some(p => p.held)).map(fr => fr.time)
  console.log('HELDSPANS', s.frames.filter((fr, i, a) => i > 0 && fr.pieces.filter(p=>p.held).map(p=>p.id).join() !== a[i-1].pieces.filter(p=>p.held).map(p=>p.id).join()).map(fr => fr.time.toFixed(2) + ':' + fr.pieces.filter(p=>p.held).map(p=>p.id).join('+')).join(' '))
  console.log('STEPS', s.frame.step, held.length)
  s.dispose()
}, 300000)
import { competitionStackCheckStart, fieldToLocal } from '../src/core/model'
test('v32 step5', async () => {
  const program = await parseBlocks(new Uint8Array(readFileSync('public/reference/v32-legacy.v5blocks')))
  const s = await Simulation.create(program, { layout: 'match', start: competitionStackCheckStart })
  s.step(1600)
  for (const f of s.frames.filter(f => f.step >= 4 && f.step <= 6 && Math.round(f.time * 40) % 4 === 0)) {
    const c = f.pieces.find(p => p.id === 'c22')!, l = fieldToLocal({ x: c.x, y: c.y, heading: 0 }, f.pose)
    console.log('V32', f.time.toFixed(2), f.step, f.procedure, 'lift', f.lift.toFixed(2), 'c22', l.x.toFixed(0), l.y.toFixed(0), c.z.toFixed(0), c.held ? 'H' : '')
  }
  for (const c of s.hardware.collisions.filter(c => c.time < 9)) console.log('V32HIT', c.time.toFixed(2), c.part, c.with)
  s.dispose()
}, 300000)
