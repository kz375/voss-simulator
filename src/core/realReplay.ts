import type { Collision } from './collision'
import { partialScore, startingPieces } from './field'
import { fieldToLocal, localToField, motors as defaultMotors, type MotorSpec, type Pose } from './model'
import { Hardware, preparePhysics, type SampleMotor } from './plant'
import type { Log, Task } from './runtime'
import { compareRuns, simAsReal, type RealRun, type RealStep, type StepPair } from './realrun'
import { DT, SIM_VERSION, v32PreloadAlliance, type Frame, type Options, type Replay } from './simulation'

/**
 * A real robot run (Auto Viewer telemetry) turned into a replay the studio can play like a simulated one.
 * What is measured: the program's own pose estimate (#O x, y, yaw), drive encoder turns and step records (#S).
 * What is estimated: the lift (moved to each LF target over that step), the intake (turned by each IN target over that step)
 * and, with field objects on, how the objects were pushed and picked up.
 */
export type RealInfo = {
  name: string
  steps: RealStep[]
  /** Field objects were simulated around the recorded path. */
  objects: boolean
  /** The simulated run it is compared with, if any. */
  sim?: { frames: Frame[]; program: string }
  pairs?: StepPair[]
  /** Real time → simulated time anchors: the ghost is shown aligned by step (see stepAlignment). */
  align?: [number, number][]
}
export type RealReplay = Replay & { real: RealInfo }
export const isRealReplay = (r: Replay | undefined): r is RealReplay => Boolean(r && (r as RealReplay).real)

const chassisTypes = new Set(['DR', 'TN', 'AR'])
const resultCode = (res = '') => res.startsWith('OK') ? 1 : Number(/-?\d+/.exec(res)?.[0] ?? 0) || -1

/** Linear interpolation of the recorded pose (local frame) at time t. */
export function samplePose(run: RealRun, t: number) {
  const o = run.odo
  if (!o.length) return { x: 0, y: 0, heading: 0, left: 0, right: 0 }
  if (t <= o[0].t) return { x: o[0].x, y: o[0].y, heading: o[0].yaw, left: o[0].left ?? 0, right: o[0].right ?? 0 }
  let lo = 0, hi = o.length - 1
  if (t >= o[hi].t) return { x: o[hi].x, y: o[hi].y, heading: o[hi].yaw, left: o[hi].left ?? 0, right: o[hi].right ?? 0 }
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (o[mid].t <= t) lo = mid; else hi = mid }
  const a = o[lo], b = o[hi], k = (t - a.t) / Math.max(1e-6, b.t - a.t)
  const mix = (u: number, v: number) => u + (v - u) * k
  return { x: mix(a.x, b.x), y: mix(a.y, b.y), heading: mix(a.yaw, b.yaw), left: mix(a.left ?? 0, b.left ?? 0), right: mix(a.right ?? 0, b.right ?? 0) }
}

/** Mechanism position from the step records: each step moves it from where it was to its target, evenly over the step. */
export function mechanismTrack(steps: RealStep[], type: 'LF' | 'IN', absolute: boolean) {
  const moves = steps.filter(s => s.type === type).sort((a, b) => a.start - b.start)
  return (t: number) => {
    let value = 0
    for (const s of moves) {
      if (t < s.start) break
      const goal = absolute ? s.target : value + s.target
      const k = s.end > s.start ? Math.min(1, (t - s.start) / (s.end - s.start)) : 1
      value = value + (goal - value) * k
    }
    return value
  }
}

/** The step to highlight at time t: the latest started step that is still running (chassis first), else the last finished. */
export function activeRealStep(steps: RealStep[], t: number): RealStep | undefined {
  const running = steps.filter(s => s.start <= t + 1e-9 && t < s.end && s.type !== 'AND')
  const pick = (list: RealStep[]) => list.sort((a, b) => b.start - a.start || b.n - a.n)[0]
  return pick(running.filter(s => chassisTypes.has(s.type))) ?? pick(running) ?? pick(steps.filter(s => s.end <= t && s.type !== 'AND'))
}

function motorSample(turns: number, rps: number): SampleMotor {
  return { turns, rpm: rps * 60, command: 0, mode: Math.abs(rps) > 1e-3 ? 'velocity' : 'stopped', temp: 22, load: 0, current: 0, watts: 0, done: true }
}

