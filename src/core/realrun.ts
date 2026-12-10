import type { Pose, Profile } from './model'
import type { Replay } from './simulation'

/**
 * Robot telemetry as the Auto Viewer reads it: #R run info, #S step records, #O odometry samples.
 * Accepts the Auto Viewer JSON export ({format:'override-auto-viewer', runs:[{lines:[{t,s}]}]}), a VOSS replay's
 * console, or plain text copied from the VEXcode console.
 */
export type RealStep = { n: number; line: number; type: string; start: number; end: number; target: number; err: number; ok: boolean; res?: string }
/** One #O sample: time (s), the program's own pose estimate (mm, robot start frame), drive encoder turns (forward positive). */
export type RealOdo = { t: number; x: number; y: number; yaw: number; left?: number; right?: number }
export type RealRun = {
  name: string; steps: RealStep[]; odo: RealOdo[]
  /** Auto Viewer run id, when the run came straight from the Auto Viewer's storage. */
  viewerId?: string
  /** A simulated run (VOSS telemetry sent to the Auto Viewer and back): not kept with the real runs, not used to calibrate. */
  simulated?: boolean
  info?: { battery: number; imuScale: number; mmPerTurn: number; switches: string }
}

const RX = {
  runInfo: /^#R,(\d+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(\S*)/,
  sx: /^#S,(\d+),(-?\d+),(\w+|\?),(-?\d+),(-?\d+),(-?[\d.]+),(-?[\d.]+),([^,]*)/,
  odo: /^#O,(-?\d+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)/,
  stamp: /^\[(\d+(?:\.\d+)?)\]\s?(.*)$/,
}

export function parseRealLines(lines: string[], name: string): RealRun {
  const run: RealRun = { name, steps: [], odo: [] }
  for (const raw of lines) {
    const s = (RX.stamp.exec(raw)?.[2] ?? raw).trim()
    let m: RegExpExecArray | null
    if ((m = RX.runInfo.exec(s))) {
      if (run.steps.length || run.odo.length) break // a second run starts; keep the first
      run.info = { battery: +m[2], imuScale: +m[3], mmPerTurn: +m[4], switches: m[5] }
    } else if ((m = RX.sx.exec(s))) {
      run.steps.push({ n: +m[1], line: +m[2], type: m[3], start: +m[4] / 1000, end: +m[5] / 1000, target: +m[6], err: +m[7], ok: m[8].startsWith('OK'), res: m[8].trim() })
    } else if ((m = RX.odo.exec(s))) {
      run.odo.push({ t: +m[1] / 1000, left: +m[2], right: +m[3], yaw: +m[4], x: +m[5], y: +m[6] })
    }
  }
  return run
}

/** Every run found in a file: Auto Viewer JSON (one entry per run) or plain text (split at #R lines). */
export function parseRealFile(text: string, fileName: string): RealRun[] {
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    const j = JSON.parse(trimmed) as { format?: string; runs?: { name?: string; lines?: { s?: string }[] }[] }
    if (j.format !== 'override-auto-viewer' || !Array.isArray(j.runs)) throw new Error('Not an Auto Viewer export')
    return j.runs.map((r, i) => parseRealLines((r.lines ?? []).map(l => String(l.s ?? '')), r.name || fileName + ' #' + (i + 1)))
      .filter(r => r.steps.length)
  }
  const groups: string[][] = [[]]
  for (const line of text.split(/\r?\n/)) {
    const s = RX.stamp.exec(line)?.[2] ?? line
    if (/^#R\b/.test(s.trim()) && groups.at(-1)!.length) groups.push([])
    groups.at(-1)!.push(line)
  }
  return groups.map((g, i) => parseRealLines(g, fileName + (groups.length > 1 ? ' #' + (i + 1) : ''))).filter(r => r.steps.length)
}

export const simAsReal = (run: Replay) => parseRealLines((run.console ?? []).map(c => c.text), 'Simulation')

/** The robot profile with the battery charge the real run started with (its #R record), for simulating that run. */
export function profileForReal<P extends Pick<Profile, 'batteryPct'>>(profile: P, real: RealRun): P {
  const b = real.info?.battery
  return typeof b === 'number' && Number.isFinite(b) && b > 0 && b <= 100 ? { ...profile, batteryPct: b } : profile
}

