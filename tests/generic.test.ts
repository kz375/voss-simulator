import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { blocking, parseBlocks, routeSteps } from '../src/core/blocks'
import { idealRoute, routeForSource } from '../src/core/model'
import { genericProfile, gearRatio, guessRole, rigFor, wheelDiameter } from '../src/core/rig'
import { headless, Simulation } from '../src/core/simulation'

const load = (name: string) => parseBlocks(new Uint8Array(readFileSync('tests/fixtures/' + name + '.v5blocks')), name + '.v5blocks')
const origin = { x: 0, y: 0, heading: 0 }
/** Replace one block type in a fixture's workspace. */
async function edited(name: string, edit: (workspace: string) => string, config?: (c: Record<string, unknown>[]) => Record<string, unknown>[]) {
  const json = JSON.parse(readFileSync('tests/fixtures/' + name + '.v5blocks', 'utf8'))
  json.workspace = edit(json.workspace)
  if (config) json.robotConfig = config(json.robotConfig)
  return parseBlocks(new TextEncoder().encode(JSON.stringify(json)), name + '-edited.v5blocks')
}

describe('Generic robots: VEXcode Drivetrain', () => {
  test('reads the Drivetrain, motor group, piston and controller from the device list', async () => {
    const p = await load('drivetrain')
    expect(blocking(p.issues)).toEqual([])
    expect(p.issues.map(i => i.type)).toEqual(['v5_screen_draw_circle'])
    const rig = rigFor(p)
    expect(rig.kind).toBe('generic')
    expect(rig.drivetrain).toMatchObject({ motorsPerSide: 2, rpm: 600, wheelDiameterMm: 82.55, ratio: 0.75, trackMm: 300, wheelbaseMm: 260, sensor: 'inertial', reversed: false })
    expect(rig.pneumatics).toEqual(['Clamp'])
    expect(rig.controller?.drive).toBe('tank')
    expect(rig.controller?.bindings).toEqual([{ forward: 'ButtonL1', reverse: 'ButtonL2', motor: 'Arm', invert: false }])
    expect(p.motors.map(m => m.name)).toEqual(['LeftDriveSmart', 'RightDriveSmart', 'Intake', 'Arm'])
    const profile = genericProfile(p)
    expect(profile.physicalMmPerTurn).toBeCloseTo(Math.PI * 82.55 * 0.75, 1)
    expect(profile.physicalTrackMm).toBe(300)
  })
  test('plans the route from the Drivetrain blocks, one step per block', async () => {
    const p = await load('drivetrain')
    const steps = [...routeSteps(p).values()]
    expect(steps.map(s => s.label)).toEqual(['Drive 600 mm', 'Turn right 90°', 'Intake 2 rev', 'Clamp high', 'Drive −12 in', 'control wait until', 'Turn to 180°', 'Arm to 90 deg'])
    const end = idealRoute(routeForSource(p.hash)).ends.at(-1)!
    expect(end.x).toBeCloseTo(-304.8, 3)
    expect(end.y).toBeCloseTo(600, 3)
    expect(end.heading).toBeCloseTo(180, 3)
  })
  test('drives, turns with the inertial sensor, runs mechanisms and pistons (kinematic)', async () => {
    const p = await load('drivetrain')
    const r = await headless(p, { physics: 'kinematic', mode: 'diagnostic', record: true, profile: genericProfile(p), start: origin })
    expect(r.completed).toBe(true)
    expect(r.final.pose.x).toBeCloseTo(-304.8, -1)
    expect(Math.abs(r.final.pose.y - 600)).toBeLessThan(15)
    expect(Math.abs(r.final.pose.heading - 180)).toBeLessThanOrEqual(1.01)
    expect(r.final.pistons).toEqual({ Clamp: true })
    expect(r.final.motors.Intake.turns).toBeCloseTo(2, 3)
    expect(r.final.motors.Arm.turns).toBeCloseTo(0.25, 3)
    expect(Number(r.console?.[0].text)).toBeCloseTo(r.final.pose.heading, 0)
    // Drive and turn blocks are logged like the Override program's own moves.
    expect(r.logs.map(l => l.tag)).toEqual(['DR', 'TN', 'TN'])
    expect(r.logs.every(l => l.code === 1)).toBe(true)
    expect(r.options.rig?.kind).toBe('generic')
  })
  test('runs with physics on the match field', async () => {
    const p = await load('drivetrain')
    const r = await headless(p, { physics: 'physics', layout: 'match', mode: 'diagnostic', record: false, profile: genericProfile(p), start: { x: -900, y: -900, heading: 0 } })
    expect(r.completed).toBe(true)
    expect(r.final.local.y).toBeGreaterThan(450)
    expect(Math.abs(((r.final.local.heading - 180) % 360 + 540) % 360 - 180)).toBeLessThan(4)
  })
  test('the configured tank drive runs in driver mode', async () => {
    const p = await load('drivetrain')
    const s = await Simulation.create(p, { physics: 'kinematic', mode: 'driver', record: false, profile: genericProfile(p), start: origin })
    try {
      s.hardware.axes = { Axis1: 0, Axis2: 80, Axis3: 80, Axis4: 0 }
      s.step(200)
      expect(s.frame.local.y).toBeGreaterThan(500)
      s.hardware.axes = { Axis2: -50, Axis3: 50 }
      s.step(100)
      expect(s.frame.local.heading).toBeGreaterThan(20)
      s.hardware.axes = {}
      s.hardware.buttons = new Set(['ButtonL1'])
      s.step(100)
      expect(s.frame.motors.Arm.turns).toBeGreaterThan(0.3)
    } finally { s.dispose() }
  })
  test('Drivetrain blocks need a Drivetrain; unknown blocks still stop the run', async () => {
    const noDrive = await edited('drivetrain', w => w, c => c.filter(d => d.deviceType !== 'Drivetrain'))
    expect(blocking(noDrive.issues).some(i => i.reason === 'Needs a Drivetrain in the device list')).toBe(true)
    const unknown = await edited('drivetrain', w => w.replace('type="v5_drivetrain_turn_for"', 'type="v5_made_up_block"'))
    expect(blocking(unknown.issues).map(i => i.type)).toEqual(['v5_made_up_block'])
    await expect(headless(unknown, { physics: 'kinematic' })).rejects.toThrow('unsupported features')
  })
})

