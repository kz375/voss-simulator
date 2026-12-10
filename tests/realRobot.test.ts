import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { parseBlocks, type Program } from '../src/core/blocks'
import { defaultProfile } from '../src/core/model'
import type { Log } from '../src/core/runtime'
import { headless } from '../src/core/simulation'

// The simulator against the real robot, 9 December 2026 (Auto Viewer runs). V36 has the same TurnPID, DriveAndPick,
// ElevatorTo and IntakeMove as the V37 that ran on the robot; the TurnPID floor and near cap are set as in each run.
//   13:23, battery 76%, floor 8% / near cap 22: every turn stalled (F-4), 8 to 12 degrees short.
//   13:32, battery 63%, floor 15% / near cap 30: right turns finished; left turns stalled 4 to 12 degrees short.
//   13:39 on, floor 20% / near cap 30: every turn finished.
// Step times of the 13:23 run (s), by step type and target.
const realTimes: [string, number, number][] = [
  ['IN', 1.5, 0.54], ['LF', 0.4, 0.48], ['AR', 652.58, 1.99], ['IN', -1, 0.67], ['DR', -152.4, 0.47], ['LF', 0, 0.36],
  ['DR', 486.72, 1.16], ['IN', 4, 1.28], ['LF', 0.54, 0.62], ['IN', 1, 0.38], ['IN', -1, 0.72], ['DR', -304.8, 0.66],
  ['LF', 0, 0.44], ['DR', 689.6, 1.32],
]

let v36: Program
beforeAll(async () => { v36 = await parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')), 'Override V36') })

async function run(floor: number, nearCap: number, batteryPct: number) {
  const r = await headless(v36, { layout: 'match', start: { x: -1525, y: 8, heading: 90 }, mode: 'competition', limitS: 15,
    profile: { ...defaultProfile, batteryPct }, overrides: { pidMinOutput: floor, pidNearCap: nearCap }, record: false })
  return r.logs
}
const turns = (logs: Log[]) => logs.filter(l => l.tag === 'TN' && Math.abs(Number(l.target)) > 15)
const show = (logs: Log[]) => turns(logs).map(l => `${l.target}:${Number(l.error).toFixed(1)}/${l.code}`).join(' ')

describe('Turns against the real robot', () => {
  test('8% floor (13:23, 76%): every turn stalls about 10 degrees short', async () => {
    const t = turns(await run(8, 22, 76))
    console.log('8%:', show(t))
    expect(t.length).toBeGreaterThan(1)
    for (const l of t) {
      expect(l.code).toBeLessThan(0)
      expect(Math.abs(Number(l.error))).toBeGreaterThan(6)
      expect(Math.abs(Number(l.error))).toBeLessThan(15)
    }
  })
  test('15% floor (13:32, 63%): right turns finish, left turns stall', async () => {
    const t = turns(await run(15, 30, 63))
    console.log('15%:', show(t))
    const right = t.filter(l => Number(l.target) > 0), left = t.filter(l => Number(l.target) < 0)
    expect(right.length).toBeGreaterThan(0)
    expect(left.length).toBeGreaterThan(0)
    for (const l of right) expect(l.code).toBeGreaterThanOrEqual(0)
    for (const l of left) { expect(l.code).toBeLessThan(0); expect(Math.abs(Number(l.error))).toBeLessThan(15) }
  })
  test('20% floor (13:39 on, 81%): every turn finishes', async () => {
    const t = turns(await run(20, 30, 81))
    console.log('20%:', show(t))
    expect(t.length).toBeGreaterThan(1)
    for (const l of t) expect(l.code).toBeGreaterThanOrEqual(0)
  })
})

describe('Step times against the real robot', () => {
  test('drive, arc, lift and intake steps within 15% of the 13:23 run', async () => {
    const logs = await run(20, 30, 76)
    const rows: string[] = []
    let matched = 0, far = 0
    for (const [tag, target, real] of realTimes) {
      const l = logs.find(x => x.tag === tag && Math.abs(Number(x.target) - target) <= Math.max(0.01, Math.abs(target) * 0.02))
      if (!l) { rows.push(`${tag} ${target}: not in V36`); continue }
      matched++
      const off = Math.abs(l.duration - real) > Math.max(0.1, 0.15 * real)
      if (off) far++
      rows.push(`${tag} ${target}: real ${real} sim ${l.duration.toFixed(2)}${off ? ' FAR' : ''}`)
    }
    console.log(rows.join('\n'))
    expect(matched).toBeGreaterThanOrEqual(6)
    expect(far).toBe(0)
  })
})
