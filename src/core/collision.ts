import { goalEdgeMm, goalProfile, goals, halfField, loaders, loaderSpec, loaderTubeBottom, toggles, wall, type Layout, type Piece, type Rotation } from './field'
import { DEG, localToField, type Pose, type Profile } from './model'

export type Point3 = { x: number; y: number; z: number }
export type Collision = {
  time: number; with: string; part?: string; point?: Point3
  impulseNs?: number; approachMmps?: number
}
type Box = { shape: 'box'; width: number; length: number; height: number }
/**
 * Cross-section outline as unit points [x, z] (scaled by each ring's radius); round (12 sides) when absent.
 * A shell built on an outline has one convex piece per outline edge.
 */
export type Outline = readonly (readonly [number, number])[]
type Hull = { shape: 'hull'; rings: readonly (readonly [height: number, radius: number])[]; outline?: Outline }
type Shell = { shape: 'shell'; rings: readonly (readonly [height: number, radius: number, opening: number])[]; outline?: Outline }
/** Cylinder along its local vertical axis (turned by the fixture's rotation). */
type Cylinder = { shape: 'cylinder'; radius: number; height: number }
export type Shape = Box | Hull | Shell | Cylinder
/** rotation: orientation in the 3D scene/physics frame (Y up, robot forward = -Z). */
export type Fixture = Shape & Point3 & { id: string; moving?: boolean; rotation?: Rotation }
const box = (id: string, x: number, y: number, z: number, width: number, length: number, height: number, moving = false): Fixture =>
  ({ id, x, y, z, shape: 'box', width, length, height, moving })
/** Cylinder with its axis along the robot's x (side to side), y (forward) or z (up). */
const cylinderAlong = (id: string, axis: 'x' | 'y' | 'z', x: number, y: number, z: number, radius: number, length: number, moving = false): Fixture =>
  ({ id, x, y, z, shape: 'cylinder', radius, height: length, moving,
    rotation: axis === 'x' ? { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 } : axis === 'y' ? { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 } : undefined })
/** Bar from a to b (robot frame, mm); width across, thickness up (for a level bar). */
function strut(id: string, a: readonly [number, number, number], b: readonly [number, number, number], width: number, thickness: number, moving = false): Fixture {
  const d = { x: b[0] - a[0], y: b[2] - a[2], z: -(b[1] - a[1]) }, length = Math.hypot(d.x, d.y, d.z)
  const n = { x: d.x / length, y: d.y / length, z: d.z / length }
  // Shortest rotation from the box's length axis (+Z) to the bar's direction.
  let q = { x: -n.y, y: n.x, z: 0, w: 1 + n.z }
  if (q.w < 1e-6) q = { x: 1, y: 0, z: 0, w: 0 }
  const m = Math.hypot(q.x, q.y, q.z, q.w)
  return { ...box(id, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, width, length, thickness, moving),
    rotation: { x: q.x / m, y: q.y / m, z: q.z / m, w: q.w / m } }
}
/** A box turned about the vertical by yaw degrees (0 = length along the robot's forward axis, + = clockwise from above). */
const turnedBox = (id: string, x: number, y: number, z: number, width: number, length: number, height: number, yaw: number, moving = false): Fixture =>
  ({ ...box(id, x, y, z, width, length, height, moving), rotation: { x: 0, y: Math.sin(-yaw * DEG / 2), z: 0, w: Math.cos(-yaw * DEG / 2) } })

export const chassisHeight = 66
/** Lowest point of the chassis frame. Matches the drawn frame (channels sit on the wheel axles), so low goal bases pass underneath. */
export const chassisClearance = 25
const chassisTop = 126
const chassisZ = (chassisClearance + chassisTop) / 2, chassisTall = chassisTop - chassisClearance
export const preloadId = 'preload'
export type PreloadAlliance = 'red' | 'blue'
const intakeRollerRadius=21

export function intakeGeometry(profile: Profile) {
  const tipY=profile.lengthMm*.489
  return { tipY, gripY:tipY+intakeRollerRadius*.75, rootY:profile.lengthMm*.286, armX:profile.widthMm*.19, rollerRadius:intakeRollerRadius }
}

/**
 * Drive layout as built (2026-12 photos and videos): three omni wheels per side. The rear and front wheels are the
 * profile's wheelbase apart; the middle wheel sits 62.5 % of the way forward and is linked to the rear wheel by a
 * train of five gears (wheel gear, three idlers, wheel gear) — train[k], rear to middle.
 */
