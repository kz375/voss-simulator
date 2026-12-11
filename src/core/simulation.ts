import { blocking, routeSteps, type Program, type Scalar } from './blocks'
import type { PreloadAlliance, RuleNote } from './collision'
import { partialScore, type Layout, type LoaderAction, type Piece } from './field'
import { actionNotes, concretePin, inLoadZone, outOfStock, startZoneNotes, stockNote } from './loading'
import { defaultProfile, fieldToLocal, isV32Source, midpoint, origin, v32, type Pose, type Profile } from './model'
import { Hardware, preparePhysics, type PhysicsMode, type SampleMotor } from './plant'
import { Runtime, type Log, type Task } from './runtime'
import {referenceProgram,type ReferenceCase} from './reference'
import { checkedRig, withResources, type Rig } from './rig'
import { benchProgram } from './testbench'

export const DT = 0.005 // 200 Hz, preserves the 15/25 ms controller cadence.
export const SIM_VERSION = '0.3.0'
export type RunMode = 'competition' | 'skills' | 'diagnostic' | 'driver'
/** Time limit for each run mode, seconds. */
export const modeLimitS: Record<RunMode, number> = { competition: 15, skills: 60, diagnostic: 90, driver: 90 }
export type Options = {
  mode: RunMode; physics: PhysicsMode; layout: Layout; profile: Profile; start: Pose;
  crazy: boolean; overrides: Record<string, number>; record: boolean; seed: number; source: 'source' | 'experiment' | 'reference'; referenceCase: ReferenceCase
  /** Optional override of the mode's time limit (test bench, calibration). */
  limitS?: number
  /** Test bench: run these bench tests (T1…T8) instead of the Autonomous route. */
  bench?: string[]
  /**
   * Loader plan: Match Loads dropped in and tubes raised or lowered, at match times in seconds (0 or less: before
   * the start, so they have settled when the run begins). Field layouts with physics only.
   */
  loads?: LoaderAction[]
  /**
   * The robot's wiring (see rig.ts). Left out, or not matching the program, it is worked out from the program's
   * devices. The run stores the rig it used, so a replay shows the same robot.
   */
  rig?: Rig
}
export const defaults: Options = {
  mode: 'competition', physics: 'physics', layout: 'relative', profile: defaultProfile, start: origin,
  crazy: false, overrides: {}, record: true, seed: 32, source: 'source', referenceCase:'full',
}
export function v32PreloadAlliance(options: Options, hash: string | undefined): PreloadAlliance | undefined {
  if(!isV32Source(hash)||options.mode==='driver'||options.physics!=='physics'||options.layout==='relative'||
    (options.source==='reference'&&options.referenceCase!=='full'))return undefined
  return options.layout==='match'&&options.start.x>0?'blue':'red'
}
export type Frame = {
  time: number; pose: Pose; local: Pose; odom: Pose; distance: number; speed: number; headingRate: number; progress: number;
  step: number; lift: number; bumper: boolean; inertia: number; mode: string; error: number;
  headingError: number; target: number; headingTarget: number; left: number; right: number;
  proportional: number | null; derivative: number | null; trim: number | null; arcSegment: number;
  motors: Record<string, SampleMotor>; pieces: Piece[]; block: string; procedure: string;
  motorOwners: Record<string, number>; vars: Record<string, Scalar>; logCount: number;
  /** Real-run replays: distance from the simulated robot at the same time, mm. */
  gap?: number;
  /** What the sensors read at this moment (field layouts only; undefined = nothing in range). */
  sensors?: SensorReadings;
  /** How far each loader's tube is raised, mm (field layouts with physics). */
  loaders?: number[];
  /** Pneumatic outputs (Digital Out) that the program has set: true = high. */
  pistons?: Record<string, boolean>;
}
export type SensorReadings = {
  front?: number; side?: number
  optical: { found: boolean; hue: number; brightness: number }
  gps: { x: number; y: number; heading: number; quality: number }
}
export type Replay = {
  version: string; hash: string; program: string; options: Options; duration: number; frames: Frame[];
  steps: { step: number; start: number; end?: number; cancelled?: boolean }[]; completed: boolean; status: string;
  collisions: Hardware['collisions']; logs: Log[]; tasks: Task[]; score: ReturnType<typeof partialScore>;
  reason: string; wallS: number; final: Frame;
  /** 'program' when the odometry trace is the program's own poseX/poseY. */
  odomSource?: 'program' | 'sim';
  /** Program console output (v5_console_print), used for the Auto Viewer export. */
  console?: { time: number; text: string }[];
  /** Loader and Load Zone rule checks. */
  rules?: RuleNote[];
  /** The loads and loader moves that happened, at the times they happened (arrival loads included). */
  loaded?: LoaderAction[];
}

