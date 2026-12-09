import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { parseBlocks, type Program } from '../src/core/blocks'
import { fieldFixtures, intakeGeometry, loaderTube } from '../src/core/collision'
import { halfField, loaders, loaderSpec, loadZones, stockAfter, type LoaderAction } from '../src/core/field'
import { startZoneNotes } from '../src/core/loading'
import { defaultProfile } from '../src/core/model'
import { Hardware, preparePhysics } from '../src/core/plant'
import { DT, Simulation } from '../src/core/simulation'
import { readReplay } from '../src/core/storage'

let program: Program
beforeAll(async () => {
  program = await parseBlocks(new Uint8Array(readFileSync('public/reference/v32-legacy.v5blocks')))
  await preparePhysics()
})
const l0 = loaders[0]
/** Distance of a field point from loader 0's wall, into the field. */
const depth = (x: number) => x + halfField

describe('Loader geometry (Appendix A, Loader Specifications)', () => {
  test('tube, bracket and positions follow the drawing', () => {
    const at = [[-halfField, -1492.6], [-halfField, 1492.6], [halfField, -1492.6], [halfField, 1492.6]]
    loaders.forEach((l, i) => { expect(l.x).toBeCloseTo(at[i][0], 6); expect(l.y).toBeCloseTo(at[i][1], 6) })
    expect(depth(l0.axisX)).toBeCloseTo(47.5, 5)
    const lowered = loaderTube(l0, 0)[0], raised = loaderTube(l0, loaderSpec.travel)[0]
    expect(lowered.z - loaderSpec.tubeLength / 2).toBeCloseTo(82.5, 5)
    expect(lowered.z + loaderSpec.tubeLength / 2).toBeCloseTo(365, 5)
    expect(raised.z + loaderSpec.tubeLength / 2).toBeCloseTo(583.5, 5)
    expect(raised.z - loaderSpec.tubeLength / 2).toBeCloseTo(301, 5)
    // The wall slabs leave the 86 mm opening clear.
    for (const f of loaderTube(l0, 0)) expect(Math.hypot(f.x - l0.axisX, f.y - l0.y) - loaderSpec.tubeWall / 2).toBeCloseTo(43, 5)
    // The tube sits between the back plate and the collar's front bar, inside the 95 mm collar.
    const r = loaderSpec.bore / 2 + loaderSpec.tubeWall
    expect(depth(l0.axisX) - r).toBeGreaterThanOrEqual(loaderSpec.plate)
    expect(depth(l0.axisX) + r).toBeLessThanOrEqual(loaderSpec.depth - loaderSpec.plate)
    const bracket = fieldFixtures().filter(f => f.id === 'Loader 1')
    expect(bracket.length).toBe(4)
    for (const f of bracket) {
      if (f.shape !== 'box') throw new Error('box expected')
      expect(f.z + f.height / 2).toBeLessThanOrEqual(loaderSpec.bracketHeight + 1e-6)
      expect(Math.abs(f.y - l0.y)).toBeLessThanOrEqual(loaderSpec.bracketWidth / 2)
      expect(depth(f.x)).toBeLessThanOrEqual(loaderSpec.depth)
    }
  })

  test('Load Zones: outer tape edges on the tile centre and past the first seam teeth', () => {
    const z = loadZones[0]
    expect(z.minX).toBe(-halfField)
    expect(z.maxX).toBeCloseTo(-halfField + 293.55, 5)
    expect(z.minY).toBe(-halfField)
    expect(z.maxY).toBeCloseTo(-halfField + 587.1 + 10 + 25.4, 5)
    expect(loadZones[3].minX).toBeCloseTo(halfField - 293.55, 5)
    expect(loadZones[3].minY).toBeCloseTo(halfField - 622.5, 5)
  })
})