export function driveLayout(wheelbase: number) {
  const rear = -wheelbase / 2, front = wheelbase / 2, middle = rear + wheelbase * .625
  return { rear, middle, front, train: [0, 1, 2, 3, 4].map(k => rear + k * (middle - rear) / 4) }
}
/**
 * Goal aligner at the front: two C-channel arms from the front corners in to a cross bar (a V that is open to the
 * front), each about 30° from the cross bar. The bar is as long as one straight edge of a goal's octagonal base; an
 * alliance goal pressed against it sits under the intake, where the held pin is dropped onto it.
 */
export function alignerBar(_width: number, length: number) {
  return { y: length / 2 - 84, halfWidth: goalEdgeMm / 2 }
}
export function alignerArm(width: number, length: number, side: number): [[number, number], [number, number]] {
  const bar = alignerBar(width, length)
  return [[side * (width / 2 - 12), length / 2 - 4], [side * bar.halfWidth, bar.y]]
}
/** Centre height of a piece in the intake: with the lift at the bottom its lower end is 1 mm off the tiles. */
export const intakeHeldHeight = (kind: Piece['kind'], liftMm: number) => liftMm+1+(kind==='pin'?82.5:82.25)

export function createPreloadPin(profile: Profile, pose: Pose, lift: number, alliance: PreloadAlliance): Piece {
  const {x,y}=localToField({x:0,y:intakeGeometry(profile).gripY,heading:0},pose)
  return {id:preloadId,kind:'pin',x,y,z:intakeHeldHeight('pin',lift*profile.liftTravelMmPerTurn),
    angle:pose.heading,horizontal:false,color:alliance,bottom:'yellow',held:true}
}

/**
 * Robot collision parts, built from the same geometry as the drawn robot (robotScene.ts, from the team's photos)
 * and the measured dimensions in the profile: open chassis frame, omni wheels and gear trains, drive and lift motors,
 * Brain, battery, radio, the two box towers with cross bars, spools and pulleys, the lift carriage with the intake
 * (arms, cross bar, motor and flex wheels; these move with the lift), and the sensors.
 * Parts named Claw or Carriage, and a piece the intake holds (Held), are the mechanism (touching things is their
 * job); everything else is the robot body.
 */
