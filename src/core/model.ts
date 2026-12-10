import data from '../data/v32.json'

export const v32 = data
const robotPrograms = new Set<string>([v32.sources.v36])
/** True for programs written for this robot (V32, V36 and any later export with the same drive motors). */
export const isV32Source = (hash: string | undefined) => hash===v32.sources.blocks || hash===v32.sources.legacyBlocks || (hash!==undefined && robotPrograms.has(hash))
export const DEG = Math.PI / 180
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
export const feet = (ft: number, mm: number) => ft * 304.8 + mm
export const arcLimit = (radius: number, crazy: boolean) =>
  Math.sqrt((crazy ? v32.reference.crazy.arcLat : v32.reference.normal.arcLat) * radius) / 15
export const legalRadius = (radius: number) =>
  radius > v32.hardware.arcTrackMm.value / 2 && radius < v32.reference.arc.radiusUpperMm

export type Pose = { x: number; y: number; heading: number }
export type MotorSpec = { name: string; port: number; rpm: number; reverse: boolean; resource: string; sign: number }
export const motors: MotorSpec[] = v32.devices.map(([name, port, rpm, reverse, resource, sign]) => ({
  name: String(name), port: Number(port), rpm: Number(rpm), reverse: Boolean(reverse), resource: String(resource), sign: Number(sign),
}))
export type Profile = typeof defaultProfile
export const defaultProfile = {
  name: 'Override V36',
  lengthMm: v32.hardware.lengthMm.value,
  widthMm: v32.hardware.widthMm.value,
  massKg: v32.hardware.massKg.value,
  physicalTrackMm: v32.hardware.physicalTrackMm.value,
  wheelbaseMm: v32.hardware.wheelbaseMm.value,
  wheelDiameterMm: v32.hardware.wheelDiameterMm.value,
  wheelRatio: v32.hardware.wheelRatio.value,
  physicalMmPerTurn: v32.hardware.physicalMmPerTurn.value,
  kinematicTrackMm: 377,
  driveTauS: 0.085,
  scrubRatio: 0.83,
  traction: 0.95,
  // Timed against the real robot on 9 Dec 2026 (Auto Viewer step times): the lift goes up slower than it comes
  // down (ElevatorTo 0.4 / 0.54 / 1.07 took 0.48 / 0.62 / 1.0-1.4 s, down to 0 about 0.4 s); IntakeMove 4 took
  // 1.3 s but IntakeMove -1 about 0.7 s.
  liftRps: 0.97,
  liftDownRps: 1.26,
  intakeRps: 3.15,
  intakeOutRps: 0.95,
  // IntakeMove -1 on the real robot: the ratchet lets the rollers back about 0.33 turn (errors -0.61 to -0.72) and
  // the step takes about 0.7 s.
  ratchetTurns: 0.33,
  // A stack (a cup with a pin in it) jams once it is drawn in: the rollers turn about this far past the catch and
  // then stall. Real run 9 Dec 2026, 15:10: IntakeMove 4 got 3.47 turns and timed out, the next 0.5 got 0.06.
  intakeSeatTurns: 3.5,
  // Measured ElevatorTo levels: level 1 (0.35 turn) holds a pin just above an empty alliance goal, and its place
  // height (0.1 turn) sets it into the goal. 0.25 turn between them is about 72 mm: 290 mm per turn, twice the
  // 145 mm of string per spool turn, as on a two-stage cascade lift.
  liftTravelMmPerTurn: 290,
  bottomSwitchTurns: 0.01,
  batteryVolts: 12,
  // Charge left, as the brain reports it (%). A low battery sags under load: motors driven by voltage push a little
  // less (15% less when flat), which matters most where an output only just overcomes friction.
  batteryPct: 100,
  inertialDriftDegS: 0,
  leftEfficiency: 1,
  rightEfficiency: 1,
  // Drive friction for voltage commands (% of 12 V), fitted to the real robot on 9 Dec 2026. Turning in place scrubs
  // the wheels sideways: below about 13% (turning right, heading up) or 16% (turning left) the robot does not start
  // to turn, and once turning it stops again below about 10% / 12%. Driving straight needs only a few percent.
  // Real runs: with a 8% floor every turn stalled about 10 degrees short; with 15% the left turns still stalled;
  // with 20% every turn finished. Motors run by velocity (driver control) are not affected: their own controller
  // pushes through.
  turnStartCwPct: 13, turnStartCcwPct: 16, turnKeepCwPct: 10, turnKeepCcwPct: 12, driveStartPct: 3,
  // Sensor mounts, robot frame: X right, Y forward, mm from the chassis center; heading 0 = facing forward.
  frontDistX: 0, frontDistY: 254, frontDistZ: 130, frontDistHeading: 0,
  sideDistX: 190.5, sideDistY: 0, sideDistZ: 130, sideDistHeading: 90,
  opticalX: 0, opticalY: 254, opticalZ: 324,
  // Where the GPS sensor really sits. VEXcode's own GPS offsets are read from the project; any difference shows up as GPS error.
  gpsX: 0, gpsY: 0, gpsHeading: 180,
  // Fitted sensors (1 = fitted, 0 = not). Neither is used on the robot for now: GPS14 reports no signal and
  // Distance16 finds nothing, as on a robot without them.
  gpsInstalled: 0, sideDistInstalled: 0,
}
/** Profile keys that may be zero or negative (offsets, angles, drift). */
export const signedProfileKeys = ['inertialDriftDegS', 'bottomSwitchTurns', 'ratchetTurns',
  'frontDistX', 'frontDistY', 'frontDistHeading', 'sideDistX', 'sideDistY', 'sideDistHeading', 'opticalX', 'opticalY', 'gpsX', 'gpsY', 'gpsHeading', 'gpsInstalled', 'sideDistInstalled',
  'turnStartCwPct', 'turnStartCcwPct', 'turnKeepCwPct', 'turnKeepCcwPct', 'driveStartPct']

