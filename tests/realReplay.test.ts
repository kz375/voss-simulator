import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { competitionStackCheckStart, localToField } from '../src/core/model'
import { parseRealLines, parseViewerRuns, readSavedReal, realKey, rememberRun } from '../src/core/realrun'
import { activeRealStep, alignedTime, buildRealReplay, frameLookup, mechanismTrack, samplePose, stepAlignment } from '../src/core/realReplay'
import { defaults, headless, type Options } from '../src/core/simulation'

const program = parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')), 'Override V36')
const kin: Options = { ...defaults, physics: 'kinematic', layout: 'match', start: competitionStackCheckStart, record: true, mode: 'diagnostic' }

/** A simulated run's console is exactly the telemetry the real robot prints, so it stands in for a real run. */
async function fakeRealRun() {
  const p = await program
  const sim = await headless(p, kin)
  const real = parseRealLines(sim.console!.map(c => c.text), 'robot')
  return { p, sim, real }
}

test('A real run replays along its recorded odometry, with lift, intake and drive encoders', async () => {
  const { p, sim, real } = await fakeRealRun()
  expect(real.odo.length).toBeGreaterThan(50)
  expect(real.odo[20].left).toBeTypeOf('number')
  const replay = await buildRealReplay({ real, options: kin, program: { name: p.name, hash: p.hash, motors: p.motors }, objects: false, sim })
  expect(replay.real.steps.length).toBe(real.steps.length)
  expect(replay.duration).toBeGreaterThanOrEqual(real.steps.at(-1)!.end)
  const simAt = frameLookup(sim.frames)
  for (const t of [1, 2.5, 5, 8, 12]) {
    const f = frameLookup(replay.frames)(t)!, g = simAt(t)!
    // Position: the recorded odometry placed from the start; the simulated run's own odometry says the same.
    const expected = localToField(g.odom, kin.start)
    expect(Math.hypot(f.pose.x - expected.x, f.pose.y - expected.y)).toBeLessThan(15)
    expect(f.lift).toBeCloseTo(g.lift, 1)
    expect(f.motors.PIDLeft2.turns).toBeCloseTo(g.motors.PIDLeft2.turns, 0)
    expect(f.gap).toBeGreaterThanOrEqual(0)
  }
  // Every step pairs with the simulated run of the same program.
  expect(replay.real.pairs!.every(x => x.sim)).toBe(true)
  expect(replay.logs.length).toBe(real.steps.filter(s => s.type !== 'AND').length)
})

test('Mechanism tracks and the highlighted step follow the step records', () => {
  const steps = [
    { n: 1, line: 1, type: 'IN', start: 0, end: 1, target: 2, err: 0, ok: true },
    { n: 2, line: 2, type: 'LF', start: 0.5, end: 1.5, target: 0.4, err: 0, ok: true },
    { n: 3, line: 3, type: 'DR', start: 1, end: 3, target: 600, err: 2, ok: true },
    { n: 4, line: 4, type: 'IN', start: 2, end: 2.5, target: -1, err: 0, ok: true },
    { n: 5, line: 5, type: 'AND', start: 0, end: 3, target: 1, err: 0, ok: true },
  ]
  const lift = mechanismTrack(steps, 'LF', true), intake = mechanismTrack(steps, 'IN', false)
  expect(lift(0.25)).toBe(0); expect(lift(1)).toBeCloseTo(0.2); expect(lift(2)).toBeCloseTo(0.4)
  expect(intake(0.5)).toBeCloseTo(1); expect(intake(1.5)).toBeCloseTo(2); expect(intake(3)).toBeCloseTo(1)
  expect(activeRealStep(steps, 1.2)?.n).toBe(3)
  expect(activeRealStep(steps, 0.7)?.n).toBe(2)
  expect(activeRealStep(steps, 4)?.n).toBe(4)
  const run = { name: 'r', steps, odo: [{ t: 0, x: 0, y: 0, yaw: 0 }, { t: 1, x: 10, y: 100, yaw: 90 }] }
  expect(samplePose(run, 0.5)).toMatchObject({ x: 5, y: 50, heading: 45 })
})

test('Runs saved by the Auto Viewer are read from its storage format', async () => {
  const { sim } = await fakeRealRun()
  const stored = JSON.stringify([
    { id: 'a1', name: 'Practice 1', note: 'new battery', lines: sim.console!.map(c => ({ t: c.time, s: c.text })) },
    { id: 'b2', name: 'Empty', lines: [{ t: 0, s: 'hello' }] },
  ])
  const list = parseViewerRuns(stored)
  expect(list.map(x => x.id)).toEqual(['a1'])
  expect(list[0].run.name).toBe('Practice 1 – new battery')
  expect(list[0].run.viewerId).toBe('a1')
  expect(list[0].samples).toBeGreaterThan(50)
  expect(parseViewerRuns('not json')).toEqual([])
  expect(parseViewerRuns(null)).toEqual([])
})