describe('Match Loads', () => {
  const plan: LoaderAction[] = [
    { time: 0, loader: 0, action: 'stack', pin: 'red' },
    { time: 0, loader: 0, action: 'cup' },
    { time: 0, loader: 0, action: 'pin', pin: 'blue' },
  ]

  test('dropped in through the top, they settle standing in the tube on the tiles', async () => {
    const s = await Simulation.create(program, { layout: 'skills', mode: 'driver', loads: plan })
    try {
      const loads = s.frame.pieces.filter(p => p.id.startsWith('m'))
      expect(loads.map(p => p.kind)).toEqual(['cup', 'pin', 'cup', 'pin'])
      for (const p of loads) {
        expect(s.hardware.loaderAt(p.x, p.y)).toBe(0)
        expect(p.horizontal).toBe(false)
      }
      const sorted = [...loads].sort((a, b) => a.z - b.z)
      // Inside the tube a piece can lean only as far as the 86 mm bore lets it.
      for (const p of sorted.filter(p => p.z < 300)) expect(Math.hypot(p.x - l0.axisX, p.y - l0.y)).toBeLessThan(6)
      // The bottom cup stands on the tiles; the nested pin stays in it.
      expect(sorted[0].id).toBe('m1')
      expect(sorted[0].z).toBeGreaterThan(80)
      expect(sorted[0].z).toBeLessThan(86)
      expect(loads.find(p => p.id === 'm2')?.stackOn).toBe('m1')
      expect(s.hardware.ruleNotes).toEqual([])
      expect(s.frame.loaders).toEqual([0, 0, 0, 0])
    } finally { s.dispose() }
  })

  test('a loader is raised 218.5 mm, and the run records it', async () => {
    const s = await Simulation.create(program, { layout: 'skills', mode: 'driver', loads: [{ time: .2, loader: 1, action: 'raise' }] })
    try {
      s.step(Math.round(.25 / DT))
      expect(s.frame.loaders![1]).toBeGreaterThan(0)
      expect(s.frame.loaders![1]).toBeLessThan(loaderSpec.travel)
      s.step(Math.round(.5 / DT))
      expect(s.frame.loaders).toEqual([0, loaderSpec.travel, 0, 0])
      // A live load during the run goes into the run's plan.
      expect(s.load({ loader: 0, action: 'cup' })).toBe(true)
      expect(s.options.loads?.at(-1)).toMatchObject({ loader: 0, action: 'cup' })
      const replay = readReplay(JSON.parse(JSON.stringify(s.result())))
      expect(replay.options.loads).toHaveLength(2)
    } finally { s.dispose() }
  })

  test('stock and rules: Skills use the red loaders only, a match loads only in the driver period', async () => {
    const eight = Array.from({ length: 8 }, (): LoaderAction => ({ time: 0, loader: 0, action: 'cup' }))
    expect(stockAfter('skills', eight).refused).toHaveLength(1)
    const skills = await Simulation.create(program, { layout: 'skills', mode: 'driver', loads: [...eight, { time: 0, loader: 2, action: 'raise' }] })
    try {
      expect(skills.frame.pieces.filter(p => p.id.startsWith('m'))).toHaveLength(7)
      expect(skills.hardware.ruleNotes.map(n => n.rule)).toEqual(['Stock', 'RSC2'])
    } finally { skills.dispose() }
    const match = await Simulation.create(program, { layout: 'match', mode: 'competition', start: { x: -1320, y: 0, heading: 90 },
      loads: [{ time: 0, loader: 2, action: 'cup' }] })
    try {
      const notes = match.hardware.ruleNotes.map(n => n.rule + ' ' + n.text)
      expect(notes).toHaveLength(2)
      expect(notes[0]).toMatch(/SG11.*Driver Controlled Period/)
      expect(notes[1]).toMatch(/SG11.*own alliance/)
      expect(match.result().rules).toHaveLength(2)
    } finally { match.dispose() }
  })

  test('SG1: a start inside a Load Zone is flagged', () => {
    expect(startZoneNotes('match', defaultProfile, { x: -1320, y: 0, heading: 90 })).toEqual([])
    const inside = startZoneNotes('match', defaultProfile, { x: -halfField + 300, y: -halfField + 300, heading: 0 })
    expect(inside.map(n => [n.rule, n.loader])).toEqual([['SG1', 0]])
  })

  test('a robot takes the bottom load from the opening under the tube, never one higher up', async () => {
    const { gripY } = intakeGeometry(defaultProfile)
    const run = (liftMm: number) => {
      const h = new Hardware(defaultProfile, { x: l0.axisX + gripY, y: l0.y, heading: -90 }, 'physics', 'skills')
      try {
        h.loaderAction({ time: 0, loader: 0, action: 'pin', pin: 'red' })
        h.loaderAction({ time: 0, loader: 0, action: 'pin', pin: 'blue' })
        for (let i = 0; i < 400; i++) h.update(DT, i * DT, -1)
        h.lift = liftMm / defaultProfile.liftTravelMmPerTurn
        for (let i = 0; i < 5; i++) h.update(DT, (400 + i) * DT, -1)
        h.motor('Motor3').spin(1)
        for (let i = 0; i < 120; i++) h.update(DT, (405 + i) * DT, i * DT)
        // The robot is still where it started, right at the loader.
        expect(Math.abs(h.pose.x - (l0.axisX + gripY))).toBeLessThan(6)
        return h.pieces.filter(p => p.id.startsWith('m')).map(p => [p.id, Boolean(p.held), Math.round(p.z)] as const)
      } finally { h.dispose() }
    }
    const low = run(0)
    expect(low.find(([id]) => id === 'm1')?.[1]).toBe(true)
    expect(low.find(([id]) => id === 'm2')?.[1]).toBe(false)
    // With the intake at the height of the upper pin, the tube is in the way: nothing is taken.
    const high = run(100)
    expect(high.every(([, held]) => !held)).toBe(true)
  })
})

