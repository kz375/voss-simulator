import type { Program } from './blocks'
import { collisionSeverity } from './collision'
import { validateProfile, type Profile } from './model'
import { calibrationLimits, compareRuns, profileForReal, simAsReal, type CalibrationKey, type RealRun } from './realrun'
import { headless, perturb, type Options, type Replay } from './simulation'

/* ---------------- PID sweep ---------------- */

export type SweepVar = { name: string; values: number[] }
export type Combo = Record<string, number>
export type SweepRow = {
  values: Combo; runs: number; meanS: number; worstS: number; finishRate: number
  failsPerRun: number; hitsPerRun: number; score: number
}

export function combos(vars: SweepVar[]): Combo[] {
  return vars.reduce<Combo[]>((all, v) => all.flatMap(c => v.values.map(x => ({ ...c, [v.name]: x }))), [{}])
}
/** Even steps from min to max, inclusive. */
export const steps = (min: number, max: number, count: number) =>
  count <= 1 ? [min] : Array.from({ length: count }, (_, i) => Math.round((min + (max - min) * i / (count - 1)) * 1e6) / 1e6)

const routeEnd = (r: Replay) => r.completed ? Math.max(0, ...r.steps.map(s => s.end ?? r.duration)) : r.duration
/**
 * Lower is better: average time to finish the route, plus penalties so a fast but unreliable setting loses:
 * 2 s per failed action, 0.5 s per unexpected hit, 20 s if the route did not finish.
 */
export function scoreRuns(runs: Replay[], values: Combo): SweepRow {
  const times = runs.map(routeEnd)
  const meanS = times.reduce((a, b) => a + b, 0) / runs.length
  const finishRate = runs.filter(r => r.completed).length / runs.length
  const failsPerRun = runs.reduce((a, r) => a + r.logs.filter(l => l.code < 0).length, 0) / runs.length
  const hitsPerRun = runs.reduce((a, r) => a + r.collisions.filter(c => collisionSeverity(c) === 'hit').length, 0) / runs.length
  return { values, runs: runs.length, meanS, worstS: Math.max(...times), finishRate, failsPerRun, hitsPerRun,
    score: meanS + 2 * failsPerRun + 0.5 * hitsPerRun + 20 * (1 - finishRate) }
}

export async function sweepCombo(program: Program, options: Options, values: Combo, seeds: number) {
  const base: Options = { ...options, mode: 'diagnostic', record: false, source: 'experiment', bench: undefined,
    overrides: { ...options.overrides, ...values } }
  const runs: Replay[] = []
  for (let i = 0; i < seeds; i++) runs.push(await headless(program, i === 0 ? base : perturb(base, (options.seed + i) >>> 0)))
  return scoreRuns(runs, values)
}

/* ---------------- calibration against a real run ---------------- */

export type CalibrationStep = { key: CalibrationKey | 'start'; value: number; cost: number; kept: boolean }
export type CalibrationResult = { before: number; after: number; profile: Profile; changed: Partial<Record<CalibrationKey, [number, number]>>; history: CalibrationStep[] }

export async function evaluateProfile(program: Program, options: Options, real: RealRun, profile: Profile) {
  const end = Math.max(0, ...real.steps.map(s => s.end))
  const r = await headless(program, { ...options, profile: profileForReal(profile, real), mode: 'diagnostic', record: false, bench: undefined,
    limitS: Math.min(90, Math.max(5, end + 3)) })
  return compareRuns(real, simAsReal(r)).cost
}

/**
 * Coordinate search: nudge one parameter at a time up and down, keep any change that brings the simulated step
 * times closer to the real ones, then repeat with smaller nudges.
 */
export async function calibrate(program: Program, options: Options, real: RealRun, keys: CalibrationKey[],
  progress?: (done: number, total: number, step: CalibrationStep) => void): Promise<CalibrationResult> {
  const rounds = [[0.75, 1.33], [0.88, 1.14], [0.95, 1.05]]
  const total = 1 + rounds.length * keys.length * 2
  let done = 0
  let profile = validateProfile(options.profile)
  let best = await evaluateProfile(program, options, real, profile)
  const before = best
  const history: CalibrationStep[] = [{ key: 'start', value: 0, cost: best, kept: true }]
  progress?.(++done, total, history[0])
  for (const factors of rounds) {
    for (const key of keys) {
      for (const f of factors) {
        const [lo, hi] = calibrationLimits[key]
        const value = Math.min(hi, Math.max(lo, Math.round(profile[key] * f * 1e4) / 1e4))
        let cost = Infinity
        if (value !== profile[key]) {
          try { cost = await evaluateProfile(program, options, real, validateProfile({ ...profile, [key]: value })) } catch { cost = Infinity }
        }
        const kept = cost < best - 1e-6
        if (kept) { best = cost; profile = { ...profile, [key]: value } }
        const step = { key, value, cost, kept }
        history.push(step)
        progress?.(++done, total, step)
        if (kept) break
      }
    }
  }
  const start = validateProfile(options.profile)
  const changed: CalibrationResult['changed'] = {}
  for (const key of keys) if (profile[key] !== start[key]) changed[key] = [start[key], profile[key]]
  return { before, after: best, profile, changed, history }
}