export function robotFixtures(profile: Profile, layout: Layout): Fixture[] {
  const { widthMm: w, lengthMm: l, physicalTrackMm: track, wheelbaseMm: axle, wheelDiameterMm } = profile
  if (layout === 'relative') return [box('Chassis',0,0,chassisZ,w,l,chassisTall)]
  const r = wheelDiameterMm / 2, frameZ = r + 2
  const innerOffset = 40, gearOffset = 22, sideX = w / 2 - 6.35, innerX = track / 2 - innerOffset
  const mastY = l * .21, mastX = w * .30, mastBottom = 62, mastTop = 468
  const { front, middle, rear, train } = driveLayout(axle)
  const pitch = (middle - rear) / 8, gearRadius = pitch + Math.min(2.4, pitch * .085)
  const { tipY: tip, rootY: base, armX } = intakeGeometry(profile)
  const parts: Fixture[] = [
    // Chassis frame: rear channel and three cross members; the goal aligner's cross bar at the front.
    box('Chassis', 0, -l * .476, frameZ, w - 12, 12.7, 38.1),
    box('Aligner', 0, alignerBar(w, l).y, frameZ + 1, 2 * alignerBar(w, l).halfWidth, 25.4, 12.7),
    ...[-l * .31, -l * .08, l * .27].map(y => box('Chassis', 0, y, frameZ + 6, track - 2 * innerOffset, 25.4, 12.7)),
    // Brain, battery, radio and the rear bumper switch.
    box('Brain', w * .125, -l * .197, 90, 94, 88, 27),
    box('Battery', -w * .128, -l * .18, 88, 63, 115, 37),
    box('Radio', -w * .30, -l * .40, frameZ + 28, 44, 22, 44),
    box('Bumper switch', 0, -l * .47 - 4, frameZ + 30, 30, 22, 22),
    // Tower cross bars and the shafts between the towers.
    box('Mast', 0, mastY - 16, mastTop - 9, w * .68, 25.4, 12.7),
    box('Mast', 0, mastY - 9, 273, w * .58, 25.4, 12.7),
    ...[128, 172, 216, 442].map(z => cylinderAlong('Mast', 'x', 0, mastY - 23, z, 3.65, 2 * mastX + 26)),
    // Lift carriage cross bar, intake motor.
    box('Carriage', 0, base + 7, 84, w * .57, 12.7, 25.4, true),
    box('Carriage', armX, base - 8, 104, 54, 38, 33, true),
    // Sensors where the simulation reads them (profile mounts); a mount inside the intake throat is not a solid part.
    ...[
      turnedBox('Sensor', profile.frontDistX, profile.frontDistY - 12, profile.frontDistZ, 42, 18, 30, profile.frontDistHeading),
      turnedBox('Sensor', profile.sideDistX - 12, profile.sideDistY, profile.sideDistZ, 42, 18, 30, profile.sideDistHeading),
      box('Sensor', profile.opticalX, profile.opticalY - 10, profile.opticalZ, 28, 16, 28),
      turnedBox('Sensor', profile.gpsX, profile.gpsY, frameZ + 190, 66, 34, 66, profile.gpsHeading),
    ].filter(s => !(Math.abs(s.x) < armX && s.y > base)),
  ]
  for (const side of [-1, 1]) {
    parts.push(
      // Outer and inner C-channel rails, and the front corner braces.
      box('Chassis', side * sideX, 0, frameZ, 12.7, l * .96, 38.1),
      box('Chassis', side * innerX, -l * .03, frameZ + 3, 12.7, l * .80, 25.4),
      // Goal aligner arm (the V), on the chassis at tile level; it stays down when the lift goes up.
      strut('Aligner', [alignerArm(w, l, side)[0][0], alignerArm(w, l, side)[0][1], frameZ], [alignerArm(w, l, side)[1][0], alignerArm(w, l, side)[1][1], frameZ], 25.4, 12.7),
    )
    // Omni wheels (rollers out to the full radius) and the idler gears. Their bottoms stay a few millimetres above
    // the tiles: the chassis rides at a fixed height and is driven by the wheel model, not by contact.
    parts.push(cylinderAlong('Wheel', 'x', side * track / 2, front, r + 3, r - 1, 24))
    for (let k = 0; k < 5; k++) {
      if (k === 0 || k === 4) parts.push(cylinderAlong('Wheel', 'x', side * track / 2, train[k], r + 3, r - 1, 24))
      else parts.push(cylinderAlong('Wheel', 'x', side * (track / 2 - gearOffset), train[k], r + 3, gearRadius - 1, 12.7))
    }
    for (const k of [1, 3]) parts.push(box('Chassis', side * (innerX - 30), train[k], r + 3, 54, 38, 33))
    const x = side * mastX
    parts.push(
      // Box tower: two C-channels facing each other, 38 mm wide and 47 mm deep.
      box('Mast', x, mastY - 16, (mastTop + mastBottom) / 2, 38.1, 47, mastTop - mastBottom),
      // Diagonal tower supports to the chassis.
      strut('Mast', [x, mastY - 19, 215], [side * w * .38, -l * .31, frameZ + 18], 25.4, 6),
      strut('Mast', [x, mastY + 9, 126], [side * w * .38, l * .35, frameZ + 11], 25.4, 6),
      // Lift motors, winch spool and top pulley.
      box('Mast', x + side * 13, mastY - 65, 165, 54, 38, 33),
      box('Mast', x - side * 24, mastY - 51, 327, 54, 38, 33),
      cylinderAlong('Mast', 'x', x - side * 21, mastY - 34, 141, 23, 20),
      cylinderAlong('Mast', 'x', x - side * 21, mastY - 34, mastTop - 26, 17, 12),
      // Team number plates on the tower sides.
      box('Mast', side * (w * .30 + 22), -l * .048, 254, 3.5, 118, 57),
      // Lift carriage rails (move with the lift).
      box('Carriage', x - side * 11, mastY + 11, 155, 12.7, 25.4, 188, true),
      // Intake arm and its two pairs of black flex wheels.
      box('Claw', side * armX, (tip + base) / 2, 63, 12.7, tip - base + 12, 25.4, true),
      cylinderAlong('Claw', 'z', side * armX, tip, 60, 22, 13, true),
      cylinderAlong('Claw', 'z', side * armX, tip, 91, 22, 13, true),
    )
  }
  return parts
}