describe('Loads when the robot arrives', () => {
  test('the tube opens while the robot is there; after it takes the load and leaves, the next one goes in', async () => {
    const plan: LoaderAction[] = [
      { time: 0, loader: 0, action: 'raise', on: 'arrive' },
      { time: 0, loader: 0, action: 'pin', pin: 'red' },
      { time: 0, loader: 1, action: 'pin', pin: 'red' },
      ...[0, 1].flatMap(loader => [1, 2, 3].map((): LoaderAction => ({ time: 0, loader, action: 'stack', pin: 'any', on: 'arrive' }))),
    ]
    const s = await Simulation.create(program, { layout: 'skills', mode: 'driver', start: { x: -900, y: -900, heading: 0 }, loads: plan })
    try {
      const loads = () => s.frame.pieces.filter(p => p.id.startsWith('m'))
      expect(loads()).toHaveLength(2)
      expect(s.waitingAt(0)).toBe(3)
      expect(s.opensOnArrival(0)).toBe(true)
      const robot = s.hardware.robot!
      const moveTo = (x: number, y: number) => { robot.setTranslation({ x: x / 1000, y: robot.translation().y, z: -y / 1000 }, true); s.step(4) }
      const take = (id: string) => { const p = s.hardware.pieces.find(p => p.id === id)!; p.held = true; (s.hardware as any).bodies.get(id).setEnabled(false) }
      s.step(20)
      // The robot comes: the tube opens.
      moveTo(-halfField + 300, -halfField + 300)
      s.step(Math.round(.5 / DT))
      expect(s.frame.loaders![0]).toBe(loaderSpec.travel)
      // It leaves without taking the pin: the tube closes, nothing more goes in.
      moveTo(-900, -900)
      s.step(Math.round(.5 / DT))
      expect(s.frame.loaders![0]).toBe(0)
      expect(loads()).toHaveLength(2)
      // Next visit it takes the pin and leaves: once the tube is down, a pin in a cup goes in (the last red/yellow pin).
      moveTo(-halfField + 300, -halfField + 300)
      take('m1')
      moveTo(-900, -900)
      s.step(Math.round(.6 / DT))
      expect(loads().filter(p => !p.held)).toHaveLength(3)
      const loaded = s.result().loaded!.filter(a => a.action !== 'raise' && a.action !== 'lower')
      expect(loaded.map(a => [a.loader, a.action, a.pin])).toEqual([[0, 'pin', 'red'], [1, 'pin', 'red'], [0, 'stack', 'red']])
      expect(loaded[2].time).toBeGreaterThan(0)
      expect(s.waitingAt(0)).toBe(2)
      expect(s.waitingAt(1)).toBe(3)
      expect(s.hardware.ruleNotes).toEqual([])
    } finally { s.dispose() }
  })
})