test('A run without position samples cannot be replayed', async () => {
  const p = await program
  const real = parseRealLines(['#S,1,1,DR,0,1000,600,2,OK'], 'steps only')
  await expect(buildRealReplay({ real, options: kin, program: { name: p.name, hash: p.hash }, objects: false })).rejects.toThrow(/#O/)
})

test('With field objects on, the replayed robot pushes and picks up objects in physics', async () => {
  const p = await program
  const physics: Options = { ...kin, physics: 'physics' }
  const sim = await headless(p, physics)
  const real = parseRealLines(sim.console!.map(c => c.text), 'robot')
  const replay = await buildRealReplay({ real, options: physics, program: { name: p.name, hash: p.hash, motors: p.motors }, objects: true })
  expect(replay.real.objects).toBe(true)
  expect(replay.options.physics).toBe('physics')
  const first = replay.frames[0], last = replay.frames.at(-1)!
  expect(last.pieces.length).toBeGreaterThan(0)
  const moved = last.pieces.filter(piece => {
    const before = first.pieces.find(x => x.id === piece.id)
    return before && Math.hypot(piece.x - before.x, piece.y - before.y) > 20
  })
  expect(moved.length).toBeGreaterThan(0)
  // The robot keeps to the recording; objects only nudge it.
  const recorded = localToField({ x: real.odo.at(-1)!.x, y: real.odo.at(-1)!.y, heading: real.odo.at(-1)!.yaw }, physics.start)
  expect(Math.hypot(last.pose.x - recorded.x, last.pose.y - recorded.y)).toBeLessThan(120)
}, 120000)

test('The ghost is aligned by step: a slower real robot still lines up with the simulation step by step', async () => {
  const p = await program
  const sim = await headless(p, kin)
  // The same run, 25 % slower in every step.
  const slow = sim.console!.map(c => c.text.replace(/^#O,(\d+)/, (_, t) => '#O,' + Math.round(+t * 1.25))
    .replace(/^(#S,\d+,\d+,\w+,)(\d+),(\d+)/, (_, head, a, b) => head + Math.round(+a * 1.25) + ',' + Math.round(+b * 1.25)))
  const real = parseRealLines(slow, 'slow robot')
  const replay = await buildRealReplay({ real, options: kin, program: { name: p.name, hash: p.hash, motors: p.motors }, objects: false, sim })
  const anchors = replay.real.align!
  expect(anchors.length).toBeGreaterThan(5)
  for (const [r, s] of anchors) expect(Math.abs(s - r / 1.25)).toBeLessThan(0.03)
  expect(alignedTime(anchors, 5)).toBeCloseTo(4, 1)
  // Aligned, the ghost stays with the robot; compared at the same clock time it would drift far ahead.
  const gaps = replay.frames.filter(f => f.time > 1 && f.time < real.steps.at(-1)!.end).map(f => f.gap!)
  expect(Math.max(...gaps)).toBeLessThan(80)
  const at = frameLookup(sim.frames), t = 6
  const unaligned = Math.hypot(at(t)!.pose.x - frameLookup(replay.frames)(t)!.pose.x, at(t)!.pose.y - frameLookup(replay.frames)(t)!.pose.y)
  expect(unaligned).toBeGreaterThan(100)
  expect(stepAlignment([])).toEqual([[0, 0]])
})

test('Runs opened from the Auto Viewer are kept once each, newest first', async () => {
  const { real } = await fakeRealRun()
  const a = { ...real, viewerId: 'a1', name: 'A' }, b = { ...real, viewerId: 'b2', name: 'B' }
  let list = rememberRun([], a, new Date(1))
  list = rememberRun(list, b, new Date(2))
  list = rememberRun(list, { ...a, name: 'A again' }, new Date(3))
  expect(list.map(x => x.name)).toEqual(['A again', 'B'])
  expect(realKey(a)).toBe('vav:a1')
  // Without an Auto Viewer id, the same records give the same key.
  expect(realKey({ ...real })).toBe(realKey({ ...real, name: 'other name' }))
  expect(readSavedReal(JSON.parse(JSON.stringify(list))).length).toBe(2)
  expect(readSavedReal([{ key: 'x', name: 'bad', run: { steps: [{}], odo: [] } }, 'junk'])).toEqual([])
})