export type Severity = 'hit' | 'bump' | 'ok'
export const severityLabel: Record<Severity, string> = { hit: 'Unexpected hit', bump: 'Light bump', ok: 'Normal contact' }
/**
 * Sort contacts so real problems stand out:
 * hit  = chassis or mast runs into a wall, goal, loader or toggle at speed, or any very hard contact;
 * ok   = the claw or carriage touching things (that is its job), the goal aligner bumping a goal, or a slow resting touch;
 * bump = everything else, e.g. the chassis brushing scoring pieces aside.
 */
/** Robot part names; replays saved before 0.2.0 used Chinese names. */
const legacyParts: Record<string, string> = { '底盘': 'Chassis', '升降桅杆': 'Mast', '升降滑架': 'Carriage', '夹爪': 'Claw' }
export const partName = (part?: string) => part === undefined ? 'Robot' : legacyParts[part] ?? part
export function collisionSeverity(hit: Collision): Severity {
  const fixed = /wall$|^G\d+$|^Loader|^Toggle/.test(hit.with)
  const part = partName(hit.part), mechanism = part === 'Claw' || part === 'Carriage' || part === 'Held'
  const speed = hit.approachMmps ?? 0, impulse = hit.impulseNs ?? 0
  // Bumping a goal with the aligner is how the robot squares up on it.
  if (part === 'Aligner' && /^G\d+$/.test(hit.with)) return impulse >= 4 ? 'bump' : 'ok'
  if (impulse >= 2) return 'hit'
  if (fixed && !mechanism && (speed >= 150 || impulse >= 1)) return 'hit'
  if (mechanism || (speed < 150 && impulse < 0.3)) return 'ok'
  return 'bump'
}

export function fieldFixtures(): Fixture[] {
  const n = halfField, w = wall.thickness, h = wall.height
  // The perimeter is a solid panel wall (as on the team's field): one flat face at the field edge, from the tiles to the
  // top of the white cap (5 mm above the panel). The west and east walls run through the corners.
  const top = h + 5
  return [
    box('West wall', -n-w/2, 0, top/2, w, 2*n+2*w, top),
    box('East wall', n+w/2, 0, top/2, w, 2*n+2*w, top),
    box('South wall', 0, -n-w/2, top/2, 2*n, w, top),
    box('North wall', 0, n+w/2, top/2, 2*n, w, top),
    ...goals.flatMap((g): Fixture[] => goalShapes(g.height).map(shape => ({ ...g, z: 0, ...shape }))),
    ...loaders.flatMap(loaderBracket),
    ...toggles.map(t => box('Toggle ' + (t.i + 1), t.x, t.y, h + 31, t.angle ? 34 : t.length, t.angle ? t.length : 34, 27)),
  ]
}

/** A point d mm into the field from a loader's wall, and `across` mm along the wall (field coordinates). */
export function loaderPoint(l: (typeof loaders)[number], d: number, across = 0) {
  return { x: l.x - l.side * d, y: l.y + across }
}
/**
 * The fixed part of a loader (loaderSpec): two side plates from the wall face out past the tube's axis, open to the
 * field between them, and the top collar the tube slides through, which narrows from the bracket's width at the wall
 * to its front bar. The back plate lies flat on the wall and the clamp over the wall top are part of the wall here;
 * the collar's thin front bar (2.5 mm, in the drawing) is left to the angled sides, which run to the front corners.
 */
export function loaderBracket(l: (typeof loaders)[number]): Fixture[] {
  const s = loaderSpec, id = 'Loader ' + (l.i + 1), half = s.bracketWidth / 2 - s.plate / 2
  const collarZ = s.bracketHeight - s.collarHeight / 2
  const parts: Fixture[] = [-1, 1].map(side => {
    const c = loaderPoint(l, s.sideDepth / 2, side * half)
    return box(id, c.x, c.y, s.bracketHeight / 2, s.sideDepth, s.plate, s.bracketHeight)
  })
  for (const side of [-1, 1]) {
    const a = loaderPoint(l, s.sideDepth, side * half), b = loaderPoint(l, s.depth, side * (s.collarFront / 2 - s.plate / 2))
    const yaw = Math.atan2(b.x - a.x, b.y - a.y) / DEG
    parts.push(turnedBox(id, (a.x + b.x) / 2, (a.y + b.y) / 2, collarZ, s.plate, Math.hypot(b.x - a.x, b.y - a.y) + s.plate, s.collarHeight, yaw))
  }
  return parts
}
/**
 * Loader l's clear tube, raised `raise` mm: 24 thin wall slabs around the 86 mm opening (a round shell's pieces
 * would be too thin for a 1.5 mm wall), each tangent to the bore, the full length of the tube.
 */
