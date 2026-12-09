import type { RuleNote } from './collision'
import { loaders, loadZones, resolvePin, robotAlliance, stationOf, stockAfter, type Layout, type LoaderAction } from './field'
import { localToField, type Pose, type Profile } from './model'

/** Run modes as in simulation.ts (kept here to avoid an import cycle). */
type Mode = 'competition' | 'skills' | 'diagnostic' | 'driver'

const actionName = (a: LoaderAction) =>
  a.action === 'raise' ? 'Raise' : a.action === 'lower' ? 'Lower' : a.action === 'cup' ? 'Cup' :
    (a.pin === 'red' ? 'Red/yellow' : a.pin === 'blue' ? 'Blue/yellow' : a.pin === 'any' ? 'Any' : 'Yellow/yellow') + (a.action === 'stack' ? ' pin in a cup' : ' pin')
export const describeAction = (a: LoaderAction) => actionName(a) + ' · ' + (loaders[a.loader]?.name ?? '?') + ' loader'

/**
 * Game-manual checks for one loader action (V5RC Override 2.2):
 * SG11 — in a match, Drive Team Members introduce Match Loads, and raise or lower loaders, only during the Driver
 * Controlled Period and only at their own alliance's loaders. RSC2 — Robot Skills use only the red loaders (at any
 * time in the run).
 */
export function actionNotes(mode: Mode, layout: Layout, startX: number, a: LoaderAction): RuleNote[] {
  const l = loaders[a.loader]
  if (layout === 'relative' || !l) return []
  const time = Math.max(0, a.time), move = a.action === 'raise' || a.action === 'lower', notes: RuleNote[] = []
  if (layout === 'skills') {
    if (l.color === 'blue') notes.push({ time, rule: 'RSC2', loader: l.i, text: describeAction(a) + ': Robot Skills use only the red loaders' })
    return notes
  }
  if (mode !== 'driver') notes.push({ time, rule: 'SG11', loader: l.i,
    text: describeAction(a) + ': ' + (move ? 'loaders are raised and lowered' : 'Match Loads go in') + ' only in the Driver Controlled Period' })
  const own = robotAlliance(layout, startX)
  if (l.color !== own) notes.push({ time, rule: 'SG11', loader: l.i,
    text: describeAction(a) + ': the ' + own + ' drive team may use only its own alliance’s loaders' })
  return notes
}

/** A loader action read from a file or saved settings. */
export const validLoad = (a: unknown): a is LoaderAction => {
  const v = a as LoaderAction
  return Boolean(v) && Number.isFinite(v.time) && Math.abs(v.time) <= 120 && Number.isInteger(v.loader) && v.loader >= 0 && v.loader < loaders.length &&
    ['pin', 'cup', 'stack', 'raise', 'lower'].includes(v.action) && (v.pin === undefined || ['red', 'blue', 'yellow', 'any'].includes(v.pin)) &&
    (v.on === undefined || v.on === 'arrive')
}
/** Refused for lack of stock in the Alliance Station. */
export function stockNote(a: LoaderAction): RuleNote {
  return { time: Math.max(0, a.time), rule: 'Stock', loader: a.loader, text: describeAction(a) + ': none left in the Alliance Station, not loaded' }
}
export const outOfStock = (layout: Layout, done: readonly LoaderAction[], a: LoaderAction) => stockAfter(layout, [...done, a]).refused.includes(a)
/** The action with an 'any' pin made concrete from what the station has left (unchanged when none is left). */
export function concretePin(layout: Layout, done: readonly LoaderAction[], a: LoaderAction): LoaderAction {
  if (a.pin !== 'any') return a
  const station = stationOf(layout, a.loader), pin = resolvePin(stockAfter(layout, done).stock[station], station)
  return pin ? { ...a, pin } : a
}

/** The robot's footprint at a pose: its four corners (profile width across, length along the heading). */
export function footprint(profile: Pick<Profile, 'widthMm' | 'lengthMm'>, pose: Pose) {
  const w = profile.widthMm / 2, l = profile.lengthMm / 2
  return [[-w, -l], [w, -l], [w, l], [-w, l]].map(([x, y]) => localToField({ x, y, heading: 0 }, pose))
}
/** Whether a convex polygon overlaps an axis-aligned rectangle (separating axis test). */
function overlaps(points: { x: number; y: number }[], r: { minX: number; maxX: number; minY: number; maxY: number }) {
  const rect = [{ x: r.minX, y: r.minY }, { x: r.maxX, y: r.minY }, { x: r.maxX, y: r.maxY }, { x: r.minX, y: r.maxY }]
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...points.map((p, i) => {
    const q = points[(i + 1) % points.length]
    return { x: q.y - p.y, y: p.x - q.x }
  })]
  return axes.every(axis => {
    const span = (list: { x: number; y: number }[]) => list.map(p => p.x * axis.x + p.y * axis.y)
    const a = span(points), b = span(rect)
    return Math.max(...a) > Math.min(...b) + 1e-6 && Math.max(...b) > Math.min(...a) + 1e-6
  })
}
/** Whether the robot at a pose touches loader i's Load Zone. */
export const inLoadZone = (profile: Pick<Profile, 'widthMm' | 'lengthMm'>, pose: Pose, i: number) => overlaps(footprint(profile, pose), loadZones[i])
/** SG1: at the start of a match a robot may not touch a Load Zone. */
export function startZoneNotes(layout: Layout, profile: Pick<Profile, 'widthMm' | 'lengthMm'>, start: Pose): RuleNote[] {
  if (layout === 'relative') return []
  const corners = footprint(profile, start)
  return loadZones.filter(z => overlaps(corners, z)).map(z => ({
    time: 0, rule: 'SG1', loader: z.loader, text: 'At the start the robot is inside the ' + loaders[z.loader].name + ' Load Zone',
  }))
}
