import { goals, halfField, loaders, toggles, wall, type Layout, type Piece, type Rotation } from './field'
import { DEG, localToField, type Pose, type Profile } from './model'

export type Point3 = { x: number; y: number; z: number }
export type Collision = {
  time: number; with: string; part?: string; point?: Point3
  impulseNs?: number; approachMmps?: number
}
type Box = { shape: 'box'; width: number; length: number; height: number }
type Hull = { shape: 'hull'; rings: readonly (readonly [height: number, radius: number])[]; pinFlats?: boolean }
type Shell = { shape: 'shell'; rings: readonly (readonly [height: number, radius: number, opening: number])[] }
export type Shape = Box | Hull | Shell
export type Fixture = Shape & Point3 & { id: string; moving?: boolean }
const box = (id: string, x: number, y: number, z: number, width: number, length: number, height: number, moving = false): Fixture =>
  ({ id, x, y, z, shape: 'box', width, length, height, moving })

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

export const intakeHeldHeight = (kind: Piece['kind'], liftMm: number) => liftMm+(kind==='pin'?82.5:82.25)

export function createPreloadPin(profile: Profile, pose: Pose, lift: number, alliance: PreloadAlliance): Piece {
  const {x,y}=localToField({x:0,y:intakeGeometry(profile).gripY,heading:0},pose)
  return {id:preloadId,kind:'pin',x,y,z:intakeHeldHeight('pin',lift*profile.liftTravelMmPerTurn),
    angle:pose.heading,horizontal:false,color:alliance,bottom:'yellow',held:true}
}

export function robotFixtures(profile: Profile, layout: Layout): Fixture[] {
  const { widthMm: w, lengthMm: l } = profile
  if (layout === 'relative') return [box('Chassis',0,0,chassisZ,w,l,chassisTall)]
  const y = l * .21
  return [
    // The forward rails and intake leave an opening for upright scoring pieces.
    box('Chassis',0,-l*.115,chassisZ,w,l*.77,chassisTall),
    box('Mast', 0, y, 338, w * .64, 3, 24),
    ...[-1,1].flatMap(side=>[
        box('Chassis',side*(w/2-14),l*.375,profile.wheelDiameterMm/2+2,28,l*.25,38.1),
        box('Mast',side*w*.30,y,199,27,3,287),
        box('Carriage',side*w*.30-side*8,y+10,129,11,16,201,true),
        box('Claw',side*w*.19-side*7,l*.50-8,68,34,37,27,true),
        box('Claw',side*w*.19,l*.424,68,21,95,22,true),
      ]),
  ]
}

export type Severity = 'hit' | 'bump' | 'ok'
export const severityLabel: Record<Severity, string> = { hit: 'Unexpected hit', bump: 'Light bump', ok: 'Normal contact' }
/**
 * Sort contacts so real problems stand out:
 * hit  = chassis or mast runs into a wall, goal, loader or toggle at speed, or any very hard contact;
 * ok   = the claw or carriage touching things (that is its job), or a slow resting touch;
 * bump = everything else, e.g. the chassis brushing scoring pieces aside.
 */
/** Robot part names; replays saved before 0.2.0 used Chinese names. */
const legacyParts: Record<string, string> = { '底盘': 'Chassis', '升降桅杆': 'Mast', '升降滑架': 'Carriage', '夹爪': 'Claw' }
export const partName = (part?: string) => part === undefined ? 'Robot' : legacyParts[part] ?? part
export function collisionSeverity(hit: Collision): Severity {
  const fixed = /wall$|^G\d+$|^Loader|^Toggle/.test(hit.with)
  const part = partName(hit.part), mechanism = part === 'Claw' || part === 'Carriage'
  const speed = hit.approachMmps ?? 0, impulse = hit.impulseNs ?? 0
  if (impulse >= 2) return 'hit'
  if (fixed && !mechanism && (speed >= 150 || impulse >= 1)) return 'hit'
  if (mechanism || (speed < 150 && impulse < 0.3)) return 'ok'
  return 'bump'
}