export function loaderTube(l: (typeof loaders)[number], raise: number): Fixture[] {
  const s = loaderSpec, n = 24, r = s.bore / 2 + s.tubeWall / 2, z = loaderTubeBottom(raise) + s.tubeLength / 2
  const width = 2 * (s.bore / 2 + s.tubeWall) * Math.tan(Math.PI / n)
  return Array.from({ length: n }, (_, k) => {
    const a = (k + .5) * 2 * Math.PI / n
    return turnedBox('Loader ' + (l.i + 1), l.axisX + r * Math.cos(a), l.y + r * Math.sin(a), z, s.tubeWall, width, s.tubeLength, -a / DEG)
  })
}

/** A game rule the run broke or came close to (loader and Load Zone checks). */
export type RuleNote = { time: number; rule: string; text: string; loader?: number }

/**
 * Goal: octagonal molded base (flat edges 80.8 mm, 142.5 mm across the flats), tapering to the seat opening at the
 * top. Neutral and centre goals stand on an octagonal pedestal. Solid up to the top of the cup's base flange, then
 * a shell around the seat hole in three bands that follow the molded profile.
 */
export function goalShapes(height: number): (Hull | Shell)[] {
  const h = height - 82.5, outline = goalOutline
  const hole = (z: number) => 18.4 + (30.05 - 18.4) * (z - h - 9) / 73.5
  const band = (rows: readonly (readonly [number, number])[]): Shell =>
    ({ shape: 'shell', outline, rings: rows.map(([dz, half]) => [h + dz, half, hole(h + dz)] as const) })
  return [
    { shape: 'hull', outline, rings: [[0, goalProfile[1][1]], ...[2, 3, 4].map(k => [h + goalProfile[k][0], goalProfile[k][1]] as const)] },
    ...[[4, 5], [5, 6], [6, 7, 8]].map(rows => band(rows.map(k => [goalProfile[k][0], goalProfile[k][1]] as const))),
  ]
}
/** Pin cross-section: an octagon with chamfered corners (flats 36° wide, chamfers 9°), every vertex on the radius. */
export const pinOutline: Outline = Array.from({ length: 8 }, (_, i) => [-18, 18].map(d => (i * 45 + d) * DEG))
  .flat().map(a => [Math.cos(a), Math.sin(a)] as const)
const goalOutline: Outline = [[1, .567], [.567, 1], [-.567, 1], [-1, .567], [-1, -.567], [-.567, -1], [.567, -1], [1, -.567]]
/**
 * Pin: two molded cones joined at a flange, each with an octagonal cross-section. Convex pieces follow the profile
 * to within about 1.5 mm: the flange, then four along each cone (the shoulder, the upper taper, the long taper, and
 * the end with its chamfer), so a pin settles into a goal's seat at its true depth.
 */
const pinCone = (s: 1 | -1): Hull[] => [[[11, 33.5], [15, 30]], [[15, 30], [30, 26]], [[30, 26], [44, 23], [56, 20.7]],
  [[56, 20.7], [66, 18], [80.4, 17.8], [82.1, 16.6], [82.5, 14]]].map(rows => ({ shape: 'hull', outline: pinOutline, rings: rows.map(([y, r]) => [s * y, r] as const).sort((a, b) => a[0] - b[0]) }))
const pin: Shape[] = [
  { shape: 'hull', outline: pinOutline, rings: [[-11, 33.5], [-9.2, 37.5], [-7.7, 39.7], [-5, 40.15], [5, 40.15], [7.7, 39.7], [9.2, 37.5], [11, 33.5]] },
  ...pinCone(1), ...pinCone(-1),
]
/**
 * Cup: two molded halves joined at the waist (one clear, one grey), each a round shell whose wall follows the
 * molded profile (outer and inner radius; 59 mm across at the waist), with a solid plug at the waist. One band per half keeps the cost of the
 * 36 cups on the field close to the earlier, simpler shape.
 */
