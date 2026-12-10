import { describe, expect, test } from 'vitest'
import { defaultProfile, validateProfile, type Profile } from '../src/core/model'
import { Hardware, preparePhysics } from '../src/core/plant'
import { compareRuns, parseRealLines, profileForReal, stepGaps } from '../src/core/realrun'
import { DT } from '../src/core/simulation'

// Real robot, 9 Dec 2026 (Auto Viewer): with an 8% floor every TurnPID stalled about 10 degrees short; with 15% the
// left turns (negative angles) still stalled while the right turns finished; with 20% every turn finished. The
// drive friction in the profile reproduces where those thresholds lie.

type Turn = 'cw' | 'ccw'
/** Drive each side by voltage, as the program's zPIDSetSides does in autonomous: pct of 12 V, forward positive. */
function sides(hw: Hardware, leftPct: number, rightPct: number) {
  // The plant reads a left motor turning backwards (in its own sense) as the left side going forward.
  for (const n of ['PIDLeft2', 'PIDLeft10']) { const m = hw.motor(n); m.spin(-m.sign * Math.sign(leftPct), Math.abs(leftPct) * 0.12) }
  for (const n of ['PIDRight11', 'PIDRight17']) { const m = hw.motor(n); m.spin(m.sign * Math.sign(rightPct), Math.abs(rightPct) * 0.12) }
}
/** Turn in place: right (clockwise, heading up) drives the left side forward. */
const spin = (hw: Hardware, dir: Turn, pct: number) => dir === 'cw' ? sides(hw, pct, -pct) : sides(hw, -pct, pct)
const straight = (hw: Hardware, pct: number) => sides(hw, pct, pct)
async function rig(profile: Partial<Profile> = {}) {
  await preparePhysics()
  const hw = new Hardware({ ...defaultProfile, ...profile }, { x: 0, y: 0, heading: 0 }, 'physics', 'relative')
  let t = 0
  const run = (s: number) => { for (let i = 0; i < Math.round(s / DT); i++) { hw.update(DT, t, t); t += DT } }
  run(0.05)
  return { hw, run }
}
async function turned(dir: Turn, pct: number, seconds = 1, profile: Partial<Profile> = {}) {
  const { hw, run } = await rig(profile)
  try {
    const h0 = hw.pose.heading
    spin(hw, dir, pct); run(seconds)
    return hw.pose.heading - h0
  } finally { hw.dispose() }
}

describe('Drive friction under voltage commands', () => {
  test('12% (an 8% floor plus a 10 degree error) does not start a turn either way', async () => {
    expect(Math.abs(await turned('cw', 12))).toBeLessThan(1)
    expect(Math.abs(await turned('ccw', 12))).toBeLessThan(1)
  })
  test('15% starts a right turn but not a left one', async () => {
    expect(await turned('cw', 15)).toBeGreaterThan(5)
    expect(Math.abs(await turned('ccw', 15))).toBeLessThan(1)
  })
  test('20% turns both ways', async () => {
    expect(await turned('cw', 20)).toBeGreaterThan(10)
    expect(await turned('ccw', 20)).toBeLessThan(-10)
  })
  test('a moving turn keeps going on less than it needs to start, and stops below that', async () => {
    const { hw, run } = await rig()
    try {
      spin(hw, 'ccw', 30); run(0.3)
      spin(hw, 'ccw', 15); const a = hw.pose.heading; run(0.4)
      expect(hw.pose.heading - a).toBeLessThan(-3)
      spin(hw, 'ccw', 12); run(0.4); const b = hw.pose.heading; run(0.4)
      expect(Math.abs(hw.pose.heading - b)).toBeLessThan(1)
    } finally { hw.dispose() }
  })
  test('a low battery leaves too little to start a turn that a full one starts', async () => {
    // 18% against a 16% start: a full battery turns; at 10% charge the sag leaves about 15.6%.
    expect(await turned('ccw', 18, 1, { batteryPct: 100 })).toBeLessThan(-3)
    expect(Math.abs(await turned('ccw', 18, 1, { batteryPct: 10 }))).toBeLessThan(1)
  })
  test('driving straight needs only a few percent', async () => {
    const { hw, run } = await rig()
    try {
      straight(hw, 2); run(0.5)
      expect(Math.hypot(hw.pose.x, hw.pose.y)).toBeLessThan(2)
      straight(hw, 8); run(0.5)
      expect(Math.hypot(hw.pose.x, hw.pose.y)).toBeGreaterThan(10)
    } finally { hw.dispose() }
  })
  test('velocity commands (driver control) push through: 10% still turns', async () => {
    const { hw, run } = await rig()
    try {
      for (const n of ['PIDLeft2', 'PIDLeft10', 'PIDRight11', 'PIDRight17']) hw.motor(n).setVelocity(10)
      for (const n of ['PIDLeft2', 'PIDLeft10']) hw.motor(n).spin(-hw.motor(n).sign)
      for (const n of ['PIDRight11', 'PIDRight17']) hw.motor(n).spin(-hw.motor(n).sign)
      const h0 = hw.pose.heading; run(1)
      expect(hw.pose.heading - h0).toBeGreaterThan(5)
    } finally { hw.dispose() }
  })
  test('zero friction turns like before', async () => {
    expect(await turned('ccw', 12, 1, { turnStartCwPct: 0, turnStartCcwPct: 0, turnKeepCwPct: 0, turnKeepCcwPct: 0, driveStartPct: 0 })).toBeLessThan(-10)
  })
})

