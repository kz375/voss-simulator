import { routeSteps, type Program } from './blocks'
import { routeForSource } from './model'
import type { Replay } from './simulation'

export type Resource = 'Drive' | 'Lift' | 'Intake' | 'Wait'
export type TimingRow = {
  step: number; label: string; start: number; end: number; duration: number
  resources: Resource[]; group: boolean; cancelled: boolean; overLimit: boolean
}
export type Saving = { steps: [number, number]; seconds: number; note: string }
export type Timing = {
  rows: TimingRow[]; total: number; finished: boolean; limitS: number; overBy: number
  savings: Saving[]; possible: number
}

const resourceOf: Record<string, Resource> = { DR: 'Drive', TN: 'Drive', AR: 'Drive', LF: 'Lift', IN: 'Intake', WT: 'Wait' }

/**
 * Where the time goes in a run, and which neighbouring steps could share time.
 * Two steps can run together (an AND group) when they use different mechanisms; the saving is the shorter of the two.
 * Order may still matter on the field (e.g. outtake only after arriving), so these are hints, not rules.
 */
export function timingAnalysis(run: Replay, program: Program, limitS = 15): Timing {
  const map = routeSteps(program)
  const labels = new Map<number, string>(), groups = new Set<number>()
  for (const info of map.values()) {
    if (!labels.has(info.step)) labels.set(info.step, info.label)
    if (info.label === 'AND') groups.add(info.step)
  }
  const route = routeForSource(program.hash)
  const rows: TimingRow[] = [...run.steps].sort((a, b) => a.step - b.step).map(s => {
    const end = s.end ?? run.duration
    const used = new Set(run.logs.filter(l => l.step === s.step && resourceOf[l.tag]).map(l => resourceOf[l.tag]))
    return {
      step: s.step, label: route?.steps[s.step - 1] ? String(route.steps[s.step - 1][0]) : labels.get(s.step) ?? '—',
      start: s.start, end, duration: end - s.start, resources: [...used], group: groups.has(s.step),
      cancelled: Boolean(s.cancelled), overLimit: end > limitS + 1e-6,
    }
  })
  const last = rows.at(-1)
  const total = run.completed && last ? last.end : run.duration
  const savings: Saving[] = []
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i], b = rows[i + 1]
    if (!a.resources.length || !b.resources.length || a.resources.includes('Wait') || b.resources.includes('Wait')) continue
    if (a.resources.some(r => b.resources.includes(r))) continue
    const seconds = Math.min(a.duration, b.duration)
    if (seconds < 0.05) continue
    savings.push({ steps: [a.step, b.step], seconds,
      note: (a.group || b.group ? 'Move step ' + (a.group ? b.step : a.step) + ' into the AND group of step ' + (a.group ? a.step : b.step)
        : 'Run steps ' + a.step + ' and ' + b.step + ' together in an AND group') +
        ' (' + a.resources.join('+') + ' / ' + b.resources.join('+') + ')' })
  }
  savings.sort((x, y) => y.seconds - x.seconds)
  // Savings that share a step cannot all be taken; count each step once, best first.
  const taken = new Set<number>()
  let possible = 0
  for (const s of savings) {
    if (taken.has(s.steps[0]) || taken.has(s.steps[1])) continue
    taken.add(s.steps[0]); taken.add(s.steps[1]); possible += s.seconds
  }
  return { rows, total, finished: run.completed, limitS, overBy: Math.max(0, total - limitS), savings, possible }
}
