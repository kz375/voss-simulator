import type RAPIER from '@dimforge/rapier3d-compat'
import { DEG, clamp, localToField, midpoint, motors, type MotorSpec, type Pose, type Profile } from './model'
import { goals, halfField, loaders, loaderSpec, loaderTubeBottom, nestedPinOffsetMm, robotAlliance, startingPieces, type Layout, type LoaderAction, type Piece } from './field'
import { overrideRig, type DriveMotor, type Rig } from './rig'
import { chassisHeight, convexSections, createPreloadPin, fieldFixtures, fieldMaterial, intakeGeometry, intakeHeldHeight, loaderTube, pieceOrientation, pieceShapes, robotFixtures, type Collision, type Fixture, type PreloadAlliance, type RuleNote, type Shape } from './collision'

const gravity = 9.81
const impactWindowS = .035
const newContactGapS = .045
const maxLiftTurns = 1.92
const liftClearanceM = .00035
/** v rotated by the unit quaternion q. */
function rotate(q: { x: number; y: number; z: number; w: number }, v: { x: number; y: number; z: number }) {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x)
  return { x: v.x + q.w * tx + q.y * tz - q.z * ty, y: v.y + q.w * ty + q.z * tx - q.x * tz, z: v.z + q.w * tz + q.x * ty - q.y * tx }
}

let ready: Promise<void> | undefined
let engine:typeof RAPIER | undefined
export const preparePhysics = () => ready ??= import('@dimforge/rapier3d-compat').then(async module=>{
  await module.default.init()
  engine=module.default
}).catch(error=>{ready=undefined;throw error})
export type Brake = 'coast' | 'brake' | 'hold'
export type PhysicsMode = 'kinematic' | 'physics'
export type SampleMotor = { turns: number; rpm: number; command: number; mode: string; temp: number; load: number; current: number; watts: number; done: boolean }
export class Motor {
  turns = 0
  zero = 0
  rps = 0
  pct = 100
  torqueLimit = 1
  command = 0
  mode: 'velocity' | 'voltage' | 'stopped' = 'stopped'
  brake: Brake = 'coast'
  target?: number
  deadline = Infinity
  timeoutS = Infinity
  status: 'idle' | 'moving' | 'done' | 'timeout' = 'idle'
  load = 0
  temp = 22
  current = 0
  watts = 0
  constructor(public readonly spec: MotorSpec) {}
  get sign() { return this.spec.reverse ? -1 : 1 }
  get position() { return (this.turns - this.zero) * this.sign }
  get velocity() { return this.rps * this.sign }
  setPosition(turns: number) { this.zero = this.turns - turns * this.sign }
  setVelocity(pct: number) {
    this.pct = clamp(pct, -100, 100)
    if (this.mode === 'velocity') this.command = Math.sign(this.command || 1) * Math.abs(this.pct)
  }
  setMaxTorque(pct: number) { this.torqueLimit = clamp(pct / 100, 0, 1) }
  spin(dir: number, voltage?: number) {
    this.command = voltage === undefined ? dir * this.pct : dir * voltage
    this.mode = voltage === undefined ? 'velocity' : 'voltage'
    this.target = undefined
    this.status = 'moving'
  }
  spinFor(dir: number, turns: number, time: number) {
    this.spin(dir * Math.sign(turns || 1))
    this.target = this.turns + turns * dir * this.sign
    this.deadline = time + this.timeoutS
    if (!turns) this.finish('done')
  }
  finish(status: Motor['status'] = 'idle') {
    this.command = 0
    this.mode = 'stopped'
    this.target = undefined
    this.status = status
  }
  isDone() { return this.target === undefined }
  /** Share of full speed asked for, signed like the command (voltage commands against the nominal 12 V). */
  effort(voltage: number) { return this.mode === 'voltage' ? clamp(this.command, -voltage, voltage) / 12 : this.mode === 'velocity' ? this.command / 100 : 0 }
  /**
   * deadband: share of full voltage lost to friction (voltage commands only): below it the motor does not turn, above
   * it the speed rises from zero. strength: what a sagging battery leaves of a voltage command.
   */
  advance(dt: number, now: number, parameters: { maxRps: number; tau: number; voltage: number; low?: number; high?: number; deadband?: number; strength?: number }) {
    const { maxRps, tau, voltage, low = -Infinity, high = Infinity, deadband = 0, strength = 1 } = parameters
    if (this.target !== undefined && now >= this.deadline - 1e-8) this.finish('timeout')
    let effort = this.effort(voltage)
    if (this.mode === 'voltage') {
      const pushed = Math.abs(effort) * strength
      effort = Math.sign(effort) * (deadband > 0 ? Math.max(0, pushed - deadband) / (1 - deadband) : pushed)
    }
    const powered = this.mode !== 'stopped' && this.torqueLimit > 0
    const target = (powered ? effort * this.sign : 0) * maxRps
    const blend = this.mode === 'stopped' && this.brake !== 'coast' ? Math.min(tau, 0.012) : tau
    const response = powered ? this.torqueLimit : 1
    this.rps += (target - this.rps) * (blend <= 0 ? 1 : -Math.expm1(-dt * response / blend))
    const proposed = this.turns + this.rps * dt
    if (this.target !== undefined && (this.target - this.turns) * (this.target - proposed) <= 0 && this.target >= low && this.target <= high) {
      this.turns = this.target
      this.rps = 0
      this.finish('done')
    } else {
      this.turns = clamp(proposed, low, high)
      if (this.turns !== proposed) this.rps = 0
    }
    this.load = clamp(Math.abs(target - this.rps) / Math.max(maxRps, 0.001), 0, 1)
    this.current = Math.abs(effort) * this.torqueLimit * (0.14 + 1.65 * this.load)
    this.watts = this.current * voltage
    this.temp = clamp(this.temp + dt * (this.watts * 0.031 - (this.temp - 22) * 0.018), 0, 100)
  }
  sample(): SampleMotor {
    return { turns: this.position, rpm: this.velocity * 60, command: this.command, mode: this.mode, temp: this.temp, load: this.load, current: this.current, watts: this.watts, done: this.isDone() }
  }
}