export type StepPair = { real: RealStep; sim?: RealStep }
/**
 * Pair real and simulated steps by type and target, in order. A step that only one side has
 * (a retry, an extra correction turn) is skipped on that side instead of shifting every later pair.
 */
export function pairSteps(real: RealStep[], sim: RealStep[]): StepPair[] {
  const same = (a: RealStep, b: RealStep) => a.type === b.type && Math.abs(a.target - b.target) <= Math.max(0.01, Math.abs(a.target) * 0.02)
  const pairs: StepPair[] = []
  let j = 0
  for (const r of real) {
    let k = j
    while (k < sim.length && k < j + 4 && !same(r, sim[k])) k++
    if (k < sim.length && same(r, sim[k])) { pairs.push({ real: r, sim: sim[k] }); j = k + 1 }
    else pairs.push({ real: r })
  }
  return pairs
}

/**
 * How far a simulated step is from the real one. Time: more than 15% and more than 0.1 s apart. Result: one side
 * finished (OK) and the other did not (stalled, timed out, failed). Error: turns more than 3 degrees apart, drives
 * more than 15 mm, lift and intake more than 0.15 turn.
 */
export function stepGaps(p: StepPair) {
  if (!p.sim) return { time: false, result: false, error: false, any: false }
  const rd = p.real.end - p.real.start, sd = p.sim.end - p.sim.start
  const time = Math.abs(sd - rd) > Math.max(0.1, 0.15 * rd)
  const result = p.real.ok !== p.sim.ok
  const limit = p.real.type === 'TN' ? 3 : p.real.type === 'LF' || p.real.type === 'IN' ? 0.15 : p.real.type === 'AND' ? Infinity : 15
  const error = Math.abs(p.sim.err - p.real.err) > limit
  return { time, result, error, any: time || result || error }
}

export type Comparison = {
  pairs: StepPair[]; matched: number
  /** Matched steps whose time, result or error is far from the real one (stepGaps). */
  far: number
  realEnd: number; simEnd: number
  /** Mean |sim − real| step duration, seconds, over matched chassis steps. */
  meanDurationGap: number
  cost: number
}
const chassis = new Set(['DR', 'TN', 'AR'])
export function compareRuns(real: RealRun, sim: RealRun): Comparison {
  const pairs = pairSteps(real.steps, sim.steps)
  const matched = pairs.filter(p => p.sim)
  const moves = matched.filter(p => chassis.has(p.real.type))
  const gap = (p: StepPair) => (p.sim!.end - p.sim!.start) - (p.real.end - p.real.start)
  const meanDurationGap = moves.length ? moves.reduce((a, p) => a + Math.abs(gap(p)), 0) / moves.length : 0
  // Cost for calibration: squared duration gaps of every matched step, error gaps weighted lightly,
  // plus a penalty for every real step the simulation never reached.
  let cost = 0
  for (const p of pairs) {
    if (!p.sim) { cost += 1; continue }
    cost += gap(p) ** 2 * (chassis.has(p.real.type) ? 1 : 0.5)
    const scale = p.real.type === 'TN' ? 2 : p.real.type === 'LF' || p.real.type === 'IN' ? 0.2 : 10
    cost += 0.02 * ((p.sim.err - p.real.err) / scale) ** 2
  }
  // A turn that stalls on one side and finishes on the other is the gap that matters most.
  for (const p of matched) if (p.real.type === 'TN' && p.real.ok !== p.sim!.ok) cost += 0.5
  return {
    pairs, matched: matched.length, far: matched.filter(p => stepGaps(p).any).length, meanDurationGap, cost,
    realEnd: Math.max(0, ...real.steps.map(s => s.end)), simEnd: Math.max(0, ...sim.steps.map(s => s.end)),
  }
}

/** Real odometry samples placed on the field from the simulated start pose (same robot frame as the simulator). */
export function realPath(real: RealRun, start: Pose, toField: (p: Pose, s: Pose) => Pose): Pose[] {
  return real.odo.map(o => toField({ x: o.x, y: o.y, heading: o.yaw }, start))
}

