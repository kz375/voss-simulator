import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { goals, loaders } from '../src/core/field'
import { headless, defaults } from '../src/core/simulation'
const files = readdirSync('tests/fixtures').filter(f => f.startsWith('v60')).sort()
test('events60', async () => {
  for (const file of files) {
    const prog = await parseBlocks(new Uint8Array(readFileSync('tests/fixtures/' + file)), file)
    const r: any = await headless(prog, { ...defaults, mode: 'skills', layout: 'skills', physics: 'physics', start: { x: -1525, y: 8, heading: 90 }, record: true })
    let prev = ''
    const out: string[] = []
    for (let i = 0; i < r.frames.length; i++) {
      const f = r.frames[i], held = f.pieces.filter((p: any) => p.held).map((p: any) => p.id).join('+')
      if (held !== prev) {
        if (prev && !held) {
          const last = r.frames[i - 1], pcs = last.pieces.filter((p: any) => p.held)
          const pc = pcs.find((p: any) => !p.stackOn) ?? pcs[0]
          const g = goals.map(g => ({ g, d: Math.hypot(g.x - pc.x, g.y - pc.y) })).sort((a, b) => a.d - b.d)[0]
          out.push(`DROP t${f.time.toFixed(1)} s${f.step} ${prev} at(${pc.x.toFixed(0)},${pc.y.toFixed(0)},z${pc.z.toFixed(0)}) ${g.g.id}:${g.d.toFixed(0)}mm robot(${last.pose.x.toFixed(0)},${last.pose.y.toFixed(0)},${last.pose.heading.toFixed(0)})`)
        } else if (held) out.push(`PICK t${f.time.toFixed(1)} s${f.step} ${held} robot(${f.pose.x.toFixed(0)},${f.pose.y.toFixed(0)},${f.pose.heading.toFixed(0)})`)
        prev = held
      }
    }
    const fin = r.final.pieces.filter((p: any) => p.goal).map((p: any) => p.id + '@' + p.goal)
    console.log('RUN', file, r.status, '|', out.join(' | '), '| SCORED', fin.join(' '), '| fails', r.logs.filter((l: any) => l.code < 0).length, '| bad hits', r.collisions.filter((c: any) => (c.impulseNs ?? 0) > 5).length)
  }
  console.log('GOALS', goals.map(g => `${g.id}(${g.x.toFixed(0)},${g.y.toFixed(0)},${g.color})`).join(' '))
  console.log('LOADERS', JSON.stringify(loaders).slice(0, 400))
}, 900000)
