import { clamp } from './model'
import type { Brake, Hardware, Motor } from './plant'
import type { DrivetrainSpec } from './rig'

/**
 * VEXcode's Drivetrain (drivetrain / smartdrive) on the simulated robot.
 *
 * Each side is one virtual motor (the side's motors act together). Drive and turn commands set the motors the way
 * VEXcode does: "drive for" and turns without a heading sensor spin both sides for a computed number of turns;
 * with a heading sensor, turns run a proportional loop on the sensor until it is within 1° (VEXcode's default turn
 * threshold and turn constant). Velocities are % of the motors' top speed; rpm is wheel rpm.
 */
export class DrivetrainController {
  driveVelocity = 50
  turnVelocity = 50
  brake: Brake = 'coast'
  timeoutS = Infinity
  /** Active sensor turn: target rotation in degrees and the time it gives up. */
  private turn?: { target: number; deadline: number }
  /** Offsets for "set drive heading / rotation" when the drivetrain has no heading sensor. */
  private rotationOffset = 0
  private headingOffset = 0
  readonly left: Motor
  readonly right: Motor
  constructor(readonly spec: DrivetrainSpec, readonly hw: Hardware) {
    this.left = hw.motor(spec.left)
    this.right = hw.motor(spec.right)
  }
  private get flip() { return this.spec.reversed ? -1 : 1 }
  /** Wheel travel per motor turn, mm. */
  get mmPerMotorTurn() { return Math.PI * this.spec.wheelDiameterMm * this.spec.ratio }
  /** Velocity in % from a value in the given units (pct, or wheel rpm). */
  percent(value: number, units?: string) {
    return units === 'rpm' ? value / (this.spec.rpm * this.spec.ratio) * 100 : value
  }
  /** Rotation (degrees, clockwise +): the heading sensor's, or worked out from the two sides' encoders. */
  rotation(now: number) {
    if (this.spec.sensor) return this.hw.rotation(now)
    const travel = (m: Motor) => m.position * this.mmPerMotorTurn * this.flip
    return (travel(this.left) - travel(this.right)) / this.spec.trackMm * 180 / Math.PI + this.rotationOffset
  }
  heading(now: number) {
    if (this.spec.sensor) return this.hw.heading(now)
    const h = this.rotation(now) + this.headingOffset
    return (h % 360 + 360) % 360
  }
  setRotation(value: number, now: number) {
    if (this.spec.sensor) { this.hw.setRotation(value, now); return }
    this.rotationOffset += value - this.rotation(now)
  }
  setHeading(value: number, now: number) {
    if (this.spec.sensor) { this.hw.setHeading(value, now); return }
    this.headingOffset += value - this.heading(now)
  }
  private both(fn: (m: Motor, side: 1 | -1) => void) { fn(this.left, 1); fn(this.right, -1) }
  setStopping(mode: Brake) { this.brake = mode; this.both(m => { m.brake = mode }) }
  setTimeout(seconds: number) { this.timeoutS = seconds > 0 ? seconds : Infinity; this.both(m => { m.timeoutS = this.timeoutS }) }
  /** Drive forward (1) or reverse (-1) until told otherwise. */
  drive(dir: number) {
    this.turn = undefined
    this.both(m => { m.setVelocity(this.driveVelocity); m.spin(dir * this.flip) })
  }
  /** Turn right (1) or left (-1) until told otherwise. */
  spinTurn(dir: number) {
    this.turn = undefined
    this.both((m, side) => { m.setVelocity(this.turnVelocity); m.spin(dir * side * this.flip) })
  }
  driveFor(dir: number, mm: number, now: number) {
    this.turn = undefined
    const turns = mm / this.mmPerMotorTurn
    this.both(m => { m.setVelocity(this.driveVelocity); m.spinFor(dir * this.flip, turns, now) })
  }
  /** Turn by an angle (degrees, + right). */
  turnFor(degrees: number, now: number) {
    if (this.spec.sensor) { this.turnTo(this.rotation(now) + degrees, now); return }
    this.turn = undefined
    const turns = Math.abs(degrees) / 360 * Math.PI * this.spec.trackMm / this.mmPerMotorTurn
    const dir = Math.sign(degrees) || 1
    this.both((m, side) => { m.setVelocity(this.turnVelocity); m.spinFor(dir * side * this.flip, turns, now) })
  }
  /** Turn until the rotation reads target (degrees). */
  turnTo(target: number, now: number) {
    if (!this.spec.sensor) { this.turnFor(target - this.rotation(now), now); return }
    this.turn = { target, deadline: now + this.timeoutS }
    this.update(now)
  }
  /** Turn to a heading (0–360) the short way round. */
  turnToHeading(heading: number, now: number) {
    const error = ((heading - this.heading(now)) % 360 + 540) % 360 - 180
    this.turnTo(this.rotation(now) + error, now)
  }
  stop() {
    this.turn = undefined
    this.both(m => { m.brake = this.brake; m.finish() })
  }
  /** Runs the sensor turn loop; called every simulation step. */
  update(now: number) {
    const t = this.turn
    if (!t) return
    const error = t.target - this.rotation(now)
    if (Math.abs(error) <= 1 || now >= t.deadline - 1e-9) {
      this.turn = undefined
      this.both(m => { m.brake = this.brake; m.finish(Math.abs(error) <= 1 ? 'done' : 'timeout') })
      return
    }
    // VEXcode's turn constant is 1.0: speed (%) = error (degrees), capped at the turn velocity.
    const speed = clamp(Math.abs(error), 2, Math.max(2, this.turnVelocity))
    const dir = Math.sign(error)
    this.both((m, side) => {
      m.setVelocity(speed)
      if (m.mode !== 'velocity' || Math.sign(m.command) !== dir * side * this.flip || m.target !== undefined) m.spin(dir * side * this.flip)
      // While turning, the motors have no target of their own: done means the turn loop is finished.
      m.target = undefined
    })
  }
  get done() { return !this.turn && this.left.isDone() && this.right.isDone() }
  get moving() { return Boolean(this.turn) || Math.abs(this.left.rps) > 0.01 || Math.abs(this.right.rps) > 0.01 }
  /** Average velocity of the two sides, % (or wheel rpm). */
  velocity(units?: string) {
    const rps = (this.left.velocity + this.right.velocity) / 2 * this.flip
    return units === 'rpm' ? rps * 60 * this.spec.ratio : rps * 60 / this.spec.rpm * 100
  }
  get current() { return (this.left.current + this.right.current) * this.spec.motorsPerSide / 2 }
  get watts() { return (this.left.watts + this.right.watts) * this.spec.motorsPerSide / 2 }
  get temperature() { return (this.left.temp + this.right.temp) / 2 }
}
