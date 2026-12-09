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
import { Hardware, preparePhysics } from '../src/core/plant'
import { defaultProfile } from '../src/core/model'
import { DT } from '../src/core/simulation'
test('nested', async () => {
  await preparePhysics()
  const h = new Hardware(defaultProfile, { x: -885, y: -790, heading: 0 }, 'physics', 'match')
  for (let i = 0; i < 400; i++) h.update(DT, i * DT, -1)
  const pin = h.pieces.find(p => p.id === 'p23')!, cup = h.pieces.find(p => p.id === pin.stackOn)!
  console.log('NEST before', (pin.z - cup.z).toFixed(2), cup.z.toFixed(1))
  h.world!.forEachRigidBody(body => { const p = body.translation(); if (Math.hypot(p.x - pin.x / 1000, p.y - pin.z / 1000, p.z + pin.y / 1000) < .001) body.applyImpulse({ x: .065, y: .12, z: 0 }, true) })
  const sx = cup.x, sy = cup.y
  for (let i = 0; i < 160; i++) { h.update(DT, (400 + i) * DT, (i + 1) * DT); if (i % 10 === 0) console.log('NEST', i, 'pin', pin.x.toFixed(0), pin.y.toFixed(0), pin.z.toFixed(0), 'cup', (cup.x - sx).toFixed(0), (cup.y - sy).toFixed(0), cup.z.toFixed(0), cup.horizontal) }
  h.dispose()
}, 120000)
