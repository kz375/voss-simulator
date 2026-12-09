import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { goals } from '../src/core/field'
import { headless, defaults } from '../src/core/simulation'
const file = process.env.PROG ?? 'tests/fixtures/v36-60.v5blocks'
test('route60', async () => {
  const prog = await parseBlocks(new Uint8Array(readFileSync(file)), 'V36-60')
  const start = { x: -1525, y: 8, heading: 90 }
  const runs: Record<string, any> = {}
  for (const physics of ['kinematic', 'physics'] as const) {
    runs[physics] = await headless(prog, { ...defaults, mode: 'skills', layout: 'skills', physics, start, record: true })
  }
  const k = runs.kinematic, p = runs.physics
  console.log('STATUS', k.status, k.duration.toFixed(1), p.status, p.duration.toFixed(1))
  const endOf = (r: any, step: number) => { const st = r.steps.find((s: any) => s.step === step); if (!st || st.end === undefined) return undefined; return r.frames.filter((f: any) => f.time <= st.end).at(-1) }
  for (const st of k.steps) {
    const fk = endOf(k, st.step), fp = endOf(p, st.step)
    const block = (k.frames.find((f: any) => f.step === st.step)?.procedure ?? '') + ''
    const pst = p.steps.find((s: any) => s.step === st.step)
    const d = fk && fp ? Math.hypot(fk.pose.x - fp.pose.x, fk.pose.y - fp.pose.y).toFixed(0) : '-'
    const dh = fk && fp ? (((fp.pose.heading - fk.pose.heading + 540) % 360) - 180).toFixed(0) : '-'
    console.log('STEP', st.step, block.slice(0, 40).padEnd(40), 'K', st.start.toFixed(1), st.end?.toFixed(1), fk ? `(${fk.pose.x.toFixed(0)},${fk.pose.y.toFixed(0)},${fk.pose.heading.toFixed(0)})` : '', 'P', pst?.start.toFixed(1), pst?.end?.toFixed(1), fp ? `(${fp.pose.x.toFixed(0)},${fp.pose.y.toFixed(0)},${fp.pose.heading.toFixed(0)})` : '', 'd', d, 'dh', dh, 'held', fp ? fp.pieces.filter((x: any) => x.held).map((x: any) => x.id).join('+') : '')
  }
  for (const f of p.frames.filter((f: any) => f.time > 17.9 && f.time < 20.2 && Math.round(f.time * 100) % 10 === 0)) console.log('GPS', f.time.toFixed(2), f.procedure, `(${f.pose.x.toFixed(0)},${f.pose.y.toFixed(0)},${f.pose.heading.toFixed(1)})`, 'odom', `(${f.odom.x.toFixed(0)},${f.odom.y.toFixed(0)},${f.odom.heading.toFixed(1)})`, 'gps', JSON.stringify(f.sensors?.gps), 'LR', f.left?.toFixed?.(2), f.right?.toFixed?.(2))
  for (const f of p.frames.filter((f: any) => f.time > 27.9 && f.time < 28.9 && Math.round(f.time * 200) % 4 === 0)) console.log('BOOM', f.time.toFixed(3), f.procedure, `(${f.pose.x.toFixed(0)},${f.pose.y.toFixed(0)},${f.pose.heading.toFixed(1)})`, 'spd', f.speed?.toFixed(0), 'rate', f.headingRate?.toFixed(0), 'LR', f.left?.toFixed?.(2), f.right?.toFixed?.(2), 'lift', f.lift.toFixed(2), 'held', f.pieces.filter((x: any) => x.held).map((x: any) => x.id).join('+'))
  for (const r of ['kinematic', 'physics']) {
    const f = runs[r].final
    const ong = f.pieces.filter((x: any) => x.goal).map((x: any) => x.id + '@' + x.goal)
    const near = goals.map(g => g.id + ':' + f.pieces.filter((x: any) => Math.hypot(x.x - g.x, x.y - g.y) < 50).map((x: any) => x.id + '/' + (x.z - g.height).toFixed(0)).join(',')).filter(s => !s.endsWith(':'))
    console.log('FINAL', r, ong.join(' '), '|', near.join(' '))
  }
  for (const c of p.collisions.filter((c: any) => (c.impulseNs ?? 0) > .3 || /^G|wall|Toggle|Loader/i.test(c.with))) console.log('HIT', c.time.toFixed(2), c.part, c.with, (c.approachMmps ?? 0).toFixed(0), (c.impulseNs ?? 0).toFixed(2))
  const logs = p.logs.filter((l: any) => l.code < 0); console.log('FAILS', logs.map((l: any) => `${l.time?.toFixed?.(1)}:${l.tag}:${l.code}`).join(' '))
}, 600000)