export type RealReplayInput = {
  real: RealRun; options: Options; program: { name: string; hash: string; motors?: MotorSpec[] }
  /** Simulate field objects around the recorded path (estimate). */
  objects: boolean
  /** Simulated run of the same program to show as a ghost and to compare step by step. */
  sim?: Replay
}

export async function buildRealReplay({ real, options, program, objects, sim }: RealReplayInput): Promise<RealReplay> {
  if (!real.odo.length) throw new Error('This run has no #O position samples, so it cannot be replayed. Step times can still be compared.')
  const start = options.start
  const withObjects = objects && options.layout !== 'relative'
  const replayOptions: Options = { ...options, mode: 'diagnostic', physics: withObjects ? 'physics' : 'kinematic', record: true, bench: undefined, limitS: undefined, source: 'source' }
  const end = Math.max(real.odo.at(-1)!.t, ...real.steps.map(s => s.end))
  const duration = Math.min(90, Math.ceil((end + 0.25) / 0.05) * 0.05)
  const lift = mechanismTrack(real.steps, 'LF', true)
  const intake = mechanismTrack(real.steps, 'IN', false)
  const liftTargetAt = (t: number) => [...real.steps].filter(s => s.type === 'LF' && s.start <= t).sort((a, b) => b.start - a.start)[0]?.target
  if (withObjects) await preparePhysics()
  const hardware = new Hardware(replayOptions.profile, start, replayOptions.physics, replayOptions.layout, program.motors ?? defaultMotors)
  const pose = (t: number) => { const p = samplePose(real, t); return { local: { x: p.x, y: p.y, heading: p.heading }, left: p.left, right: p.right } }
  try {
    // Let the objects settle, as a simulated run does before Autonomous starts.
    const first = pose(0)
    for (let i = 0; i < 400; i++) hardware.follow(localToField(first.local, start), 0, 0, first.left, first.right, DT, -1)
    const preload = v32PreloadAlliance(replayOptions, program.hash)
    if (preload) hardware.loadPreload(preload)
    hardware.groundDistanceMm = 0
    const frames: Frame[] = []
    const ghostAt = sim ? frameLookup(sim.frames) : undefined
    const pairs = sim ? compareRuns(real, simAsReal(sim)).pairs : undefined
    const align = pairs ? stepAlignment(pairs) : undefined
    let lastPose: Pose = hardware.pose
    const ticks = Math.round(duration / DT)
    for (let i = 0; i <= ticks; i++) {
      const t = i * DT
      if (i > 0) {
        const now = pose(t)
        hardware.follow(localToField(now.local, start), lift(t), intake(t), now.left, now.right, DT, t)
      }
      if (i % 10 !== 0) continue
      const recorded = pose(t)
      const step = activeRealStep(real.steps, t)
      const field = hardware.pose
      const speed = frames.length ? Math.hypot(field.x - lastPose.x, field.y - lastPose.y) / 0.05 : 0
      const headingRate = frames.length ? (field.heading - lastPose.heading) / 0.05 : 0
      lastPose = { ...field }
      const done = step && t >= step.end
      const ghost = ghostAt?.(alignedTime(align, t))
      frames.push({
        time: t, pose: { ...field }, local: fieldToLocal(field, start), odom: recorded.local, distance: hardware.groundDistanceMm, speed, headingRate,
        progress: 0, step: step?.n ?? 0, lift: hardware.lift, bumper: hardware.bumper, inertia: recorded.local.heading, mode: step?.type ?? '—',
        error: done ? step!.err : 0, headingError: 0, target: step?.target ?? 0, headingTarget: 0,
        left: 0, right: 0, proportional: null, derivative: null, trim: null, arcSegment: 0,
        motors: Object.fromEntries([...hardware.motors].map(([name, m]) => [name, motorSample(m.position, m.velocity)])),
        pieces: withObjects ? hardware.pieces.map(p => ({ ...p })) : startingPieces(replayOptions.layout),
        block: '', procedure: step ? step.type + ' ' + step.target : '', motorOwners: {},
        vars: { elevatorTarget: liftTargetAt(t) ?? 0 }, logCount: real.steps.filter(s => s.end <= t).length,
        gap: ghost ? Math.hypot(ghost.pose.x - field.x, ghost.pose.y - field.y) : undefined,
      })
    }
    const logs: Log[] = real.steps.filter(s => s.type !== 'AND').map(s => ({
      time: s.end, tag: s.type, target: s.target, error: s.err, duration: s.end - s.start, code: resultCode(s.res), blockId: '', taskId: 0, step: s.n,
    }))
    const tasks: Task[] = []
    const collisions: Collision[] = hardware.collisions
    const final = frames.at(-1)!
    const replay: RealReplay = {
      version: SIM_VERSION, hash: program.hash, program: 'Real · ' + real.name, options: replayOptions, duration, frames,
      steps: real.steps.map(s => ({ step: s.n, start: s.start, end: s.end })), completed: true, status: 'Real run',
      collisions, logs, tasks, score: partialScore(final.pieces, replayOptions.layout), reason: 'Recorded on the robot', wallS: 0, final,
      odomSource: 'program',
      real: {
        name: real.name, steps: real.steps, objects: withObjects,
        sim: sim ? { frames: sim.frames, program: sim.program } : undefined,
        pairs, align,
      },
    }
    return replay
  } finally { hardware.dispose() }
}