export class Hardware {
  readonly motors = new Map<string, Motor>()
  world?: RAPIER.World
  robot?: RAPIER.RigidBody
  private solid = new Map<number, string>()
  private bodies = new Map<string, RAPIER.RigidBody>()
  /** A piece the intake has just caught: how far it still is from the grip point (mm, robot frame) as the rollers draw it in. */
  private drawIn = new Map<string, { lateral: number; forward: number; up: number }>()
  /** Colliders on the robot for the pieces the intake holds, so a held piece meets goals, walls and pieces. */
  private heldParts = new Map<string, { collider: RAPIER.Collider; fixture: Fixture }[]>()
  private robotParts: { collider: RAPIER.Collider; fixture: Fixture }[] = []
  private forceEvents?: RAPIER.EventQueue
  private partByHandle = new Map<number, Fixture>()
  private opticalLights = new Map<string,number>()
  private lastContact = new Map<string, { last: number; hit: Collision }>()
  pieces: Piece[]
  collisions: Collision[] = []
  pose: Pose
  lift = 0
  private previousLift = 0
  bumper = true
  bumperPressed = false
  calibrationUntil = 0
  inertialZero: number
  inertialBias = 0
  angularDegS = 0
  groundDistanceMm = 0
  intakeReverseAt?: number
  /** Intake motor position (raw turns) when it caught a stack: the rollers stall intakeSeatTurns past it. */
  stackCaughtAt?: number
  lastIntakeDir = 0
  axes: Record<string, number> = { Axis1: 0, Axis3: 0 }
  buttons = new Set<string>()
  /** How far each loader's tube is raised (mm, 0 to loaderSpec.travel), and where it is going. */
  loaderRaise = loaders.map(() => 0)
  private loaderGoal = loaders.map(() => 0)
  private tubes: RAPIER.RigidBody[] = []
  private matchLoads = 0
  private matchTime = -1
  /** Loader and Load Zone rule checks (see loading.ts). */
  ruleNotes: RuleNote[] = []
  /** Digital Out (pneumatics) states by name. */
  digitalOut = new Map<string, boolean>()
  /** Added to the rotation to give the heading ("set heading"). */
  headingOffset = 0
  constructor(readonly profile: Profile, readonly start: Pose, readonly mode: PhysicsMode, readonly layout: Layout, specs = motors, readonly rig: Rig = overrideRig) {
    for (const spec of specs) this.motors.set(spec.name, new Motor(spec))
    for (const m of [...rig.left, ...rig.right]) if (!this.motors.has(m.name)) throw new Error('Drive motor not in the device list · ' + m.name)
    // A generic robot has no lift or bottom switch.
    if (!this.detailed) this.bumper = false
    this.pose = { ...start }
    this.inertialZero = start.heading
    this.pieces = startingPieces(layout)
    if (mode === 'physics') this.makeWorld()
  }
  private colliders(shape: Shape) {
    const R = engine!
    if (shape.shape === 'box') return [R.ColliderDesc.cuboid(shape.width/2000, shape.height/2000, shape.length/2000)]
    if (shape.shape === 'cylinder') return [R.ColliderDesc.cylinder(shape.height/2000, shape.radius/1000)]
    return convexSections(shape).map(vertices => {
      const collider = R.ColliderDesc.convexHull(vertices)
      if (!collider) throw new Error('Invalid collision geometry')
      return collider
    })
  }
  private surface(desc: RAPIER.ColliderDesc, material: { friction: number; restitution: number }) {
    return desc.setFriction(material.friction).setRestitution(material.restitution)
      .setRestitutionCombineRule(engine!.CoefficientCombineRule.Min)
  }
  /** The built-in Override robot, with its lift, intake and bumper modelled. Any other robot is generic. */
  get detailed() { return this.rig.kind === 'override' }
  private makeWorld() {
    const p = this.profile
    if (!engine) throw new Error('Rapier physics engine is not ready')
    const R = engine
    const world = this.world = new R.World({ x: 0, y: -gravity, z: 0 })
    world.createCollider(this.surface(R.ColliderDesc.cuboid(6, .03, 6).setTranslation(0, -.03, 0),fieldMaterial.foam).setCollisionGroups(tilesGroups))
    if (this.layout !== 'relative') {
      this.forceEvents = new R.EventQueue(true)
      world.maxCcdSubsteps = 3
      world.numSolverIterations = 6
      world.integrationParameters.normalizedAllowedLinearError = .00035
      // Contacts are predicted 2 mm ahead. Further than that and a pin or cup (80.3 mm across) in a loader's 86 mm
      // tube, 2.9 mm from its wall, is held up by predicted contacts and sticks in the tube's mouth.
      world.integrationParameters.normalizedPredictionDistance = .002
      for (const f of fieldFixtures()) {
        const material = f.id.endsWith('wall') ? fieldMaterial.rail : fieldMaterial.fixture
        for (const desc of this.colliders(f)) {
          if (f.rotation) desc.setRotation(f.rotation)
          const collider = world.createCollider(this.surface(desc,material).setTranslation(f.x/1000, f.z/1000, -f.y/1000).setCollisionGroups(fieldGroups))
          this.solid.set(collider.handle, f.id)
        }
      }
      for (const piece of this.pieces) this.createPiece(piece)
    }
    const angle = -this.pose.heading * DEG
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(this.pose.x / 1000, chassisHeight / 1000, -this.pose.y / 1000)
      .enabledTranslations(true, false, true).enabledRotations(false, true, false)
      .setCanSleep(false).setCcdEnabled(true)
      .setRotation({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) })
      // A 6 kg robot hardly feels a 75 g pin or cup, but the solver let a piece in the way push it off its line,
      // turn it or prop it up. The robot dominates the pieces: it moves them, they never move it (fixed field
      // structures still stop it). Held pieces are colliders on this body, so they dominate too.
      .setDominanceGroup(1)
    if(this.layout!=='relative'){
      // Keep the measured mass and the original chassis inertia with the open frame.
      const w=p.widthMm/1000,l=p.lengthMm/1000,h=.12,k=p.massKg/12
      desc.setAdditionalMassProperties(p.massKg,{x:0,y:0,z:0},
        {x:k*(l*l+h*h),y:k*(w*w+l*l),z:k*(w*w+h*h)},{x:0,y:0,z:0,w:1})
    }
    this.robot = world.createRigidBody(desc)
    for (const fixture of robotFixtures(p, this.detailed ? this.layout : 'relative')) {
      const base = fixture.id==='Chassis'
      for (const part of this.colliders(fixture)) {
        if (fixture.rotation) part.setRotation(fixture.rotation)
        const shape = this.surface(part,base?fieldMaterial.body:fieldMaterial.mechanism)
          .setTranslation(fixture.x/1000, (fixture.z-chassisHeight)/1000, -fixture.y/1000)
          .setMass(this.layout==='relative'&&base ? p.massKg : 0)
        if (this.forceEvents) shape.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(.1)
        if (this.layout !== 'relative') shape.setCollisionGroups(robotGroups)
        const collider = world.createCollider(shape,this.robot)
        this.robotParts.push({ fixture, collider })
        this.partByHandle.set(collider.handle,fixture)
      }
    }
    // Each loader's tube is a fixed body of its own, moved when the tube is raised or lowered. Made last, so the
    // bodies and colliders above keep the order (and the solver the same results) they had before the tubes.
    if (this.layout !== 'relative') for (const l of loaders) {
      const bottom = loaderTubeBottom(0)
      const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(l.axisX/1000, bottom/1000, -l.y/1000))
      for (const f of loaderTube(l, 0)) for (const desc of this.colliders(f)) {
        if (f.rotation) desc.setRotation(f.rotation)
        // Smooth clear plastic: loads slide down it (the lowest friction of the pair applies).
        const collider = world.createCollider(this.surface(desc,fieldMaterial.tube).setFrictionCombineRule(R.CoefficientCombineRule.Min)
          .setTranslation((f.x - l.axisX)/1000, (f.z - bottom)/1000, -(f.y - l.y)/1000).setCollisionGroups(fieldGroups), body)
        this.solid.set(collider.handle, f.id)
      }
      this.tubes.push(body)
    }
  }
  /**
   * Speed limits. An object pinched between the robot and a wall (or a goal) can be pushed out by the contact solver
   * at several metres per second, and launch the robot with it. Real field objects never move like that, so
   * horizontal speeds are capped: the robot near its own top speed, objects a little above it.
   */
  private speedLimits() {
    const p = this.profile
    const drive = [...this.motors.values()].filter(m => m.spec.resource === 'Drive')
    const top = Math.max(...drive.map(m => m.spec.rpm / 60), 1) * p.physicalMmPerTurn / 1000
    return { robot: top * 1.25, robotYaw: top * 2 / (p.physicalTrackMm / 1000) * 1.5, piece: Math.max(2.2, top * 1.6), pieceSpin: 40 }
  }
  private limitSpeeds(robot = true) {
    if (!this.world) return
    const limit = this.speedLimits()
    const cap = (body: RAPIER.RigidBody, horizontal: number, spin: number) => {
      const v = body.linvel(), speed = Math.hypot(v.x, v.z)
      if (speed > horizontal) body.setLinvel({ x: v.x * horizontal / speed, y: v.y, z: v.z * horizontal / speed }, true)
      const w = body.angvel(), turn = Math.hypot(w.x, w.y, w.z)
      if (turn > spin) body.setAngvel({ x: w.x * spin / turn, y: w.y * spin / turn, z: w.z * spin / turn }, true)
    }
    if (robot && this.robot) cap(this.robot, limit.robot, limit.robotYaw)
    for (const body of this.bodies.values()) if (body.isEnabled()) cap(body, limit.piece, limit.pieceSpin)
  }
  private createPiece(piece: Piece) {
    const world = this.world!
    const R = engine!
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(piece.x/1000, piece.z/1000, -piece.y/1000)
      .setRotation(pieceOrientation(piece)).setLinearDamping(.14).setAngularDamping(.48).setCcdEnabled(true)
    const body = world.createRigidBody(desc)
    const material = fieldMaterial[piece.kind]
    const shapes = pieceShapes(piece.kind).flatMap(shape=>this.colliders(shape))
    for (const shape of shapes) {
      const collider=world.createCollider(this.surface(shape,material).setMass(material.mass/shapes.length),body)
      this.solid.set(collider.handle,piece.id)
    }
    this.bodies.set(piece.id, body)
  }
  loadPreload(alliance: PreloadAlliance) {
    const pin=createPreloadPin(this.profile,this.pose,this.lift,alliance)
    this.createPiece(pin)
    this.bodies.get(pin.id)!.setEnabled(false)
    this.pieces.push(pin)
  }
  /** Index of the loader whose tube a piece stands in, if any. */
  loaderAt(x: number, y: number) {
    const l = loaders.find(l => Math.hypot(x - l.axisX, y - l.y) < loaderSpec.bore / 2 + 6)
    return l?.i
  }
  /**
   * Carry out a loader action: raise or lower the tube, or drop a Match Load in through the top. The piece is let go
   * just above the tube (or above the pieces already standing in it) and falls into place; a pin in a cup goes in
   * nested. Only on a field layout with physics. Returns the new pieces.
   */
  loaderAction(a: LoaderAction): Piece[] {
    const l = loaders[a.loader]
    if (!l || !this.world || this.layout === 'relative') return []
    if (a.action === 'raise' || a.action === 'lower') { this.loaderGoal[l.i] = a.action === 'raise' ? loaderSpec.travel : 0; return [] }
    // Top of whatever already stands in this loader, pieces still falling in included.
    let top = loaderTubeBottom(this.loaderRaise[l.i]) + loaderSpec.tubeLength
    for (const p of this.pieces) if (!p.held && this.loaderAt(p.x, p.y) === l.i) top = Math.max(top, p.z + (p.horizontal ? 41 : 83))
    const pin = a.pin && a.pin !== 'any' ? a.pin : 'yellow', made: Piece[] = []
    const piece = (kind: Piece['kind'], z: number): Piece => {
      const p: Piece = { id: 'm' + ++this.matchLoads, kind, x: l.axisX, y: l.y, z, angle: 0, horizontal: false,
        color: kind === 'pin' ? pin : 'neutral', bottom: kind === 'pin' ? 'yellow' : 'neutral' }
      this.pieces.push(p); this.createPiece(p); made.push(p)
      return p
    }
    if (a.action === 'pin') piece('pin', top + 6 + 82.5)
    else {
      const cup = piece('cup', top + 6 + 82.25)
      if (a.action === 'stack') piece('pin', cup.z + nestedPinOffsetMm).stackOn = cup.id
    }
    return made
  }
  /** Moves the loader tubes toward their goals (raised or lowered) at the speed of a drive team member's lift. */
  private moveLoaders(dt: number) {
    const rate = loaderSpec.travel / loaderSpec.raiseS
    this.tubes.forEach((body, i) => {
      const now = this.loaderRaise[i], goal = this.loaderGoal[i]
      if (now === goal) return
      const next = now + clamp(goal - now, -rate * dt, rate * dt)
      this.loaderRaise[i] = next
      const t = body.translation()
      body.setTranslation({ x: t.x, y: loaderTubeBottom(next) / 1000, z: t.z }, true)
    })
  }
  private recordContacts(time: number, dt: number, velocity: RAPIER.Vector, yawRate: number, liftRate: number) {
    if (time<0 || !this.forceEvents) return
    const world = this.world!
    const touching = new Map<string,{ hit: Collision; total: number; strongest: number }>()
    this.forceEvents.drainContactForceEvents(event=>{
      let a=event.collider1(), b=event.collider2()
      if (!this.partByHandle.has(a)) [a,b]=[b,a]
      const fixture=this.partByHandle.get(a), id=this.solid.get(b)
      if (!fixture || !id) return
      const impulse=event.totalForceMagnitude()*dt
      const existing=touching.get(id)
      if (existing && existing.strongest>=impulse) { existing.total+=impulse; return }
      const hit: Collision={time,with:id,part:fixture.id}
      let bestDistance=Infinity
      world.contactPair(world.getCollider(a),world.getCollider(b),manifold=>{
        const normal=manifold.normal()
        for (let i=0;i<manifold.numSolverContacts();i++) {
          const distance=manifold.solverContactDist(i)
          if (distance>=bestDistance) continue
          const p=manifold.solverContactPoint(i)
          if (!p) continue
          bestDistance=distance
          hit.point={x:p.x*1000,y:-p.z*1000,z:p.y*1000}
          const dx=p.x-this.pose.x/1000, dz=p.z+this.pose.y/1000
          hit.approachMmps=Math.abs((velocity.x+yawRate*dz)*normal.x +
            (fixture.moving?liftRate:0)*normal.y + (velocity.z-yawRate*dx)*normal.z)*1000
        }
      })
      touching.set(id,{hit,total:(existing?.total??0)+impulse,strongest:impulse})
    })
    const after=this.robot!.linvel()
    const momentumChange=this.profile.massKg*Math.hypot(velocity.x-after.x,velocity.z-after.z)
    const totalWeight=[...touching.values()].reduce((sum,sample)=>sum+sample.total,0)
    if(momentumChange<.0001||totalWeight<=0)return
    // CCD may solve a partial time step. Use the actual planar momentum change
    // and use the event magnitudes only to distribute it across simultaneous contacts.
    for (const [id,{hit,total}] of touching) {
      const impulse=momentumChange*total/totalWeight
      if(impulse<.0001)continue
      const active=this.lastContact.get(id)
      if (!active || time-active.last>newContactGapS) {
        if (this.collisions.length>=1000) continue
        hit.impulseNs=impulse
        this.collisions.push(hit)
        this.lastContact.set(id,{last:time,hit})
      } else {
        active.last=time
        if (time-active.hit.time<=impactWindowS+1e-8) active.hit.impulseNs=(active.hit.impulseNs??0)+impulse
      }
    }
  }
  motor(name: string) {
    const motor = this.motors.get(name)
    if (!motor) throw new Error('Virtual device not configured · ' + name)
    return motor
  }
  /** Mean of dir × value over one side's drive motors (0 for a side without motors). */
  private side(list: DriveMotor[], value: (m: Motor) => number) {
    if (!list.length) return 0
    let sum = 0
    for (const d of list) sum += d.dir * value(this.motor(d.name))
    return sum / list.length
  }
  /** Each side's wheel travel in motor turns (forward +). */
  encoderSides() {
    return { left: this.side(this.rig.left, m => m.position * m.sign), right: this.side(this.rig.right, m => m.position * m.sign) }
  }
  private sensorRay(localX: number, localY: number, z: number, headingOffset: number, rangeMm: number) {
    if (!this.world || !this.robot || this.layout === 'relative') return undefined
    const origin = localToField({x:localX,y:localY,heading:headingOffset},this.pose)
    const ray = new engine!.Ray({x:origin.x/1000,y:z/1000,z:-origin.y/1000},
      {x:Math.sin(origin.heading*DEG),y:0,z:-Math.cos(origin.heading*DEG)})
    const hit = this.world.castRay(ray,rangeMm/1000,true,undefined,undefined,undefined,this.robot)
    return hit ? {distanceMm:hit.timeOfImpact*1000,object:this.solid.get(hit.collider.handle)} : undefined
  }
  distanceMm(name: string) {
    // Distance16 is the side sensor; any other distance sensor (Distance12) faces forward. Mounts come from the profile.
    // On a generic robot every distance sensor reads from the front mount.
    const p = this.profile
    const side = this.detailed && name === 'Distance16'
    if (side && !p.sideDistInstalled) return undefined
    const hit = side
      ? this.sensorRay(p.sideDistX,p.sideDistY,p.sideDistZ,p.sideDistHeading,2000)
      : this.sensorRay(p.frontDistX,p.frontDistY,p.frontDistZ,p.frontDistHeading,2000)
    return hit && Math.max(20,hit.distanceMm)
  }
  /** GPS offsets configured in VEXcode (robot frame, mm and degrees). */
  gpsConfig = { x: 0, y: 0, theta: 180 }
  gps() {
    // VEXcode subtracts its configured offset to report the robot center. If the real mount differs, the
    // difference shows up as a position/heading error that turns with the robot.
    const p = this.profile, c = this.gpsConfig
    if (!p.gpsInstalled) return { x: 0, y: 0, heading: 0, quality: 0 }
    const at = localToField({ x: p.gpsX - c.x, y: p.gpsY - c.y, heading: 0 }, this.pose)
    const heading = this.pose.heading + (p.gpsHeading - c.theta)
    return {x:at.x,y:at.y,heading:(heading%360+360)%360,
      quality:this.world && this.layout!=='relative' && Math.max(Math.abs(at.x),Math.abs(at.y))<halfField ? 100 : 0}
  }
  setOpticalLight(name: string, pct: number) { this.opticalLights.set(name,clamp(pct,0,100)) }
  optical(name: string) {
    // Sample around the height of the Toggle face. The sensor's mount and response are estimates.
    const range = 100
    const hit = this.sensorRay(this.profile.opticalX,this.profile.opticalY,this.profile.opticalZ,0,range)
    if (!hit) return {found:false,hue:0,brightness:0}
    const piece = this.pieces.find(p=>p.id===hit.object)
    const color = piece?.color ?? (hit.object==='Toggle 2'?'red':hit.object?.startsWith('Toggle ')?'yellow':'neutral')
    const hue = {red:0,blue:220,yellow:50,neutral:0}[color]
    const brightness = (this.opticalLights.get(name)??0)*(1-hit.distanceMm/range)
    return {found:true,hue,brightness}
  }
  rotation(time: number) { return time < this.calibrationUntil ? 0 : this.pose.heading - this.inertialZero + this.inertialBias }
  heading(time: number) { const rot = this.rotation(time) + this.headingOffset; return (rot % 360 + 360) % 360 }
  calibrate(time: number) { this.calibrationUntil = time + 0.8; this.inertialZero = this.pose.heading; this.inertialBias = 0; this.headingOffset = 0 }
  /** "Set rotation": the rotation reads value from now on; the heading keeps reading what it did. */
  setRotation(value: number, time: number) {
    const heading = this.heading(time), shift = value - this.rotation(time)
    this.inertialZero -= shift
    this.headingOffset += heading - this.heading(time)
  }
  /** "Set heading": the heading reads value from now on; the rotation is unchanged. */
  setHeading(value: number, time: number) { this.headingOffset += value - this.heading(time) }
  stopAll() {
    for (const motor of this.motors.values()) { motor.brake = 'brake'; motor.finish(); motor.rps = 0 }
    this.robot?.setLinvel({ x: 0, y: 0, z: 0 }, true)
    this.robot?.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }
  /**
   * Friction the drive must overcome under voltage commands, as a share of 12 V for each drive motor. Turning in
   * place scrubs the wheels sideways and needs far more than driving straight; a turn that has stopped needs more
   * to start again than one still moving. Left and right turns differ on the real robot.
   */
  private driveFriction(battery: number) {
    const p = this.profile, drive = [...this.rig.left, ...this.rig.right]
    if (!drive.length || drive.some(d => this.motor(d.name).mode !== 'voltage')) return undefined
    const forward = (m: Motor) => m.effort(battery) * m.sign
    const left = this.side(this.rig.left, forward), right = this.side(this.rig.right, forward)
    const most = Math.max(Math.abs(left), Math.abs(right))
    if (most < 1e-6) return undefined
    // 1 when the sides drive against each other (turning in place), 0 when they drive together.
    const spin = left * right < 0 ? Math.min(Math.abs(left), Math.abs(right)) / most : 0
    const v = this.robot?.linvel(), w = this.robot?.angvel()
    const turning = Math.abs(w?.y ?? 0) > 0.2, rolling = Math.hypot(v?.x ?? 0, v?.z ?? 0) > 0.05
    const cw = left > right
    const turn = (cw ? (turning ? p.turnKeepCwPct : p.turnStartCwPct) : (turning ? p.turnKeepCcwPct : p.turnStartCcwPct)) / 100
    const straight = p.driveStartPct / 100 * (rolling ? 0.7 : 1)
    const band = clamp(straight + (turn - straight) * spin, 0, 0.9)
    return new Map(drive.map(d => [d.name, band]))
  }
  private liftBounds(dt: number): [number,number] {
    const world = this.world
    if (!world || this.layout === 'relative') return [0,maxLiftTurns]
    const liftMotors = [this.motor('Motor4'),this.motor('Motor9')]
    if (liftMotors.every(motor => motor.mode === 'stopped' && Math.abs(motor.rps) < 1e-6)) return [0,maxLiftTurns]

    const metersPerTurn = this.profile.liftTravelMmPerTurn / 1000
    const travel = Math.max(this.profile.liftRps,...liftMotors.map(motor => Math.abs(motor.rps))) * dt
    const sweep = (direction: number, available: number) => {
      let distance = Math.min(travel,available) * metersPerTurn
      for (const {collider,fixture} of this.robotParts) {
        if (!fixture.moving || distance <= 0 || collider.collisionGroups() === heldGhostGroups) continue
        // A part resting against the side of a goal or wall slides past it; only something above or below stops it.
        // The sweep is then repeated from 1.5 mm off that side, so a ledge or overhang of the same structure still
        // stops the part. A claw pressed into a goal's side sits about 1.2 mm deep, so one step back leaves it
        // within the 0.35 mm clearance or not depending on hundredths of a millimetre: up to three steps back.
        let origin = collider.translation()
        for (let tries = 0; tries < 4; tries++) {
          const hit = world.castShape(origin,collider.rotation(),{x:0,y:direction,z:0},
            collider.shape,liftClearanceM,distance,false,engine!.QueryFilterFlags.ONLY_FIXED)
          if (!hit) break
          const normal = rotate(collider.rotation(),hit.normal1)
          if (hit.time_of_impact < .0005 && Math.abs(normal.y) < .5 && tries < 3) {
            origin = { x: origin.x - normal.x * .0015, y: origin.y, z: origin.z - normal.z * .0015 }
            continue
          }
          distance = Math.min(distance,hit.time_of_impact)
          break
        }
      }
      return distance >= Math.min(travel,available) * metersPerTurn ? available : distance / metersPerTurn
    }
    // Compound colliders move relative to the chassis. Sweep them before updating that transform.
    return [this.lift-sweep(-1,this.lift),this.lift+sweep(1,maxLiftTurns-this.lift)]
  }
  update(dt: number, now: number, matchTime: number) {
    this.matchTime = matchTime
    const p = this.profile
    const kin = this.mode === 'kinematic'
    const battery = p.batteryVolts
    const strength = 1 - 0.15 * (1 - clamp(p.batteryPct, 0, 100) / 100)
    const friction = kin ? undefined : this.driveFriction(battery)
    const detailed = this.detailed
    const initialLift4 = detailed ? this.motor('Motor4').turns : 0, initialLift9 = detailed ? this.motor('Motor9').turns : 0
    const [liftFloor,liftCeiling] = detailed ? this.liftBounds(dt) : [0, maxLiftTurns]
    for (const [name, motor] of this.motors) {
      let maxRps = motor.spec.rpm / 60, tau = kin ? 0 : 0.045, low = -Infinity, high = Infinity
      if (motor.spec.resource === 'Drive') {
        maxRps *= motor.spec.sign < 0 ? p.leftEfficiency : p.rightEfficiency
        tau = kin ? 0 : p.driveTauS
      }
      if (detailed && (name === 'Motor4' || name === 'Motor9')) {
        // Up (Motor4 forward, Motor9 back) works against the load; down is quicker.
        const raw = Math.sign(motor.command) * motor.sign * (name === 'Motor4' ? 1 : -1)
        maxRps = raw < 0 ? p.liftDownRps : p.liftRps
        const current = motor.turns
        low = current - (name === 'Motor4' ? this.lift-liftFloor : liftCeiling-this.lift)
        high = current + (name === 'Motor4' ? liftCeiling-this.lift : this.lift-liftFloor)
      }
      if (detailed && name === 'Motor3') {
        const dir = Math.sign(motor.command)
        maxRps = dir < 0 ? p.intakeOutRps : p.intakeRps
        if (dir < 0 && this.lastIntakeDir >= 0) this.intakeReverseAt ??= motor.turns
        if (dir > 0 && this.lastIntakeDir <= 0) this.intakeReverseAt = undefined
        if (dir) this.lastIntakeDir = dir
        if (dir <= 0 && this.intakeReverseAt !== undefined) low = this.intakeReverseAt - p.ratchetTurns
        if (this.stackCaughtAt !== undefined) high = Math.max(motor.turns, this.stackCaughtAt + p.intakeSeatTurns)
      }
      motor.advance(dt, now, { maxRps, tau, voltage: battery, low, high, deadband: friction?.get(name), strength })
    }
    if (detailed) {
      this.lift = clamp(this.lift + ((this.motor('Motor4').turns - initialLift4) - (this.motor('Motor9').turns - initialLift9)) / 2, 0, maxLiftTurns)
      const pressed = this.lift <= p.bottomSwitchTurns
      this.bumperPressed = pressed && !this.bumper
      this.bumper = pressed
    }
    const left = this.side(this.rig.left, m => m.rps)
    const right = this.side(this.rig.right, m => m.rps)
    const past = this.pose
    const tireScale = p.physicalMmPerTurn * (kin ? 1 : p.traction)
    const linear = (left + right) * tireScale / 2
    const yawRad = (left - right) * tireScale / (kin ? p.kinematicTrackMm : p.physicalTrackMm) * (kin ? 1 : p.scrubRatio)
    if (this.world && this.robot) {
      const yaw = this.pose.heading * DEG
      const rVel = this.robot.linvel()
      const robotForward = rVel.x * Math.sin(yaw) - rVel.z * Math.cos(yaw)
      const robotLateral = rVel.x * Math.cos(yaw) + rVel.z * Math.sin(yaw)
      const grip = this.layout==='relative'?11:p.traction*gravity
      const forwardDelta = clamp(linear / 1000 - robotForward, -grip * dt, grip * dt)
      const sideDelta = clamp(-robotLateral, -0.95 * dt, 0.95 * dt)
      this.robot.applyImpulse({
        x: p.massKg * (forwardDelta * Math.sin(yaw) + sideDelta * Math.cos(yaw)),
        y: 0,
        z: p.massKg * (-forwardDelta * Math.cos(yaw) + sideDelta * Math.sin(yaw)),
      }, true)
      const inertia = p.massKg * ((p.widthMm / 1000) ** 2 + (p.lengthMm / 1000) ** 2) / 12
      const yawLimit = this.layout==='relative'?48:grip*p.massKg*p.physicalTrackMm/(2000*inertia)
      const yawDelta = clamp(-yawRad - this.robot.angvel().y, -yawLimit * dt, yawLimit * dt)
      this.robot.applyTorqueImpulse({ x: 0, y: inertia * yawDelta, z: 0 }, true)
      const liftRate=(this.lift-this.previousLift)*p.liftTravelMmPerTurn/(1000*dt)
      for (const { collider, fixture } of this.robotParts) {
        if (fixture.moving && this.lift !== this.previousLift) {
          collider.setTranslationWrtParent({ x: fixture.x/1000, y: (fixture.z - chassisHeight + this.lift*p.liftTravelMmPerTurn)/1000, z: -fixture.y/1000 })
        }
      }
      this.previousLift = this.lift
      this.moveLoaders(dt)
      this.limitSpeeds()
      const impactVelocity=this.robot.linvel(), impactYawRate=this.robot.angvel().y
      this.world.timestep = dt
      this.stepWorld()
      this.limitSpeeds()
      const tr = this.robot.translation(), r = this.robot.rotation()
      const wrapped = -Math.atan2(2 * r.w * r.y, 1 - 2 * r.y * r.y) / DEG
      const continuous = past.heading + ((wrapped - past.heading + 180) % 360 + 360) % 360 - 180
      this.pose = { x: tr.x * 1000, y: -tr.z * 1000, heading: continuous }
      this.recordContacts(matchTime,dt,impactVelocity,impactYawRate,liftRate)
      this.updatePieces(dt)
    } else {
      this.pose = midpoint(past, linear * dt, past.heading + yawRad * dt / DEG)
    }
    this.groundDistanceMm += Math.hypot(this.pose.x - past.x, this.pose.y - past.y)
    this.angularDegS = (this.pose.heading - past.heading) / dt
    this.inertialBias += p.inertialDriftDegS * dt
  }
  /**
   * Replay a recorded run: move the robot to the next recorded pose instead of driving its motors.
   * The chassis stays a physics body, so field objects in its way are pushed or picked up as they would be.
   * lift: lift position (turns); intakeTurns: intake motor position (turns, + takes in).
   */
  follow(target: Pose, lift: number, intakeTurns: number, leftTurns: number, rightTurns: number, dt: number, matchTime: number) {
    this.matchTime = matchTime
    const p = this.profile
    const past = this.pose
    // Set each motor so its reported position (as the program sees it) matches the recording.
    const place = (name: string, position: number) => {
      if (!this.motors.has(name)) return
      const m = this.motor(name), turns = position * m.sign + m.zero
      m.rps = dt > 0 ? (turns - m.turns) / dt : 0
      m.turns = turns
    }
    place('Motor3', intakeTurns)
    for (const d of this.rig.left) place(d.name, d.dir * leftTurns * this.motor(d.name).sign)
    for (const d of this.rig.right) place(d.name, d.dir * rightTurns * this.motor(d.name).sign)
    this.lift = clamp(lift, 0, maxLiftTurns)
    this.bumper = this.lift <= p.bottomSwitchTurns
    if (this.world && this.robot && dt > 0) {
      const turn = ((target.heading - past.heading + 180) % 360 + 360) % 360 - 180
      const fall = this.robot.linvel().y
      this.robot.setLinvel({ x: (target.x - past.x) / 1000 / dt, y: fall, z: -(target.y - past.y) / 1000 / dt }, true)
      this.robot.setAngvel({ x: 0, y: -turn * DEG / dt, z: 0 }, true)
      const liftRate = (this.lift - this.previousLift) * p.liftTravelMmPerTurn / (1000 * dt)
      for (const { collider, fixture } of this.robotParts) {
        if (fixture.moving && this.lift !== this.previousLift) {
          collider.setTranslationWrtParent({ x: fixture.x/1000, y: (fixture.z - chassisHeight + this.lift*p.liftTravelMmPerTurn)/1000, z: -fixture.y/1000 })
        }
      }
      this.previousLift = this.lift
      this.moveLoaders(dt)
      const impactVelocity = this.robot.linvel(), impactYawRate = this.robot.angvel().y
      this.world.timestep = dt
      this.stepWorld()
      this.limitSpeeds(false)
      const tr = this.robot.translation(), r = this.robot.rotation()
      const wrapped = -Math.atan2(2 * r.w * r.y, 1 - 2 * r.y * r.y) / DEG
      const continuous = past.heading + ((wrapped - past.heading + 180) % 360 + 360) % 360 - 180
      this.pose = { x: tr.x * 1000, y: -tr.z * 1000, heading: continuous }
      this.recordContacts(matchTime, dt, impactVelocity, impactYawRate, liftRate)
      this.updatePieces(dt)
    } else {
      this.pose = { ...target }
      this.previousLift = this.lift
    }
    this.groundDistanceMm += Math.hypot(this.pose.x - past.x, this.pose.y - past.y)
    this.angularDegS = dt > 0 ? (this.pose.heading - past.heading) / dt : 0
  }
  private updatePieces(dt: number) {
    if(!this.pieces.length)return
    // Only the Override robot's intake takes pieces; a generic robot just pushes them.
    const motor = this.detailed ? this.motor('Motor3') : undefined
    const yaw = this.pose.heading * DEG
    const sin=Math.sin(yaw),cos=Math.cos(yaw)
    const {tipY,gripY,armX,rollerRadius}=intakeGeometry(this.profile)
    const liftMm=this.lift*this.profile.liftTravelMmPerTurn
    const x=this.pose.x+gripY*sin,y=this.pose.y+gripY*cos
    const held=motor&&this.pieces.find(p=>p.held&&!p.stackOn)
    if (!held) this.stackCaughtAt=undefined
    if (held&&motor) {
      const release=motor.rps<-.12
      const velocity=release?this.robot!.linvel():undefined
      const ejection=.48*Math.min(1,Math.abs(motor.rps)/this.profile.intakeRps)
      const members=this.pieces.filter(p=>p.held&&(p===held||p.stackOn===held.id))
      // The rollers pull a caught piece in to the grip point at their surface speed.
      const gap=this.drawIn.get(held.id)
      if(gap&&motor.rps>0){
        const left=Math.hypot(gap.lateral,gap.forward,gap.up),step=motor.rps*2*Math.PI*rollerRadius*dt
        const keep=left>step?1-step/left:0
        gap.lateral*=keep;gap.forward*=keep;gap.up*=keep
        if(!keep)this.drawIn.delete(held.id)
      }
      const off=gap??{lateral:0,forward:0,up:0}
      const px=x+off.lateral*cos+off.forward*sin,py=y-off.lateral*sin+off.forward*cos
      if(release)this.drawIn.delete(held.id)
      for(const piece of members){
        if(!release)this.holdOnRobot(piece,off.lateral,gripY+off.forward,intakeHeldHeight(piece.kind,0)+off.up+(piece===held?0:nestedPinOffsetMm))
        else this.dropFromRobot(piece.id)
        piece.x=px;piece.y=py;piece.z=intakeHeldHeight(held.kind,liftMm)+off.up+(piece===held?0:nestedPinOffsetMm)
        piece.angle=this.pose.heading;piece.horizontal=false;piece.orientation=undefined
        if(!velocity)continue
        piece.held=false
        const body=this.bodies.get(piece.id)!
        body.setTranslation({x:x/1000,y:piece.z/1000,z:-y/1000},true)
        body.setRotation(pieceOrientation(piece),true)
        body.setLinvel({x:velocity.x+ejection*sin,y:0,z:velocity.z-ejection*cos},true)
        body.setAngvel({x:0,y:this.robot!.angvel().y,z:0},true)
        body.setEnabled(true)
      }
    }
    const canGrab=!!motor&&!held&&motor.rps>.2&&dt>0
    let candidate: Piece | undefined, candidateDistance=Infinity
    const nestedDepth=new Map<string,number>()
    for (const piece of this.pieces) {
      if (piece.held) continue
      const b = this.bodies.get(piece.id)!
      const tr = b.translation(), rot = b.rotation()
      piece.orientation = rot
      piece.x = tr.x * 1000; piece.y = -tr.z * 1000; piece.z = tr.y * 1000
      const vertical=Math.abs(1 - 2 * (rot.x ** 2 + rot.z ** 2))
      piece.horizontal = vertical < 0.5
      if (piece.horizontal) piece.angle = Math.atan2(2 * (rot.x * rot.y - rot.w * rot.z), -2 * (rot.y * rot.z + rot.w * rot.x)) / DEG
      if (piece.kind==='pin') {
        // Nested in a goal (game manual): a pin half breaks the plane of the goal's opening, i.e. the pin's lower
        // end is below the goal's top and inside the round opening.
        const end=lowerEnd(piece,pinHalfMm)
        const goal=goals.find(g=>end.z<g.height&&end.z>g.height-pinHalfMm&&Math.hypot(end.x-g.x,end.y-g.y)<goalOpeningMm/2)
        piece.goal=goal?.id
        nestedDepth.set(piece.id,goal?goal.height-end.z:0)
      }
      if (piece.stackOn) {
        // Nested in a cup: the pin's lower end is below the plane of the cup's upper rim, inside the rim.
        const cup=this.pieces.find(p=>p.id===piece.stackOn)
        const rim=cup&&!cup.held?upperEnd(cup,cupHalfMm):undefined
        const end=lowerEnd(piece,pinHalfMm)
        const across=rim&&Math.hypot(end.x-rim.x,end.y-rim.y)
        if (!rim || end.z>=rim.z || end.z<rim.z-cupHalfMm || across!>cupOpeningMm/2) piece.stackOn=undefined
      }
      if(!canGrab)continue
      const height=piece.horizontal?40:82.5
      // In a loader only the opening under the tube is open to a robot: a piece higher up, or the part of the bottom
      // piece inside the tube, is behind the tube wall.
      const inLoader=this.loaderAt(piece.x,piece.y)
      if(inLoader!==undefined){
        const opening=loaderTubeBottom(this.loaderRaise[inLoader])-4
        if(piece.z-height>opening||liftMm+49>opening)continue
      }
      if(piece.z+height<liftMm+49||piece.z-height>liftMm+99)continue
      const dx=piece.x-this.pose.x,dy=piece.y-this.pose.y
      const forward=dx*sin+dy*cos,lateral=dx*cos-dy*sin
      // A piece is caught only when the rollers actually reach it: it touches a roller (within 3 mm of the flex
      // wheel's surface), or it has come into the mouth between them, no more than 8 mm short of the grip point.
      // Nothing is pulled in from further away.
      if(forward<tipY-28)continue
      const reach=rollerRadius+(piece.kind==='pin'?30:36)+3
      const touching=Math.min(Math.hypot(lateral-armX,forward-tipY),Math.hypot(lateral+armX,forward-tipY))<=reach
      const inMouth=forward<=gripY+8&&Math.abs(lateral)<=armX-rollerRadius
      if(!touching&&!inMouth)continue
      const distance=Math.hypot(lateral,forward-gripY)+(piece.stackOn?25:0)
      if(distance<candidateDistance){candidate=piece;candidateDistance=distance}
    }
    // Each goal opening holds one pin half: the deepest pin keeps it.
    for (const g of goals) {
      const inGoal=this.pieces.filter(p=>p.goal===g.id&&!p.held)
      if (inGoal.length<2) continue
      const keep=inGoal.reduce((a,b)=>(nestedDepth.get(b.id)??0)>(nestedDepth.get(a.id)??0)?b:a)
      for (const p of inGoal) if (p!==keep) p.goal=undefined
    }
    if (candidate) {
      const fromLoader=this.loaderAt(candidate.x,candidate.y)
      if(fromLoader!==undefined&&this.matchTime>=0&&loaders[fromLoader].color!==robotAlliance(this.layout,this.start.x))
        this.ruleNotes.push({time:this.matchTime,rule:'SG11',loader:fromLoader,
          text:'The robot took a Match Load from the '+loaders[fromLoader].name+' loader; only a robot of that alliance may remove them'})
      const nested=candidate.kind==='cup'?this.pieces.find(p=>p.stackOn===candidate.id):undefined
      const dx=candidate.x-this.pose.x,dy=candidate.y-this.pose.y
      this.drawIn.set(candidate.id,{lateral:dx*cos-dy*sin,forward:dx*sin+dy*cos-gripY,up:candidate.z-intakeHeldHeight(candidate.kind,liftMm)})
      candidate.stackOn=undefined
      candidate.goal=undefined
      if(nested)this.stackCaughtAt=motor!.turns
      for(const piece of nested?[candidate,nested]:[candidate]){
        piece.held=true
        this.bodies.get(piece.id)!.setEnabled(false)
      }
    }
  }
  /**
   * One physics step, with a guard against solver blow-ups: when a body pinched between the robot and the field
   * is pushed out of a deep overlap, the solver can move the robot or a piece metres in one step. No body here can
   * move that far in 5 ms, so such a step is cut down to what the body could really move (10 mm for the robot,
   * 15 mm for a piece) and the body is stopped there; the overlap then clears over a few steps.
   */
  private stepWorld() {
    const world = this.world!, robot = this.robot!
    const before = new Map<RAPIER.RigidBody, { t: { x: number; y: number; z: number }; r: { x: number; y: number; z: number; w: number } }>()
    before.set(robot, { t: robot.translation(), r: robot.rotation() })
    for (const body of this.bodies.values()) if (body.isEnabled() && !body.isSleeping()) before.set(body, { t: body.translation(), r: body.rotation() })
    world.step(this.forceEvents)
    for (const [body, was] of before) {
      const t = body.translation(), moved = Math.hypot(t.x - was.t.x, t.y - was.t.y, t.z - was.t.z)
      const r = body.rotation(), turned = 2 * Math.acos(Math.min(1, Math.abs(r.x*was.r.x + r.y*was.r.y + r.z*was.r.z + r.w*was.r.w)))
      const limit = body === robot ? .04 : .06
      if (moved <= limit && turned <= (body === robot ? .2 : .8)) continue
      // Keep the direction the solver chose (out of the overlap) but only as far as the body could really go.
      const keep = Math.min(1, (body === robot ? .01 : .015) / Math.max(moved, 1e-9))
      body.setTranslation({ x: was.t.x + (t.x - was.t.x) * keep, y: was.t.y + (t.y - was.t.y) * keep, z: was.t.z + (t.z - was.t.z) * keep }, true)
      if (turned > (body === robot ? .2 : .8)) body.setRotation(was.r, true)
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    }
    // The robot's tilt is locked, but rounding still tilts it by a hair each step. Over 20 s or so it added up
    // until the chassis lay on its side: it stood still and its heading spun (V37 Skills from about 35 s).
    // Keep only its turn about the vertical.
    const q = robot.rotation()
    if (q.x || q.z) {
      const n = Math.hypot(q.y, q.w) || 1
      robot.setRotation({ x: 0, y: q.y / n, z: 0, w: q.w / n }, true)
      robot.setAngvel({ x: 0, y: robot.angvel().y, z: 0 }, true)
    }
  }
  /**
   * Puts a held piece's collision shapes on the robot at its place in the intake (robot frame, height at the bottom
   * of the lift), or moves them there. They ride with the lift like the intake.
   */
  private holdOnRobot(piece: Piece, x: number, y: number, z: number) {
    if (!this.world || !this.robot || this.layout === 'relative') return
    let parts = this.heldParts.get(piece.id)
    if (!parts) {
      parts = []
      for (const shape of pieceShapes(piece.kind)) for (const desc of this.colliders(shape)) {
        const fixture: Fixture = { id: 'Held', x, y, z, moving: true, ...shape } as Fixture
        const d = this.surface(desc, fieldMaterial[piece.kind]).setMass(0).setCollisionGroups(heldGhostGroups)
        if (this.forceEvents) d.setActiveEvents(engine!.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(.1)
        const collider = this.world.createCollider(d, this.robot)
        parts.push({ collider, fixture })
        this.robotParts.push({ collider, fixture })
        this.partByHandle.set(collider.handle, fixture)
      }
      this.heldParts.set(piece.id, parts)
    }
    const liftMm = this.lift * this.profile.liftTravelMmPerTurn
    for (const { collider, fixture } of parts) {
      fixture.x = x; fixture.y = y; fixture.z = z
      collider.setTranslationWrtParent({ x: x/1000, y: (z - chassisHeight + liftMm)/1000, z: -y/1000 })
    }
    // A piece is often caught overlapping a loader, a goal or a wall (taken from a loader's opening, pressed
    // against a goal). Its shapes pass through field structures until they are clear of them, and only then
    // collide with them; switching on contact while overlapping would throw the robot.
    for (const { collider } of parts) {
      if (collider.collisionGroups() === heldGroups) continue
      const overlap = this.world.castShape(collider.translation(), collider.rotation(), { x: 0, y: 1, z: 0 }, collider.shape, 0, 0, true,
        engine!.QueryFilterFlags.ONLY_FIXED, undefined, undefined, undefined, other => other.collisionGroups() === fieldGroups)
      if (!overlap) collider.setCollisionGroups(heldGroups)
    }
  }
  private dropFromRobot(id: string) {
    const parts = this.heldParts.get(id)
    if (!parts || !this.world) return
    for (const { collider } of parts) {
      this.partByHandle.delete(collider.handle)
      this.world.removeCollider(collider, false)
    }
    this.robotParts = this.robotParts.filter(part => !parts.some(p => p.collider === part.collider))
    this.heldParts.delete(id)
  }
  dispose() { this.forceEvents?.free(); this.forceEvents=undefined; this.world?.free(); this.world = undefined; this.robot = undefined }
}