export function fieldFixtures(): Fixture[] {
  const n = halfField, w = wall.thickness, h = wall.height
  return [
    box('West wall', -n-w/2, 0, h/2, w, 2*n+2*w, h),
    box('East wall', n+w/2, 0, h/2, w, 2*n+2*w, h),
    box('South wall', 0, -n-w/2, h/2, 2*n, w, h),
    box('North wall', 0, n+w/2, h/2, 2*n, w, h),
    ...goals.map((g): Fixture => {
      const base = g.height - 82.5
      return { ...g, z: 0, shape: 'shell',
        rings: [[base + 9, g.radius, 18.4], [g.height, 50.7, g.opening/2]] }
    }),
    ...goals.map((g): Fixture => {
      return { ...g, z: 0, shape: 'hull', rings: [[0,g.radius],[g.height - 72, g.radius]] }
    }),
    ...loaders.flatMap((l, i) => {
      const x = l.x - l.side * 27, id = 'Loader ' + (i + 1)
      return [
        box(id, x, l.y, h - 217, 53, 102, 29),
        box(id, x, l.y, h + 60, 75, 108, 17),
        ...[-43, 43].map(dy => box(id, x, l.y + dy, h - 98, 30, 14, 245)),
      ]
    }),
    ...toggles.map(t => box('Toggle ' + (t.i + 1), t.x, t.y, h + 31, t.angle ? 34 : t.length, t.angle ? t.length : 34, 27)),
  ]
}

const pin: Hull = { shape:'hull', pinFlats:true, rings:[[-82.5,17.2],[-66.3,17.8],[-8,29.8],[-3,40.15],[3,40.15],[8,29.8],[66.3,17.8],[82.5,17.2]] }
const cup: Shape[] = [
  { shape:'shell', rings:[[0,29.5,26],[73,35.7,32.7],[82.25,40.1,36.3]] },
  { shape:'shell', rings:[[-82.25,40.1,36.3],[-73,35.7,32.7],[0,29.5,26]] },
  { shape:'hull', rings:[[-2,28.5],[2,28.5]] },
]
export const pieceShapes = (kind: Piece['kind']): Shape[] => kind === 'pin' ? [pin] : cup

export const fieldMaterial = {
  foam: { friction:.74, restitution:.075 },
  rail: { friction:.38, restitution:.075 },
  fixture: { friction:.43, restitution:.12 },
  body: { friction:.38, restitution:.09 },
  mechanism: { friction:.52, restitution:.11 },
  pin: { mass:.08, friction:.36, restitution:.16 },
  cup: { mass:.07, friction:.42, restitution:.13 },
}

// Both the solver and inspection wireframe use the same convex sections in metres.
export function convexSections(shape: Hull | Shell): Float32Array[] {
  const sides=12, step=Math.PI*2/sides
  const vertex=(h:number,r:number,angle:number)=>[r*Math.cos(angle)/1000,h/1000,r*Math.sin(angle)/1000]
  if (shape.shape==='shell') return Array.from({length:sides},(_,i)=>
    Float32Array.from(shape.rings.flatMap(([h,outer,inner])=>
      [(i+.5)*step,(i+1.5)*step].flatMap(a=>[...vertex(h,inner,a),...vertex(h,outer,a)]))))
  return [Float32Array.from(shape.rings.flatMap(([h,r])=>Array.from({length:sides},(_,i)=>{
    const angle=i*step
    const flat=shape.pinFlats&&i%4===0 ? .912 : 1
    return vertex(h,r*flat,angle)
  }).flat()))]
}

export function pieceOrientation(piece: Piece): Rotation {
  if (piece.orientation) return piece.orientation
  const h = -piece.angle * DEG / 2
  const pitch = piece.horizontal ? -Math.PI / 4 : 0
  return { x: Math.sin(pitch) * Math.cos(h), y: Math.cos(pitch) * Math.sin(h), z: -Math.sin(pitch) * Math.sin(h), w: Math.cos(pitch) * Math.cos(h) }
}