/** Profile parameters the calibration may adjust, with the multipliers it tries. */
export const calibrationKeys = ['driveTauS', 'traction', 'scrubRatio', 'leftEfficiency', 'rightEfficiency', 'liftRps', 'liftDownRps', 'intakeRps', 'intakeOutRps', 'turnKeepCwPct', 'turnKeepCcwPct'] as const
export type CalibrationKey = typeof calibrationKeys[number]
export const calibrationLimits: Record<CalibrationKey, [number, number]> = {
  driveTauS: [0.02, 0.4], traction: [0.4, 1], scrubRatio: [0.3, 1], leftEfficiency: [0.6, 1.2], rightEfficiency: [0.6, 1.2],
  liftRps: [0.3, 4], liftDownRps: [0.3, 4], intakeRps: [0.5, 6], intakeOutRps: [0.5, 6], turnKeepCwPct: [0, 30], turnKeepCcwPct: [0, 30],
}

/* ---------- Runs saved by the Auto Viewer ---------- */
/** The Auto Viewer keeps its runs in this localStorage key; both sites are on kz375.github.io, so the simulator can read it. */
export const viewerRunsKey = 'vav.runs'
type ViewerRun = { id?: string; name?: string; note?: string; created?: string; source?: string; lines?: { t?: number; s?: string }[] }
export type ViewerEntry = { id: string; name: string; note: string; created: string; steps: number; samples: number; run: RealRun }
/** Parse the Auto Viewer's stored runs (newest first). Runs without #S step records are left out. */
export function parseViewerRuns(raw: string | null): ViewerEntry[] {
  if (!raw) return []
  let list: ViewerRun[]
  try { list = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(list)) return []
  return list.flatMap(r => {
    if (!r || !Array.isArray(r.lines)) return []
    const name = String(r.name ?? 'Auto Viewer run') + (r.note ? ' – ' + r.note : '')
    const run = parseRealLines(r.lines.map(l => String(l?.s ?? '')), name)
    if (!run.steps.length) return []
    run.viewerId = String(r.id ?? '')
    if (r.source === 'voss') run.simulated = true
    return [{ id: run.viewerId, name: String(r.name ?? ''), note: String(r.note ?? ''), created: String(r.created ?? ''), steps: run.steps.length, samples: run.odo.length, run }]
  }).reverse()
}
export function viewerRuns(): ViewerEntry[] {
  try { return parseViewerRuns(localStorage.getItem(viewerRunsKey)) } catch { return [] }
}

/* ---------- Real runs kept in VOSS (to watch again without the Auto Viewer) ---------- */
export type SavedReal = { key: string; name: string; saved: string; run: RealRun }
export const savedRealLimit = 30
/** Same run, same key: the Auto Viewer id when there is one, else a fingerprint of its records. */
export function realKey(run: RealRun) {
  if (run.viewerId) return 'vav:' + run.viewerId
  const o = run.odo, s = run.steps
  return ['run', s.length, o.length, s[0]?.end, s.at(-1)?.end, o.at(-1)?.t, o.at(-1)?.x, o.at(-1)?.y].join(':')
}
/** Add a run to the saved list (newest first). Simulated runs are not kept. Opening the same run again moves it to the top instead of adding a copy. */
export function rememberRun(list: SavedReal[], run: RealRun, now = new Date()): SavedReal[] {
  const key = realKey(run)
  return [{ key, name: run.name, saved: now.toISOString(), run }, ...list.filter(x => x.key !== key)].slice(0, savedRealLimit)
}
/** Saved runs read back from storage; anything damaged is left out. */
export function readSavedReal(value: unknown): SavedReal[] {
  if (!Array.isArray(value)) return []
  const finite = (...n: unknown[]) => n.every(x => typeof x === 'number' && Number.isFinite(x))
  return value.filter((x): x is SavedReal => Boolean(x && typeof x.key === 'string' && typeof x.name === 'string' && x.run &&
    Array.isArray(x.run.steps) && Array.isArray(x.run.odo) && x.run.steps.length <= 2000 && x.run.odo.length <= 20000 &&
    x.run.steps.every((s: RealStep) => s && typeof s.type === 'string' && finite(s.n, s.start, s.end, s.target, s.err)) &&
    x.run.odo.every((o: RealOdo) => o && finite(o.t, o.x, o.y, o.yaw)))).slice(0, savedRealLimit)
}
