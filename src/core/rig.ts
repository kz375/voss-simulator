import type { Device, Program } from './blocks'
import { clamp, defaultProfile, motors as overrideMotors, type MotorSpec, type Profile } from './model'

/**
 * The robot's wiring: which motors drive the wheels, and how the program's devices map onto the simulated robot.
 *
 * Two kinds of robot:
 * - 'override': the built-in Override robot (V32/V36/V37 and later exports with the same motor names). Its lift,
 *   intake, bumper switch and preload are modelled in detail, exactly as before.
 * - 'generic': any other robot. The drive comes from a VEXcode Drivetrain, or from motors the user marks as left or
 *   right drive; every other motor and piston just runs (by time) without touching game pieces.
 */
export type RobotKind = 'override' | 'generic'
/** A drive motor and which way its raw turns move the wheels: +1 when positive turns drive the robot forward. */
export type DriveMotor = { name: string; dir: 1 | -1 }
export type Role = 'left' | 'right' | 'mechanism' | 'unused'
/** The user's choices for motors that are not part of a VEXcode Drivetrain, by device name. */
export type Wiring = Record<string, { role: Role; flip?: boolean }>
export type DrivetrainSpec = {
  /** Device name in VEXcode (usually "Drivetrain"). */
  name: string
  /** Virtual motors that stand for each side's motors. */
  left: string; right: string
  motorsPerSide: number
  rpm: number
  wheelDiameterMm: number
  /** Wheel turns per motor turn (VEXcode gear ratio input:output). */
  ratio: number
  trackMm: number
  wheelbaseMm: number
  /** Heading sensor configured with the Drivetrain, if any. */
  sensor?: 'inertial' | 'gyro' | 'gps'
  /** "Drivetrain direction: reverse" in VEXcode. */
  reversed: boolean
}
export type ControllerDrive = 'none' | 'tank' | 'left' | 'right' | 'split'
export type ControllerSpec = {
  name: string
  drive: ControllerDrive
  /** Buttons that run a motor while held: [forward button, reverse button]. */
  bindings: { forward: string; reverse: string; motor: string; invert: boolean }[]
}
export type Rig = {
  kind: RobotKind
  left: DriveMotor[]
  right: DriveMotor[]
  drivetrain?: DrivetrainSpec
  controller?: ControllerSpec
  /** Pneumatic outputs (3-wire Digital Out) by name. */
  pneumatics: string[]
}

const required = overrideMotors.filter(m => m.resource !== 'Aux').map(m => m.name)
/** True when the program has every motor of the built-in Override robot. */
export const isOverrideMotors = (specs: MotorSpec[]) => required.every(name => specs.some(m => m.name === name))

/** The Override robot's wiring (the motors' mechanical signs from the V32 data sheet). */
export const overrideRig: Rig = {
  kind: 'override',
  left: overrideMotors.filter(m => m.resource === 'Drive' && m.sign < 0).map(m => ({ name: m.name, dir: -1 })),
  right: overrideMotors.filter(m => m.resource === 'Drive' && m.sign > 0).map(m => ({ name: m.name, dir: 1 })),
  pneumatics: [],
}

const inches = (value: number, unit?: string) => unit === 'in' ? value * 25.4 : value
/** "wheel4in", "wheel3_25in", "200mm" → mm. */
export function wheelDiameter(setting: string | undefined) {
  const match = /([\d_.]+)\s*(in|mm)/i.exec(setting ?? '')
  if (!match) return 101.6
  const value = Number(match[1].replace('_', '.'))
  return Number.isFinite(value) && value > 0 ? inches(value, match[2].toLowerCase()) : 101.6
}
/** "36:60" (input:output teeth) → wheel turns per motor turn. */
export function gearRatio(setting: string | undefined) {
  const match = /^\s*([\d.]+)\s*:\s*([\d.]+)\s*$/.exec(setting ?? '')
  if (!match) return 1
  const input = Number(match[1]), output = Number(match[2])
  return input > 0 && output > 0 ? input / output : 1
}
const cartridge: Record<string, number> = { ratio6_1: 600, ratio18_1: 200, ratio36_1: 100 }
export const cartridgeRpm = (gear?: string) => cartridge[gear ?? ''] ?? 200

/** Virtual motor names for a Drivetrain's two sides, kept clear of the program's own names. */
function sideNames(taken: Set<string>) {
  let left = 'LeftDriveSmart', right = 'RightDriveSmart', n = 2
  while (taken.has(left) || taken.has(right)) { left = 'LeftDriveSmart' + n; right = 'RightDriveSmart' + n; n++ }
  return { left, right }
}