const cupHalf = (s: 1 | -1): Shell => ({ shape: 'shell', rings: ([[0, 29.5, 27.5], [12, 30.9, 28.6], [34, 32.5, 29.7], [53, 34, 31.7], [70, 37, 34],
  [76.3, 40.1, 34.7], [79, 40.1, 34.7], [82.25, 37.7, 35.5]] as const).map(([z, r, inner]) => [s * z, r, inner] as const).sort((a, b) => a[0] - b[0]) })
const cup: Shape[] = [cupHalf(1), cupHalf(-1), { shape: 'hull', rings: [[-2, 29.5], [2, 29.5]] }]
export const pieceShapes = (kind: Piece['kind']): Shape[] => kind === 'pin' ? pin : cup

export const fieldMaterial = {
  foam: { friction:.74, restitution:.075 },
  rail: { friction:.38, restitution:.075 },
  fixture: { friction:.43, restitution:.12 },
  /** Loader tube (clear polycarbonate). */
  tube: { friction:.05, restitution:.1 },
  body: { friction:.38, restitution:.09 },
  mechanism: { friction:.52, restitution:.11 },
  // Masses as weighed (VEX Forum; together they match the official 0.15 kg of kit 276-9255). Pin friction is set so
  // that, averaged with the other surface, pin on goal and pin on cup come to about 0.3 (molded plastic on plastic)
  // and pin on foam to about 0.47.
  pin: { mass:.072, friction:.2, restitution:.16 },
  cup: { mass:.077, friction:.42, restitution:.13 },
}

// Both the solver and inspection wireframe use the same convex sections in metres.
export function convexSections(shape: Hull | Shell): Float32Array[] {
  const outline: Outline = shape.outline ?? Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)] as const)
  const vertex = (h: number, [x, z]: readonly [number, number], r: number) => [x * r / 1000, h / 1000, z * r / 1000]
  if (shape.shape === 'shell') {
    // One piece per edge: the outer wall on the outline, the inner wall on the round opening in the same directions.
    const direction = (p: readonly [number, number]) => { const l = Math.hypot(p[0], p[1]); return [p[0] / l, p[1] / l] as const }
    const round = !shape.outline
    return outline.flatMap((a, i) => {
      const b = outline[(i + 1) % outline.length]
      // Round shells keep the original half-step offset so pieces sit between the polygon's vertices.
      const ends = round ? [i + .5, i + 1.5].map(k => [Math.cos(k * Math.PI / 6), Math.sin(k * Math.PI / 6)] as const) : [a, b]
      // The inner points are set out by 1/cos 15° so that the flat between them lies on the true opening.
      if (round) return Float32Array.from(shape.rings.flatMap(([h, outer, inner]) =>
        ends.flatMap(p => [...vertex(h, direction(p), inner / Math.cos(Math.PI / 12)), ...vertex(h, p, outer)])))
      // On an outline the inner wall is a flat for each edge, set out so that it touches the round opening rather
      // than cutting into it (one convex piece per edge keeps the cost of the nine goals down).
      const from = Math.atan2(a[1], a[0]), span = ((Math.atan2(b[1], b[0]) - from) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
      const steps = Math.ceil(span / (60 * DEG)), out = 1 / Math.cos(span / steps / 2)
      return Array.from({ length: steps }, (_, k) => Float32Array.from(shape.rings.flatMap(([h, outer, inner]) =>
        [k, k + 1].flatMap(n => {
          const t = from + span * n / steps, u = n / steps
          return [...vertex(h, [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], outer), ...vertex(h, [Math.cos(t), Math.sin(t)], inner * out)]
        }))))
    })
  }
  return [Float32Array.from(shape.rings.flatMap(([h, r]) => outline.flatMap(p => vertex(h, p, r))))]
}

export function pieceOrientation(piece: Piece): Rotation {
  if (piece.orientation) return piece.orientation
  const h = -piece.angle * DEG / 2
  const pitch = piece.horizontal ? -Math.PI / 4 : 0
  return { x: Math.sin(pitch) * Math.cos(h), y: Math.cos(pitch) * Math.sin(h), z: -Math.sin(pitch) * Math.sin(h), w: Math.cos(pitch) * Math.cos(h) }
}