const pinHalfMm=82.5, cupHalfMm=82.25, goalOpeningMm=60.1, cupOpeningMm=71
/** A piece's axis (unit, field frame: x, y, z up) from its body rotation. */
function axisOf(q: { x: number; y: number; z: number; w: number }) {
  const sx=2*(q.x*q.y-q.w*q.z), sy=1-2*(q.x**2+q.z**2), sz=2*(q.y*q.z+q.w*q.x)
  return { x: sx, y: -sz, z: sy }
}
/** The centre of a piece's end that is lowest (or highest), half its length along its axis. */
function lowerEnd(piece: Piece, half: number) { return endOf(piece, half, -1) }
function upperEnd(piece: Piece, half: number) { return endOf(piece, half, 1) }
function endOf(piece: Piece, half: number, side: 1 | -1) {
  const a=piece.orientation?axisOf(piece.orientation):{x:0,y:0,z:1}
  const s=(a.z>=0?1:-1)*side*half
  return { x: piece.x+a.x*s, y: piece.y+a.y*s, z: piece.z+a.z*s }
}

// Collision groups (membership << 16 | filter). A held piece never touches the tiles: the lift's own sweep keeps it
// off them, and a contact there would press on the robot's locked vertical axis.
// The robot's parts never touch the tiles either: its height and tilt are locked and the drive is modelled by
// impulses, so a wheel contact could only press on a locked axis, and a slightly tilted contact normal there
// turned into a huge sideways push (the robot jumped half a metre in one step).
const tilesGroups = (0x0002 << 16) | 0xffef, heldGroups = (0x0004 << 16) | 0xfffd, robotGroups = (0x0010 << 16) | 0xffff
/** Goals, walls, loaders and toggles; a held piece still overlapping one of them ignores them (heldGhostGroups). */
const fieldGroups = (0x0008 << 16) | 0xffff, heldGhostGroups = (0x0004 << 16) | 0xfff5
