import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { calibrate, combos, steps, sweepCombo } from '../src/core/jobs'
import { competitionStackCheckStart, defaultProfile } from '../src/core/model'
import { compareRuns, pairSteps, parseRealFile, simAsReal } from '../src/core/realrun'
import { defaults, headless, type Options } from '../src/core/simulation'
import { benchResults, benchSupport } from '../src/core/testbench'
import { timingAnalysis } from '../src/core/timing'

const program = parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')), 'Override V36')
const kin: Options = { ...defaults, physics: 'kinematic', layout: 'match', start: competitionStackCheckStart, record: false }

test('Skills mode runs for 60 s and odometry comes from the program', async () => {
  const r = await headless(await program, { ...kin, mode: 'skills', record: true })
  expect(r.duration).toBe(60)
  expect(r.status).toBe('60 s limit')
  expect(r.odomSource).toBe('program')
  const last = r.frames.at(-1)!
  expect(last.odom.x).toBeCloseTo(Number(last.vars.poseX), 6)
  expect(last.odom.y).toBeCloseTo(Number(last.vars.poseY), 6)
})

test('Time analysis covers every step and finds steps that could share time', async () => {
  const p = await program
  const r = await headless(p, { ...kin, mode: 'diagnostic' })
  const t = timingAnalysis(r, p)
  expect(t.finished).toBe(true)
  expect(t.rows.length).toBe(r.steps.length)
  expect(t.total).toBeGreaterThan(10)
  expect(t.savings.length).toBeGreaterThan(0)
  for (const s of t.savings) expect(s.steps[1]).toBe(s.steps[0] + 1)
})

test('Test bench runs the program’s own My Blocks and groups results by #T markers', async () => {
  const p = await program
  expect(Object.values(benchSupport(p)).every(Boolean)).toBe(true)
  const r = await headless(p, { ...kin, layout: 'relative', mode: 'diagnostic', bench: ['T1', 'T6'], limitS: 120 })
  const res = benchResults(r)
  expect(res.map(x => x.id)).toEqual(['T1', 'T6'])
  expect(res[0].count).toBe(8)
  expect(res[0].logs.every(l => l.tag === 'TN')).toBe(true)
  expect(res[1].logs.every(l => l.tag === 'LF')).toBe(true)
}, 120_000)

test('PID sweep combinations and scoring', async () => {
  const p = await program
  expect(steps(1, 2, 3)).toEqual([1, 1.5, 2])
  const cs = combos([{ name: 'tuneTurnKp', values: [1, 1.4] }, { name: 'tuneTurnKd', values: [0.1, 0.2] }])
  expect(cs).toHaveLength(4)
  const row = await sweepCombo(p, kin, cs[0], 2)
  expect(row.runs).toBe(2)
  expect(row.score).toBeGreaterThanOrEqual(row.meanS)
})

test('Real-robot logs parse, pair with the simulation, and calibration lowers the gap', async () => {
  const p = await program
  // A "real" run made by the simulator with a slower drive response; calibration should move toward it.
  const physics: Options = { ...kin, physics: 'physics' }
  const fake = await headless(p, { ...physics, mode: 'competition', profile: { ...defaultProfile, driveTauS: 0.16 } })
  const text = (fake.console ?? []).map(c => c.text).join('\n')
  const [real] = parseRealFile(text, 'fake')
  expect(real.steps.length).toBeGreaterThan(10)
  expect(real.info?.mmPerTurn).toBe(150)
  const json = JSON.stringify({ format: 'override-auto-viewer', runs: [{ name: 'x', lines: text.split('\n').map(s => ({ t: 0, s })) }] })
  expect(parseRealFile(json, 'f')[0].steps.length).toBe(real.steps.length)
  expect(pairSteps(real.steps, real.steps).every(x => x.sim)).toBe(true)
  const result = await calibrate(p, physics, real, ['driveTauS'])
  expect(result.after).toBeLessThanOrEqual(result.before)
  console.log('calibration', result.before.toFixed(4), '->', result.after.toFixed(4), JSON.stringify(result.changed))
  const sim = await headless(p, { ...physics, mode: 'competition' })
  expect(compareRuns(real, simAsReal(sim)).matched).toBeGreaterThan(5)
}, 240_000)