/**
 * Anchors that map real time to simulated time so that every paired step starts and ends together.
 * Compared at the same clock time, a simulated step that is 0.3 s quicker leaves the ghost ahead for the rest of the run,
 * which looks like a different path. Aligned by step, the ghost shows how each step moved; the step badges show the timing.
 * Chassis steps (DR, TN, AR) lead; other steps only add anchors where no chassis step is running.
 */
export function stepAlignment(pairs: StepPair[]): [number, number][] {
  const matched = pairs.filter(p => p.sim && p.real.type !== 'AND')
  const lead = matched.filter(p => chassisTypes.has(p.real.type))
  const inside = (t: number) => lead.some(p => t > p.real.start + 1e-6 && t < p.real.end - 1e-6)
  const raw: [number, number][] = []
  for (const p of matched) {
    const chassis = chassisTypes.has(p.real.type)
    for (const [r, s] of [[p.real.start, p.sim!.start], [p.real.end, p.sim!.end]] as [number, number][]) if (chassis || !inside(r)) raw.push([r, s])
  }
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const anchors: [number, number][] = [[0, 0]]
  for (const a of raw) { const last = anchors.at(-1)!; if (a[0] > last[0] + 1e-6 && a[1] > last[1] + 1e-6) anchors.push(a) }
  return anchors
}
/** Simulated time that corresponds to real time t (linear between anchors, constant offset after the last). */
export function alignedTime(anchors: [number, number][] | undefined, t: number) {
  if (!anchors?.length) return t
  let i = 0
  while (i + 1 < anchors.length && anchors[i + 1][0] <= t) i++
  const [r0, s0] = anchors[i], next = anchors[i + 1]
  if (!next || t < r0) return s0 + (t - r0)
  return s0 + (t - r0) * (next[1] - s0) / (next[0] - r0)
}

/** Frame at time t (the last frame at or before t). */
export function frameLookup(frames: Frame[]) {
  return (t: number): Frame | undefined => {
    if (!frames.length) return undefined
    let lo = 0, hi = frames.length - 1
    if (t >= frames[hi].time) return frames[hi]
    if (t <= frames[0].time) return frames[0]
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].time <= t) lo = mid; else hi = mid }
    return frames[lo]
  }
}

/** Frame at time t, with the robot's pose, lift and motor positions interpolated between recorded frames (smooth playback). */
export function frameAt(frames: Frame[], t: number): Frame | undefined {
  if (!frames.length) return undefined
  let lo = 0, hi = frames.length - 1
  if (t <= frames[0].time) return frames[0]
  if (t >= frames[hi].time) return frames[hi]
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].time <= t) lo = mid; else hi = mid }
  const a = frames[lo], b = frames[hi], k = (t - a.time) / Math.max(1e-9, b.time - a.time)
  const mix = (u: number, v: number) => u + (v - u) * k
  const pose = (p: Frame['pose'], q: Frame['pose']) => ({ x: mix(p.x, q.x), y: mix(p.y, q.y), heading: mix(p.heading, q.heading) })
  const motors = Object.fromEntries(Object.entries(a.motors).map(([name, m]) => [name, { ...m, turns: mix(m.turns, b.motors[name]?.turns ?? m.turns) }]))
  return { ...a, time: t, pose: pose(a.pose, b.pose), local: pose(a.local, b.local), lift: mix(a.lift, b.lift), motors }
}