describe('Intake with a stack', () => {
  test('a caught stack jams the rollers intakeSeatTurns past the catch, as on 15:10 (IntakeMove 4 got 3.47 turns)', async () => {
    const { hw, run } = await rig()
    try {
      const m = hw.motor('Motor3')
      m.timeoutS = 3
      hw.stackCaughtAt = m.turns
      const t0 = m.turns
      m.spinFor(1, 4, 0.05); run(3.2)
      expect(m.status).toBe('timeout')
      expect(m.turns - t0).toBeCloseTo(defaultProfile.intakeSeatTurns, 1)
      m.spinFor(1, 0.5, 3.25); run(0.5)
      expect(m.turns - t0).toBeCloseTo(defaultProfile.intakeSeatTurns, 1)
      // Out still turns (as far as the ratchet lets it).
      m.spinFor(-1, 1, 3.75); run(0.5)
      expect(m.turns - t0).toBeLessThan(defaultProfile.intakeSeatTurns - 0.1)
    } finally { hw.dispose() }
  })
  test('without a stack the same move finishes', async () => {
    const { hw, run } = await rig()
    try {
      const m = hw.motor('Motor3')
      m.timeoutS = 3
      m.spinFor(1, 4, 0.05); run(2.5)
      expect(m.status).toBe('done')
    } finally { hw.dispose() }
  })
})

describe('Real vs simulation', () => {
  const real = parseRealLines([
    '#R,1,63,1,150,V1S1B1R1H1',
    '#S,15,40,TN,4920,6020,-59,-3.87,F-4 V',
    '#S,17,42,DR,6020,7180,486.72,1.84,OK B',
    '#S,13,38,LF,7200,7780,0.54,0,OK',
  ], 'Live 1:32:12 PM')
  test('a run is simulated with the battery charge it started with', () => {
    expect(real.info?.battery).toBe(63)
    expect(profileForReal(defaultProfile, real).batteryPct).toBe(63)
    expect(profileForReal(defaultProfile, { ...real, info: undefined }).batteryPct).toBe(defaultProfile.batteryPct)
  })
  test('steps far from the real ones are flagged: time over 15%, a different result, a far error', () => {
    const sim = parseRealLines([
      '#S,15,40,TN,4900,5900,-59,-1.2,OK',     // finished where the real turn stalled
      '#S,17,42,DR,6000,7200,486.72,3,OK',    // 1.20 s vs 1.16 s: close
      '#S,13,38,LF,7200,8100,0.54,0,OK',      // 0.90 s vs 0.58 s: too slow
    ], 'Simulation')
    const c = compareRuns(real, sim)
    expect(c.pairs.map(p => stepGaps(p))).toEqual([
      { time: false, result: true, error: false, any: true },
      { time: false, result: false, error: false, any: false },
      { time: true, result: false, error: false, any: true },
    ])
    expect(c.far).toBe(2)
  })
})

test('a profile saved before the timing fit takes the fitted speeds where it kept the old defaults', () => {
  const { intakeOutRps: _a, liftDownRps: _b, ...old } = defaultProfile
  const upgraded = validateProfile({ ...old, liftRps: 1.26, intakeRps: 2.6, ratchetTurns: 0.19 })
  expect([upgraded.liftRps, upgraded.intakeRps, upgraded.ratchetTurns]).toEqual([defaultProfile.liftRps, defaultProfile.intakeRps, defaultProfile.ratchetTurns])
  expect(validateProfile({ ...old, liftRps: 1.1 }).liftRps).toBe(1.1)
  expect(validateProfile({ ...defaultProfile, liftRps: 1.26 }).liftRps).toBe(1.26)
})