describe('Generic robots: separate motors', () => {
  test('guesses the drive motors from their names', async () => {
    const p = await load('motors')
    const rig = rigFor(p)
    expect(rig.left.map(m => m.name)).toEqual(['LeftFront', 'LeftBack'])
    expect(rig.right).toEqual([{ name: 'RightFront', dir: -1 }, { name: 'RightBack', dir: -1 }])
    expect(['Lift', 'Intake', 'Roller', 'Motor1'].map(guessRole)).toEqual(['mechanism', 'mechanism', 'mechanism', 'mechanism'])
    expect(['LF', 'L1', 'lBack', 'left_motor', 'RB', 'R2', 'rFront'].map(guessRole)).toEqual(['left', 'left', 'left', 'left', 'right', 'right', 'right'])
  })
  test('the “when started” stack runs as the route when there is no Autonomous event', async () => {
    const p = await load('motors')
    expect(blocking(p.issues)).toEqual([])
    expect(p.issues.map(i => i.type)).toEqual(['entrypoint'])
    const r = await headless(p, { physics: 'kinematic', mode: 'diagnostic', record: false, profile: genericProfile(p), start: origin })
    expect(r.completed).toBe(true)
    expect(r.final.pose.y).toBeCloseTo(2 * Math.PI * 101.6, -1)
    expect(Math.abs(r.final.pose.heading)).toBeLessThan(0.01)
    expect(r.final.motors.Lift.turns).toBeCloseTo(0.5, 3)
  })
  test('the wiring chosen in Robot setup decides which way each side drives', async () => {
    const p = await load('motors')
    const rig = rigFor(p, { RightFront: { role: 'right', flip: true }, RightBack: { role: 'right', flip: true } })
    const r = await headless(p, { physics: 'kinematic', mode: 'diagnostic', record: false, profile: genericProfile(p), start: origin, rig })
    expect(Math.abs(r.final.pose.y)).toBeLessThan(5)
    expect(Math.abs(r.final.pose.heading)).toBeGreaterThan(90)
  })
})

describe('Drivetrain settings', () => {
  test('wheel sizes and gear ratios as VEXcode writes them', () => {
    expect(wheelDiameter('wheel4in')).toBeCloseTo(101.6, 3)
    expect(wheelDiameter('wheel3_25in')).toBeCloseTo(82.55, 3)
    expect(wheelDiameter('wheel2_75in')).toBeCloseTo(69.85, 3)
    expect(wheelDiameter('200mm')).toBe(200)
    expect(gearRatio('1:1')).toBe(1)
    expect(gearRatio('36:60')).toBeCloseTo(0.6, 6)
    expect(gearRatio('bad')).toBe(1)
  })
})