export class Simulation {
  options: Options
  hardware: Hardware
  runtime: Runtime
  tick = 0
  phaseTick = 0
  frames: Frame[] = []
  finished = false
  status = 'Ready'
  odomSource: 'program' | 'sim' = 'sim'
  reason = ''
  odom: Pose = { x: 0, y: 0, heading: 0 }
  private left0 = 0
  private right0 = 0
  private yaw0 = 0
  private lastDistance = 0
  private collisionFrames = 0
  private speed = 0
  private current?: Frame
  private wallStart = performance.now()
  /** Loader actions not carried out yet, in time order, and those done (for the stock). */
  private pendingLoads: LoaderAction[] = []
  private doneLoads: LoaderAction[] = []
  /** Per loader: loads waiting for the robot to come into its Load Zone, and whether it is in the zone now. */
  private arrivalQueues: LoaderAction[][] = [[], [], [], []]
  private loaded: LoaderAction[] = []
  /** How many arrival loads are still waiting for the robot at loader i. */
  waitingAt(i: number) { return this.arrivalQueues[i]?.length ?? 0 }
  /** Whether loader i opens when the robot arrives. */
  opensOnArrival(i: number) { return this.autoOpen[i] ?? false }
  /** The loads done so far in this run. */
  get loadedSoFar(): readonly LoaderAction[] { return this.loaded }
  private inZone = [false, false, false, false]
  /** Loaders that open (raise) while the robot is in their Load Zone, and those with a load due once the tube is down. */
  private autoOpen = [false, false, false, false]
  private refillWaiting = [false, false, false, false]
  private get loading() { return this.options.physics === 'physics' && this.options.layout !== 'relative' }
  /** Carry out one loader action now, after the rule and stock checks. */
  private applyLoad(a: LoaderAction) {
    const h = this.hardware, o = this.options
    if (!this.loading) return false
    const item = a.action !== 'raise' && a.action !== 'lower'
    a = concretePin(o.layout, this.doneLoads, a)
    if (item && outOfStock(o.layout, this.doneLoads, a)) { h.ruleNotes.push(stockNote(a)); return false }
    h.ruleNotes.push(...actionNotes(o.mode, o.layout, o.start.x, a))
    h.loaderAction(a)
    this.doneLoads.push(a)
    this.loaded.push({ ...a, time: Math.max(0, a.time) })
    return true
  }
  private applyLoadsUpTo(time: number) {
    while (this.pendingLoads.length && this.pendingLoads[0].time <= time + 1e-9) this.applyLoad(this.pendingLoads.shift()!)
  }
  /**
   * What a drive team member does when the robot visits a loader. With "open on arrival" (a planned 'raise' that waits
   * for the robot), the tube goes up as the robot comes into the Load Zone and down as it leaves. When the robot
   * leaves and the loader is empty (it took what was there), the next arrival load goes in once the tube is down.
   */
  private checkArrivals() {
    if (!this.loading) return
    const p = this.options.profile, pose = this.hardware.pose, now = Math.round(this.time * 1000) / 1000
    for (let i = 0; i < this.inZone.length; i++) {
      const inside = inLoadZone(p, pose, i)
      if (inside && !this.inZone[i] && this.autoOpen[i]) this.applyLoad({ time: now, loader: i, action: 'raise' })
      if (!inside && this.inZone[i]) {
        if (this.autoOpen[i]) this.applyLoad({ time: now, loader: i, action: 'lower' })
        if (this.arrivalQueues[i].length && this.loaderEmpty(i)) this.refillWaiting[i] = true
      }
      this.inZone[i] = inside
      if (this.refillWaiting[i] && !inside && this.hardware.loaderRaise[i] === 0) {
        this.refillWaiting[i] = false
        const { on: _on, ...next } = this.arrivalQueues[i].shift()!
        this.applyLoad({ ...next, time: now })
      }
    }
  }
  /** Nothing left standing in loader i (a piece the robot holds does not count). */
  private loaderEmpty(i: number) {
    return !this.hardware.pieces.some(piece => !piece.held && this.hardware.loaderAt(piece.x, piece.y) === i)
  }
  /**
   * A loader action from the interface during the run: done at the current time and added to this run's plan
   * (options.loads), so the replay and a re-run hold it. Returns false when the station has none left.
   */
  load(action: Omit<LoaderAction, 'time'>) {
    if (this.finished || !this.loading) return false
    const a: LoaderAction = { ...action, time: Math.round(this.time * 1000) / 1000 }
    const done = this.applyLoad(a)
    if (done) this.options.loads = [...(this.options.loads ?? []), a]
    this.capture()
    return done
  }
  /** Add an arrival load from the interface during the run (also to this run's plan). */
  queueOnArrival(action: Omit<LoaderAction, 'time' | 'on'>) {
    if (this.finished || !this.loading || action.action === 'lower') return
    const a: LoaderAction = { ...action, time: 0, on: 'arrive' }
    if (a.action === 'raise') this.autoOpen[a.loader] = true
    else this.arrivalQueues[a.loader]?.push(a)
    this.options.loads = [...(this.options.loads ?? []), a]
  }
  private initialize() {
    this.hardware.ruleNotes.push(...startZoneNotes(this.options.layout, this.options.profile, this.options.start))
    const plan = this.options.loads ?? []
    this.pendingLoads = plan.filter(a => a.on !== 'arrive').sort((a, b) => a.time - b.time)
    for (const a of plan) if (a.on === 'arrive' && a.loader >= 0 && a.loader < 4) {
      if (a.action === 'raise') this.autoOpen[a.loader] = true
      else if (a.action !== 'lower') this.arrivalQueues[a.loader].push(a)
    }
    // A robot that starts in a Load Zone has to leave it and come back before a load goes in.
    this.inZone = this.inZone.map((_, i) => inLoadZone(this.options.profile, this.options.start, i))
    // Loads planned for the start go in before the boot second, so they have settled by the time the run starts.
    this.applyLoadsUpTo(0)
    this.runtime.boot()
    for (let i = 0; i < 400; i++) {
      this.runtime.tick(i * DT, -1)
      if (this.runtime.errored) throw new Error(this.runtime.fatal)
      this.hardware.update(DT, (i + 1) * DT, -1)
    }
    this.tick = 400
    const preload=v32PreloadAlliance(this.options,this.program.hash)
    if(preload)this.hardware.loadPreload(preload)
    this.runtime.startStage(this.options.mode === 'driver' ? 'driver' : 'auto', this.tick * DT)
    if (this.options.mode === 'driver') this.status = 'Driver'
    else this.status = 'Running'
    const sides = this.hardware.encoderSides()
    this.left0 = sides.left; this.right0 = sides.right
    this.yaw0 = this.hardware.rotation(this.tick * DT)
    this.hardware.groundDistanceMm = 0
    this.capture()
  }
  static async create(program: Program, options: Partial<Options> = {}) {
    const configuration = { ...defaults, ...options }
    if (configuration.physics === 'physics') await preparePhysics()
    if (configuration.source === 'reference' && configuration.mode === 'driver') throw new Error('Driver mode needs the imported program, not the reference controller')
    const chosen = configuration.bench?.length ? benchProgram(program, configuration.bench)
      : configuration.source==='reference' ? referenceProgram(program,configuration.referenceCase) : program
    return new Simulation(chosen, configuration)
  }
  readonly rig: Rig
  constructor(readonly program: Program, options: Options) {
    const errors = blocking(program.issues)
    if (errors.length) throw new Error('The program uses unsupported features · ' + errors[0].reason)
    this.options = structuredClone(options)
    this.rig = this.options.rig = checkedRig(program, this.options.rig)
    this.hardware = new Hardware(this.options.profile, this.options.start, this.options.physics, this.options.layout, withResources(program.motors, this.rig), this.rig)
    const gps = program.devices.find(d => d.type === 'GPS')?.settings
    if (gps) this.hardware.gpsConfig = {
      x: Number(gps.xOffset) * (gps.xOffsetUnit === 'in' ? 25.4 : 1) || 0,
      y: Number(gps.yOffset) * (gps.yOffsetUnit === 'in' ? 25.4 : 1) || 0,
      theta: Number(gps.thetaOffset) || 0,
    }
    this.runtime = new Runtime(program, this.hardware, routeSteps(program), { crazy: options.crazy, overrides: options.overrides, seed: options.seed })
    this.odomSource = this.runtime.names.has('poseX') && this.runtime.names.has('poseY') ? 'program' : 'sim'
    try { this.initialize() } catch (error) { this.dispose(); throw error }
  }
  get time() { return this.phaseTick * DT }
  get frame(): Frame { return this.snapshot() }
  step(count = 1) {
    for (let i = 0; !this.finished && i < count; i++) {
      this.runtime.tick(this.tick * DT, this.time)
      if (this.runtime.errored) { this.stop('Execution error', this.runtime.fatal); break }
      if (this.runtime.pauseRequested) { this.capture(); break }
      if (this.options.mode === 'diagnostic' && this.runtime.completed) { this.stop('Route finished', 'Autonomous returned'); break }
      const previousCollisions = this.hardware.collisions.length
      this.applyLoadsUpTo(this.time + DT)
      this.hardware.update(DT, (this.tick + 1) * DT, this.time + DT)
      this.checkArrivals()
      const collisionFrame = previousCollisions !== this.hardware.collisions.length && this.collisionFrames < 128
      if (collisionFrame) this.collisionFrames++
      this.tick++; this.phaseTick++
      if (this.phaseTick % 5 === 0) this.updateOdometry()
      this.speed = (this.hardware.groundDistanceMm - this.lastDistance) / DT
      this.lastDistance = this.hardware.groundDistanceMm
      if (this.options.record && (this.phaseTick % 10 === 0 || collisionFrame)) this.capture()
      const cap = this.options.limitS ?? modeLimitS[this.options.mode]
      if (this.phaseTick >= Math.round(cap / DT)) {
        const timed = this.options.limitS === undefined && (this.options.mode === 'competition' || this.options.mode === 'skills')
        this.stop(timed ? cap + ' s limit' : 'Run budget reached', 'Time limit')
      }
    }
  }
  /**
   * Odometry trace. Prefer the program's own estimate (poseX/poseY, robot frame like the simulator: X right, Y forward),
   * so the trace shows what the robot believes. Otherwise integrate the encoders with the program's pidMmPerTurn and imuScale.
   */
  private updateOdometry() {
    const r = this.runtime, num = (name: string, fallback: number) => {
      const v = Number(r.get(name)); return r.names.has(name) && Number.isFinite(v) && v !== 0 ? v : fallback
    }
    const yaw = (this.hardware.rotation(this.tick * DT) - this.yaw0) * num('imuScale', 1)
    if (this.odomSource === 'program') {
      this.odom = { x: Number(r.get('poseX')) || 0, y: Number(r.get('poseY')) || 0, heading: yaw }
      return
    }
    const s = this.hardware.encoderSides()
    const scale = num('pidMmPerTurn', this.rig.kind === 'override' ? v32.hardware.controllerMmPerTurn.value : this.options.profile.physicalMmPerTurn)
    const travel = (s.left - this.left0 + s.right - this.right0) * scale / 2
    this.odom = midpoint(this.odom, travel, yaw)
    this.left0 = s.left; this.right0 = s.right
  }
  stop(status = 'Stopped', reason = 'Stopped by user') {
    if (this.finished) return
    this.finished = true
    this.status = status
    this.reason = reason
    this.runtime.autoTime = this.time
    this.runtime.cancel(reason)
    this.capture()
  }
  private capture() {
    this.current = this.snapshot()
    if (this.options.record) {
      if (this.frames.at(-1)?.time === this.time) this.frames[this.frames.length - 1] = this.current
      else this.frames.push(this.current)
    }
  }
  private snapshot(): Frame {
    const h = this.hardware, r = this.runtime
    const g = (name: string) => Number(r.get(name)) || 0
    const isArc = Boolean(g('arcBusy') || (r.currentProcedure.startsWith('ArcPathRun') && g('arcResult') === 0 && g('arcTotal')))
    const isTurn = !isArc && (r.currentProcedure.includes('Turn') || g('pidBusy') && g('pidMode') === 0)
    const drive = isArc ? 'AR' : isTurn ? 'TN' : 'DR'
    const command = (d?: { name: string; dir: number }) => d ? d.dir * h.motor(d.name).command : 0
    const devices = this.program.devices, named = (type: string, i = 0) => devices.filter(d => d.type === type)[i]?.name
    const generic = this.rig.kind !== 'override'
    const front = generic ? named('Distance') : 'Distance12', side = generic ? undefined : 'Distance16', optical = generic ? named('Optical') : 'Optical6'
    const source = Object.fromEntries(['pidTravel','pidErr','pidYawNow','pidTarget','routeTarget','arcS','arcSeg','arcTotal','arcResult','pidResult','elevatorTarget','elevatorState','intakeRequest','andFailed','andConflict','crazyStamp','stageStart','pidArmed','poseX','poseY'].map(name => [name, r.get(name)]))
    const progress = isArc ? g('arcS') : g('pidTravel')
    const headingTarget = isArc ? g('arcHd') : g('routeTarget')
    const target = isArc ? g('arcTotal') : r.logs.at(-1)?.tag === 'DR' && !g('pidBusy') ? Number(r.logs.at(-1)?.target) : g('pidTravel') + g('error')
    const error = isArc ? target - progress : g('error')
    const p = { ...h.pose }
    return {
      time: this.time, pose: p, local: fieldToLocal(p, this.options.start), odom: { ...this.odom },
      distance: h.groundDistanceMm, speed: this.speed, headingRate: h.angularDegS, progress,
      step: r.currentStep, lift: h.lift, bumper: h.bumper, inertia: h.rotation(this.tick * DT), mode: drive,
      error, headingError: headingTarget - h.rotation(this.tick * DT), target, headingTarget,
      left: command(this.rig.left[0]), right: command(this.rig.right[0]), proportional: !isArc && g('pidBusy') ? g('pidKp') * g('error') : null, derivative: !isArc && g('pidBusy') ? g('pidKd') * g('derivative') : null,
      trim: r.names.has('pidTrim') ? g('pidTrim') : null, arcSegment: g('arcSeg'),
      motors: Object.fromEntries([...h.motors].map(([key, m]) => [key, m.sample()])),
      pieces: h.pieces.map(piece => ({ ...piece })), block: r.currentBlock, procedure: r.currentProcedure,
      motorOwners: Object.fromEntries(r.resources), vars: source, logCount: r.logs.length,
      sensors: { front: front ? h.distanceMm(front) : undefined, side: side ? h.distanceMm(side) : undefined,
        optical: optical ? h.optical(optical) : { found: false, hue: 0, brightness: 0 }, gps: h.gps() },
      ...(h.digitalOut.size ? { pistons: Object.fromEntries(h.digitalOut) } : {}),
      ...(this.loading ? { loaders: [...h.loaderRaise] } : {}),
    }
  }
  result(): Replay {
    const final = this.current ?? this.snapshot()
    return {
      version: SIM_VERSION, hash: this.program.hash, program: this.program.name, options: this.options,
      duration: this.time, frames: this.frames, steps: [...this.runtime.steps.entries()].map(([step, value]) => ({ step, ...value })),
      completed: this.runtime.completed, status: this.status, collisions: this.hardware.collisions,
      logs: this.runtime.logs, tasks: this.runtime.tasks, score: partialScore(this.hardware.pieces, this.options.layout),
      reason: this.reason, wallS: (performance.now() - this.wallStart) / 1000, final,
      console: this.runtime.console, odomSource: this.odomSource, rules: [...this.hardware.ruleNotes], loaded: [...this.loaded],
    }
  }
  dispose() { this.hardware.dispose() }
}