/** A VEXcode Drivetrain device: ports are the left motors, the right motors, then the heading sensor (if any). */
export function drivetrainSpec(device: Device, taken: Set<string>): DrivetrainSpec {
  const s = device.settings
  const sensor = (['inertial', 'gyro', 'gps'] as const).find(k => k === s.gyroType)
  const motorPorts = sensor && device.port.length % 2 === 1 ? device.port.length - 1 : device.port.length
  const motorsPerSide = Math.max(1, Math.floor(motorPorts / 2))
  const names = sideNames(taken)
  const track = inches(Number(s.width) || 295, s.unit)
  const wheelbase = inches(Number(s.wheelbase) || 40, s.wheelbaseUnit)
  return {
    name: device.name, ...names, motorsPerSide, rpm: cartridgeRpm(s.gear),
    wheelDiameterMm: wheelDiameter(s.wheelSize), ratio: gearRatio(s.gearRatio),
    trackMm: clamp(track, 100, 1000), wheelbaseMm: clamp(wheelbase, 0, 1000), sensor, reversed: s.direction === 'rev',
  }
}

/** Motor specs for one robotConfig device (a motor group or a Drivetrain becomes one virtual motor per side). */
export function deviceMotors(device: Device, taken: Set<string>): MotorSpec[] {
  const s = device.settings
  if (device.type === 'Motor' || device.type === 'MotorGroup') {
    if (!device.port.length) throw new Error('Motor without a port · ' + device.name)
    if (!cartridge[s.gear]) throw new Error('Invalid gear cartridge · ' + device.name)
    return [{ name: device.name, port: device.port[0], rpm: cartridge[s.gear], reverse: s.reversed === 'true', resource: 'Aux', sign: 1 }]
  }
  if (device.type === 'Drivetrain') {
    const d = drivetrainSpec(device, taken)
    const port = (i: number) => device.port[i] ?? 0
    return [
      { name: d.left, port: port(0), rpm: d.rpm, reverse: false, resource: 'Drive', sign: -1 },
      { name: d.right, port: port(d.motorsPerSide), rpm: d.rpm, reverse: false, resource: 'Drive', sign: 1 },
    ]
  }
  return []
}

/**
 * First guess for a motor's role from its name: "LeftFront", "left_motor", "LF", "L1", "lBack" are left drive;
 * the same with right/R; anything else is a mechanism. Short prefixes are matched case-sensitively, so "Lift" or
 * "Roller" are not taken for drive motors.
 */
export function guessRole(name: string): Role {
  const side = (word: RegExp, upper: string, lower: string) =>
    word.test(name) || new RegExp('^[' + upper + lower + '](F|B|M|T|f|b|m|t)?([_\\d\\s-]|$)').test(name) ||
    new RegExp('^' + lower + '[A-Z]').test(name) || new RegExp('[_\\s-][' + upper + lower + ']\\d*$').test(name)
  if (side(/left/i, 'L', 'l') && !/right/i.test(name)) return 'left'
  if (side(/right/i, 'R', 'r')) return 'right'
  return 'mechanism'
}

const controllerDrive = (value?: string): ControllerDrive => {
  const v = (value ?? '').toLowerCase()
  if (!v || v === 'none') return 'none'
  if (v.includes('tank')) return 'tank'
  if (v.includes('split')) return 'split'
  if (v.includes('right')) return 'right'
  return 'left'
}
function controllerSpec(device: Device | undefined): ControllerSpec | undefined {
  if (!device) return undefined
  const s = device.settings
  const pairs: [string, string, string][] = [['left', 'ButtonL1', 'ButtonL2'], ['right', 'ButtonR1', 'ButtonR2'], ['upDown', 'ButtonUp', 'ButtonDown'], ['xB', 'ButtonX', 'ButtonB']]
  return {
    name: device.name, drive: controllerDrive(s.drive),
    bindings: pairs.filter(([key]) => s[key]).map(([key, forward, reverse]) => ({ forward, reverse, motor: s[key], invert: s[key + 'Dir'] === 'true' })),
  }
}

/**
 * The rig for a program. Programs with the Override robot's motors use its detailed model. Any other program gets a
 * generic rig: its Drivetrain if it has one, otherwise the motors marked (or guessed) as left and right drive.
 */