/**
 * A profile saved before the 9 Dec 2026 timing fit (it has no intakeOutRps) takes the fitted lift and intake speeds
 * and ratchet where it still holds the old defaults; values the user set themselves are kept.
 */
function upgradeProfile(value: object): object {
  const v = value as Record<string, unknown>
  if ('intakeOutRps' in v) return value
  return { ...v, ...(v.liftRps === 1.26 ? { liftRps: defaultProfile.liftRps } : {}), ...(v.intakeRps === 2.6 ? { intakeRps: defaultProfile.intakeRps } : {}),
    ...(v.ratchetTurns === 0.19 ? { ratchetTurns: defaultProfile.ratchetTurns } : {}) }
}

export function validateProfile(value: unknown): Profile {
  if (typeof value !== 'object' || !value) throw new Error('Invalid robot profile')
  const profile = { ...defaultProfile, ...upgradeProfile(value) }
  for (const [key, v] of Object.entries(defaultProfile)) {
    const field = profile[key as keyof Profile]
    if (typeof v === 'number') {
      if (typeof field !== 'number' || !Number.isFinite(field) || Math.abs(field) > 10000 ||
          (field <= 0 && !signedProfileKeys.includes(key))) {
        throw new Error('Invalid robot profile value · ' + key)
      }
    }
  }
  if (typeof profile.name !== 'string' || profile.name.length > 80 || profile.lengthMm > 1800 || profile.widthMm > 1800 ||
      profile.wheelbaseMm > profile.lengthMm || profile.physicalTrackMm > profile.widthMm ||
      profile.traction > 1 || profile.scrubRatio > 1 || profile.batteryPct > 100 ||
      [profile.turnStartCwPct, profile.turnStartCcwPct, profile.turnKeepCwPct, profile.turnKeepCcwPct, profile.driveStartPct].some(x => x < 0 || x >= 90) || profile.bottomSwitchTurns < 0 || profile.ratchetTurns < 0) {
    throw new Error('Robot profile name, size or physics factor out of range')
  }
  return Object.fromEntries(Object.keys(defaultProfile).map(key => [key, profile[key as keyof Profile]])) as Profile
}