export async function headless(program: Program, options: Partial<Options> = {}): Promise<Replay> {
  const s = await Simulation.create(program, options)
  try {
    while (!s.finished) s.step(200)
    return s.result()
  } finally { s.dispose() }
}

export function rangeFor(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
export const variability = {
  startMm: 45, headingDeg: 3, batteryVolts: 0.45, efficiency: 0.035, traction: 0.035,
  driftDegS: 0.15, liftRps: 0.09, intakeRps: 0.12, ratchetTurns: 0.025,
}
export function perturb(options: Options, seed: number): Options {
  const rand = rangeFor(seed)
  const delta = (n: number) => (rand() * 2 - 1) * n
  const p = options.profile, start = options.start
  return {
    ...options, seed, record: false,
    start: { x: start.x + delta(variability.startMm), y: start.y + delta(variability.startMm), heading: start.heading + delta(variability.headingDeg) },
    profile: {
      ...p, batteryVolts: p.batteryVolts + delta(variability.batteryVolts),
      leftEfficiency: p.leftEfficiency + delta(variability.efficiency), rightEfficiency: p.rightEfficiency + delta(variability.efficiency),
      traction: Math.max(0.01, Math.min(1, p.traction + delta(variability.traction))), inertialDriftDegS: p.inertialDriftDegS + delta(variability.driftDegS),
      liftRps: Math.max(0.01, p.liftRps + delta(variability.liftRps)), intakeRps: Math.max(0.01, p.intakeRps + delta(variability.intakeRps)), liftDownRps: Math.max(0.01, p.liftDownRps + delta(variability.liftRps)), intakeOutRps: Math.max(0.01, p.intakeOutRps + delta(variability.intakeRps)),
      ratchetTurns: Math.max(0, p.ratchetTurns + delta(variability.ratchetTurns)),
    },
  }
}
export type BatchRow = { seed: number; duration: number; failures: number; completed: boolean; collisions: number; endError: number; score: Replay['score']; status: string; reasons: string[] }
export async function batch(program: Program, options: Options, count: number, notify?: (row: BatchRow) => void) {
  const rows: BatchRow[] = []
  for (let i = 0; i < Math.min(500, Math.max(1, Math.trunc(count))); i++) {
    const seed = (options.seed + i) >>> 0
    const r = await headless(program, perturb(options, seed))
    const row = { seed, duration: r.duration, failures: r.logs.filter(l => l.code < 0).length, collisions: r.collisions.length,
      completed: r.completed, endError: Math.hypot(r.final.local.x - r.final.odom.x, r.final.local.y - r.final.odom.y),
      score: r.score, status: r.status, reasons: r.logs.filter(l => l.code < 0).map(l => l.tag + ' ' + l.code) }
    rows.push(row)
    notify?.(row)
  }
  return rows
}
export function batchStats(rows: BatchRow[]) {
  const sorted = rows.map(r => r.duration).sort((a,b) => a-b)
  if (!rows.length) return undefined
  const n = rows.length
  const failureReasons: Record<string, number> = {}
  for (const row of rows) for (const reason of row.reasons) failureReasons[reason] = (failureReasons[reason] ?? 0) + 1
  return {
    mean: sorted.reduce((a,b) => a+b, 0) / n, median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.ceil((n - 1) / 2)]) / 2,
    p95: sorted[Math.ceil(n * .95) - 1], max: sorted.at(-1)!, completed: rows.filter(r => r.completed && r.duration <= 15).length / n,
    collisionRate: rows.filter(r => r.collisions > 0).length / n, success: rows.filter(r => r.completed && !r.failures).length / n,
    worst: [...rows].sort((a,b) => Number(a.completed) - Number(b.completed) || b.failures - a.failures || b.collisions - a.collisions || b.duration - a.duration || b.endError - a.endError)[0],
    failureReasons,
  }
}