export function rigFor(program: Pick<Program, 'motors' | 'devices'>, wiring: Wiring = {}): Rig {
  const pneumatics = program.devices.filter(d => d.type === 'DigitalOut').map(d => d.name)
  const controller = controllerSpec(program.devices.find(d => d.type === 'Controller' && d.settings.id !== 'partner') ?? program.devices.find(d => d.type === 'Controller'))
  if (isOverrideMotors(program.motors)) return { ...overrideRig, controller, pneumatics }
  const taken = new Set(program.devices.map(d => d.name))
  const drivetrainDevice = program.devices.find(d => d.type === 'Drivetrain')
  if (drivetrainDevice) {
    const drivetrain = drivetrainSpec(drivetrainDevice, taken)
    const dir = drivetrain.reversed ? -1 : 1
    return { kind: 'generic', drivetrain, left: [{ name: drivetrain.left, dir }], right: [{ name: drivetrain.right, dir }], controller, pneumatics }
  }
  const left: DriveMotor[] = [], right: DriveMotor[] = []
  for (const m of program.motors) {
    const choice = wiring[m.name] ?? { role: guessRole(m.name) }
    const dir = ((m.reverse ? -1 : 1) * (choice.flip ? -1 : 1)) as 1 | -1
    if (choice.role === 'left') left.push({ name: m.name, dir })
    if (choice.role === 'right') right.push({ name: m.name, dir })
  }
  return { kind: 'generic', left, right, controller, pneumatics }
}

/** Motor specs with the rig's drive motors marked as Drive (left sign -1, right +1), the rest as Aux. */
export function withResources(specs: MotorSpec[], rig: Rig): MotorSpec[] {
  if (rig.kind === 'override') return specs
  return specs.map(m => {
    if (rig.left.some(d => d.name === m.name)) return { ...m, resource: 'Drive', sign: -1 }
    if (rig.right.some(d => d.name === m.name)) return { ...m, resource: 'Drive', sign: 1 }
    return { ...m, resource: m.resource === 'Drive' ? 'Aux' : m.resource, sign: 1 }
  })
}

/** Checks a rig against a program's motors; a stale rig (another program's) is replaced by the program's own. */
export function checkedRig(program: Pick<Program, 'motors' | 'devices'>, rig: Rig | undefined): Rig {
  if (!rig) return rigFor(program)
  const names = new Set(program.motors.map(m => m.name))
  const fits = [...rig.left, ...rig.right].every(m => names.has(m.name)) && (rig.kind === 'override') === isOverrideMotors(program.motors)
  return fits ? rig : rigFor(program)
}

/**
 * A starting profile for a generic robot, from the program's Drivetrain when it has one. Sizes are 18 in or less;
 * response and friction are typical values, to be tuned against the real robot.
 */
export function genericProfile(program?: Pick<Program, 'name' | 'motors' | 'devices'>): Profile {
  const rig = program ? rigFor(program) : undefined
  const d = rig?.drivetrain
  const wheel = d?.wheelDiameterMm ?? 101.6, ratio = d?.ratio ?? 1
  const track = d?.trackMm ?? 295
  const width = clamp(Math.round(track + 70), 250, 457), length = clamp(Math.round(Math.max(381, (d?.wheelbaseMm ?? 0) + 120)), 250, 457)
  const hasGps = program?.devices.some(dev => dev.type === 'GPS') ? 1 : 0
  const gps = program?.devices.find(dev => dev.type === 'GPS')?.settings
  const name = ((program?.name ?? 'Robot').replace(/\.(v5blocks|py)$/i, '').slice(0, 60) + ' robot').slice(0, 80)
  return {
    ...defaultProfile,
    name,
    lengthMm: length, widthMm: width, massKg: 6,
    physicalTrackMm: Math.min(track, width), wheelbaseMm: Math.min(d?.wheelbaseMm && d.wheelbaseMm > 60 ? d.wheelbaseMm : Math.round(length * .7), length),
    wheelDiameterMm: Math.round(wheel * 100) / 100, wheelRatio: Math.round(ratio * 10000) / 10000,
    physicalMmPerTurn: Math.round(Math.PI * wheel * ratio * 100) / 100, kinematicTrackMm: Math.min(track, width),
    driveTauS: 0.08, scrubRatio: 0.85, traction: 0.95, leftEfficiency: 1, rightEfficiency: 1,
    turnStartCwPct: 6, turnStartCcwPct: 6, turnKeepCwPct: 4, turnKeepCcwPct: 4, driveStartPct: 2,
    frontDistX: 0, frontDistY: Math.round(length / 2), frontDistZ: 100, frontDistHeading: 0,
    sideDistX: Math.round(width / 2), sideDistY: 0, sideDistZ: 100, sideDistHeading: 90,
    opticalX: 0, opticalY: Math.round(length / 2), opticalZ: 80,
    gpsX: Number(gps?.xOffset) || 0, gpsY: Number(gps?.yOffset) || 0, gpsHeading: Number(gps?.thetaOffset) || 180,
    gpsInstalled: hasGps, sideDistInstalled: 1,
  }
}