export function midpoint(p: Pose, distance: number, heading: number): Pose {
  const rad = (p.heading + heading) / 2 * DEG
  return { x: p.x + distance * Math.sin(rad), y: p.y + distance * Math.cos(rad), heading }
}
export function localToField(local: Pose, start: Pose): Pose {
  const a = start.heading * DEG
  return {
    x: start.x + local.x * Math.cos(a) + local.y * Math.sin(a),
    y: start.y - local.x * Math.sin(a) + local.y * Math.cos(a),
    heading: start.heading + local.heading,
  }
}
export function fieldToLocal(field: Pose, start: Pose): Pose {
  return localToField({ x: field.x - start.x, y: field.y - start.y, heading: field.heading }, { x: 0, y: 0, heading: -start.heading })
}
export const origin = { x: -885, y: -790, heading: 0 }
export const firstStackCheckStart = { x:-1320, y:0, heading:90 }
export const competitionStackCheckStart = {...firstStackCheckStart,heading:93}
export const legacyRoute = {...v32.route,arcStep:0}
export type RouteSegment = { lengthMm: number; turnDeg: number; pct: number; radiusMm?: number }
export type RouteGeometry = { steps: (string | number)[][]; arcStep: number; arcSegments: RouteSegment[]; arcs?: Record<number, RouteSegment[]> }
const derivedRoutes = new Map<string, RouteGeometry>()
/** Remember the planned route that was read from a program's Autonomous blocks. */
export function registerProgram(hash: string, route: RouteGeometry | undefined, robot: boolean) {
  if (route) derivedRoutes.set(hash, route)
  if (robot) robotPrograms.add(hash)
}
export function routeForSource(hash: string | undefined): RouteGeometry | undefined {
  if (hash===v32.sources.blocks) return v32.competitionRoute
  if (hash===v32.sources.legacyBlocks) return legacyRoute
  return hash===undefined ? undefined : derivedRoutes.get(hash)
}
export function idealRoute(route: RouteGeometry = legacyRoute): { path: Pose[]; ends: Pose[] } {
  const path: Pose[] = [{ x: 0, y: 0, heading: 0 }]
  const ends: Pose[] = []
  const add = (length: number, turn: number) => {
    const p = path.at(-1)!
    const slices = Math.max(1, Math.ceil(Math.max(Math.abs(length) / 10, Math.abs(turn) / 3)))
    for (let i = 1; i <= slices; i++) {
      const f = i / slices
      if (!turn) path.push(midpoint(p, length * f, p.heading))
      else {
        const a = p.heading * DEG, b = (p.heading + turn * f) * DEG
        const rad = length / (turn * DEG)
        path.push({ x: p.x + rad * (Math.cos(a) - Math.cos(b)), y: p.y + rad * (Math.sin(b) - Math.sin(a)), heading: p.heading + turn * f })
      }
    }
  }
  for (const [i, [, distance, turn]] of route.steps.entries()) {
    const segments = route.arcs?.[i] ?? (i === route.arcStep ? route.arcSegments : undefined)
    if (segments) for (const s of segments) add(s.lengthMm, s.turnDeg)
    else add(Number(distance), Number(turn))
    ends.push(path.at(-1)!)
  }
  return { path, ends }
}

export function fitTiming(points: number[][]) {
  const n = points.length
  if (n < 2 || points.some(row=>row.length!==2||row.some(n=>!Number.isFinite(n)||n<=0))) {
    throw new Error('Needs at least two rows of positive "turns,seconds"')
  }
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / n
  const meanY = points.reduce((sum, [, y]) => sum + y, 0) / n
  const xx = points.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0)
  if (!xx) throw new Error('The fit needs at least two different distances')
  let secondsPerTurn = points.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0) / xx
  let offsetS = meanY - secondsPerTurn * meanX
  if (offsetS < 0) {
    offsetS = 0
    secondsPerTurn = points.reduce((sum, [x, y]) => sum + x * y, 0) / points.reduce((sum, [x]) => sum + x * x, 0)
  }
  if (!(secondsPerTurn > 0)) throw new Error('The data does not fit a positive speed')
  const samples = points.map(([turns,seconds])=>{
    const predictedS=turns*secondsPerTurn+offsetS
    return {turns,seconds,predictedS,residualS:seconds-predictedS}
  })
  const rmseS=Math.sqrt(samples.reduce((sum,row)=>sum+row.residualS**2,0)/n)
  return { turnsPerS:1/secondsPerTurn, offsetS, rmseS, count:n, samples }
}
