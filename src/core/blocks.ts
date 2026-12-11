import { DOMParser } from '@xmldom/xmldom'
import { DEG, motors as v32Motors, registerProgram, type MotorSpec, type RouteGeometry, type RouteSegment } from './model'
import { deviceMotors, isOverrideMotors, rigFor, withResources } from './rig'

export type Scalar = number | string | boolean
export type Block = {
  id: string; type: string; disabled: boolean; field: Record<string, string>; fieldId: Record<string, string>;
  mutation: Record<string, string>; value: Record<string, Block | undefined>;
  statement: Record<string, Block | undefined>; next?: Block
}
export type Procedure = { id: string; name: string; args: string[]; body?: Block }
export type Device = { name: string; port: number[]; type: string; settings: Record<string, string> }
/** A precheck finding. Errors stop the program from running; warnings only say what the simulator leaves out. */
export type Issue = { id: string; type: string; owner: string; reason: string; level?: 'warning' }
/** Only the issues that stop a run. */
export const blocking = (issues: Issue[]) => issues.filter(i => i.level !== 'warning')
export type Program = {
  name: string; hash: string; format: string; version: string; kind: 'blocks' | 'python';
  devices: Device[]; motors: MotorSpec[]; variables: Record<string, string>;
  procedures: Record<string, Procedure>; events: Block[]; route?: Block;
  issues: Issue[]; counts: { active: number; disabled: number; supported: number };
  fingerprints: Record<string, string>;
  /** How many reachable, enabled blocks set each variable (by name). Blocks programs only. */
  assignments?: Record<string, number>;
}
const MAX_IMPORT = 5 * 1024 * 1024
const MAX_BLOCKS = 48000
const known = new Set(`
math_number math_number_string math_positive_number math_whole_number text comment_text argument_reporter_number
procedures_call
v5_variables_variable v5_variables_set_variable
v5_operator_comparison v5_operator_math v5_operator_and_or v5_operator_not v5_operator_function v5_operator_join v5_operator_round
v5_operator_function_atan2
v5_control_break v5_control_forever v5_control_if_then v5_control_if_then_else v5_control_if_elseif_else v5_control_repeat v5_control_repeat_until v5_control_wait
v5_events_when_started v5_events_when_autonomous v5_events_when_driver v5_events_when_broadcasted v5_events_when_bumper
v5_events_when_brain_screen v5_events_broadcast
v5_motion_set_motor_velocity v5_motion_set_motor_stopping v5_motion_set_motor_timeout v5_motion_set_motor_torque v5_motion_spin
v5_motion_spin_at_voltage v5_motion_spin_for v5_motion_stop_motor
v5_sensing_position_of_motor v5_sensing_velocity_of_motor v5_sensing_temperature_of_motor v5_sensing_motor_is_done
v5_sensing_pressing_controller v5_sensing_position_of_controller v5_sensing_pressing_bumper
v5_sensing_calibrate_gyro v5_sensing_rotation_of_gyro v5_sensing_heading_of_gyro v5_sensing_timer_value v5_sensing_battery_level
v5_looks_controller_play_rumble
v5_sensing_distance_object_distance v5_sensing_distance_found_object
v5_sensing_gps_position v5_sensing_gps_heading v5_sensing_gps_signal_quality
v5_sensing_optical_set_light_power v5_sensing_optical_found_object v5_sensing_optical_hue v5_sensing_optical_brightness
v5_other_comment v5_console_print v5_screen_print v5_screen_set_cursor v5_screen_set_font v5_screen_clear_all_rows
v5_motion_spin_to_position v5_motion_set_motor_position v5_sensing_motor_is_spinning v5_sensing_current_of_motor v5_sensing_power_of_motor
v5_sensing_torque_of_motor v5_sensing_efficiency_of_motor
v5_drivetrain_drive v5_drivetrain_drive_for v5_drivetrain_turn v5_drivetrain_turn_for v5_drivetrain_turn_to_heading v5_drivetrain_turn_to_rotation
v5_motion_stop_driving v5_drivetrain_set_drive_velocity v5_drivetrain_set_turn_velocity v5_drivetrain_set_drive_stopping v5_drivetrain_set_drive_timeout
v5_drivetrain_set_drive_heading v5_drivetrain_set_drive_rotation v5_sensing_calibrate_drivetrain
v5_sensing_drive_is_done v5_sensing_drive_is_moving v5_sensing_drive_heading v5_sensing_drive_rotation v5_sensing_drive_velocity
v5_sensing_drive_current v5_sensing_drive_power v5_sensing_drive_torque v5_sensing_drive_efficiency v5_sensing_drive_temperature
v5_control_wait_until v5_control_while v5_control_stop_project v5_events_broadcast_and_wait
v5_events_when_controller_button v5_events_when_controller_axis v5_events_when_timer
v5_sensing_reset_timer v5_sensing_battery_voltage v5_sensing_battery_current v5_sensing_set_digital_out
v5_sensing_set_gyro_heading v5_sensing_set_gyro_rotation v5_sensing_inertial_gyrorate v5_sensing_inertial_orientation v5_sensing_inertial_acceleration
v5_sensing_controller_is_enabled v5_sensing_optical_set_light v5_sensing_optical_detect
v5_operator_random v5_operator_remainder v5_operator_length v5_operator_contains v5_operator_convert v5_operator_range
v5_variables_change_variable v5_variables_boolean_variable v5_variables_set_boolean_variable`.trim().split(/\s+/))
/** Blocks with nothing to simulate (screens, sounds, lights): skipped, with a warning. */
export const ignoredBlocks = new Set(`
v5_console_next_row v5_console_clear v5_console_set_print_precision v5_console_set_font_color
v5_screen_cursor_next_row v5_screen_clear_row v5_screen_set_print_precision v5_screen_set_pen_width v5_screen_set_pen_color
v5_screen_set_fill_color v5_screen_draw_pixel v5_screen_draw_line v5_screen_draw_rectangle v5_screen_draw_circle
v5_controller_print v5_controller_set_cursor v5_controller_cursor_next_row v5_controller_set_print_precision v5_controller_clear_all_rows v5_controller_clear_row
v5_sounds_play_sound v5_looks_set_led v5_sensing_optical_set_mode v5_sensing_gps_calibrate v5_sensing_gps_set_location
v5_sensing_rotation_set_position v5_sensing_set_shaft_encoder_position v5_sensing_snapshot v5_sensing_set_vision_object_index
v5_sensing_aivision_snapshot v5_sensing_aivision_set_vision_object_index`.trim().split(/\s+/))
/** Readings the simulator does not model: they report a fixed value (0, false or the first option), with a warning. */
export const fixedReporters: Record<string, number | boolean | string> = {
  v5_sensing_pressing_limit: false, v5_sensing_digital_in_signal: false, v5_sensing_rotation_angle: 0, v5_sensing_rotation_position: 0,
  v5_sensing_rotation_velocity: 0, v5_sensing_position_of_shaft_encoder: 0, v5_sensing_velocity_of_shaft_encoder: 0,
  v5_sensing_reflectivity_of: 0, v5_sensing_brightness_of: 0, v5_sensing_angle_of: 0, v5_sensing_acceleration_of: 0,
  v5_sensing_object_in_front: false, v5_sensing_distance_from: 0, v5_sensing_object_count: 0, v5_sensing_object_exists: false,
  v5_sensing_vision_object: 0, v5_sensing_aivision_object_count: 0, v5_sensing_aivision_object_exists: false,
  v5_sensing_aivision_game_element_is: false, v5_sensing_aivision_detected_apriltag_is: false, v5_sensing_aivision_object: 0,
  v5_sensing_distance_object_velocity: 0, v5_sensing_distance_object_size: 'small', v5_sensing_optical_gesture_detected: false,
  v5_sensing_optical_brightness_virtual: 0, v5_sensing_gps_acceleration: 0, v5_sensing_gps_gyro_rate: 0, v5_sensing_gps_orientation: 0,
  v5_sensing_screen_pressed: false, v5_sensing_screen_position: 0, v5_sensing_cursor_column: 1, v5_sensing_cursor_row: 1,
  v5_sensing_controller_cursor_column: 1, v5_sensing_controller_cursor_row: 1,
}
/** Event hats that never fire in the simulator. */
const silentEvents = new Set(['v5_events_when_limit', 'v5_events_when_brain_screen', 'v5_events_when_gps_heading_changed',
  'v5_event_optical_detect_object', 'v5_event_optical_detect_gesture', 'v5_events_object_sensor_object_changed'])
const drivetrainBlock = (type: string) => type.startsWith('v5_drivetrain_') || type === 'v5_motion_stop_driving' || type.startsWith('v5_sensing_drive_') || type === 'v5_sensing_calibrate_drivetrain'
const children = (el: Element) => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1)
const element = (el: Element, name: string) => children(el).find(n => n.localName === name)
const attributes = (el?: Element) => Object.fromEntries(Array.from(el?.attributes ?? []).map(a => [a.name, a.value]))
const attr = (el: Element, key: string) => el.getAttribute(key) ?? ''
function list(value = '[]'): string[] {
  const items: unknown = JSON.parse(value)
  if (!Array.isArray(items) || items.length > 64 || items.some(x => typeof x !== 'string')) throw new Error('Invalid My Block arguments')
  return items
}
export const procedureIds = (b: Block) => list(b.mutation.argumentids)
export const blockLabel = (b: Block) => (b.mutation.proccode ?? b.type).split(' %')[0]

export async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
}
export async function parseBlocks(bytes: Uint8Array<ArrayBuffer>, name = 'program.v5blocks'): Promise<Program> {
  if (bytes.byteLength > MAX_IMPORT || !bytes.byteLength) throw new Error('File is empty or larger than 5 MiB')
  const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!raw || typeof raw !== 'object') throw new Error('Invalid VEXcode project JSON')
  const obj = raw as Record<string, unknown>
  if (obj.mode !== 'Blocks' || obj.platform !== 'V5' || typeof obj.workspace !== 'string' ||
      !Array.isArray(obj.robotConfig) || obj.robotConfig.length > 80 || !/^2\.\d+\.\d+$/.test(String(obj.fileFormat))) {
    throw new Error('Needs a VEXcode V5 Blocks 2.x project')
  }
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(obj.workspace)) throw new Error('XML with a DTD or custom entities is not accepted')
  const xml = new DOMParser({ onError: (level, message) => { if (level !== 'warning') throw new Error(message) } }).parseFromString(obj.workspace, 'application/xml')
  const root = xml.documentElement as unknown as Element
  if (!root || root.localName !== 'xml') throw new Error('Invalid Blockly workspace XML')
  const devices: Device[] = obj.robotConfig.map((item: Record<string, unknown>) => {
    if (!item || typeof item.name !== 'string' || !Array.isArray(item.port) || typeof item.deviceType !== 'string' || item.port.some(p => !Number.isInteger(p) || p < 1 || p > 21)) {
      throw new Error('Invalid device configuration')
    }
    const setting = item.setting && typeof item.setting === 'object' ? item.setting : {}
    return { name: item.name, port: item.port as number[], type: item.deviceType, settings: Object.fromEntries(Object.entries(setting).map(([key, val]) => [key, String(val)])) }
  })
  const sensorTypes = { DISTANCE:'Distance', GPS:'GPS', OPTICAL:'Optical' } as const
  const taken = new Set(devices.map(d => d.name))
  const rawSpecs: MotorSpec[] = devices.flatMap(d => deviceMotors(d, taken)).map(spec => {
    const original = devices.some(d => d.name === spec.name && d.type === 'Motor') ? v32Motors.find(m => m.name === spec.name) : undefined
    return original ? { ...spec, resource: original.resource, sign: original.sign } : spec
  })
  const overrideRobot = isOverrideMotors(rawSpecs)
  const motorSpecs = overrideRobot ? rawSpecs : withResources(rawSpecs, rigFor({ motors: rawSpecs, devices }))
  if (new Set(motorSpecs.map(m => m.name)).size !== motorSpecs.length ||
      new Set(motorSpecs.map(m => m.port)).size !== motorSpecs.length) throw new Error('Duplicate motor name or port')
  const variables = Object.fromEntries(children(element(root, 'variables') ?? root).filter(e => e.localName === 'variable').map(e => [attr(e, 'id'), e.textContent ?? '']))
  const procedures: Record<string, Procedure> = Object.create(null)
  const fingerprints: Record<string, string> = Object.create(null)
  const events: Block[] = []
  const issues: Issue[] = []
  const counts = { active: 0, disabled: 0, supported: 0 }
  const assignments: Record<string, number> = Object.create(null)
  let decoded = 0
  const input = (el: Element) => element(el, 'block') ?? element(el, 'shadow')
  function decode(el: Element, inherited = false, depth = 0): Block {
    if (++decoded > MAX_BLOCKS || depth > 320) throw new Error('Blockly workspace is too large to run')
    const id = attr(el, 'id') || '@' + decoded
    const b: Block = {
      id, type: attr(el, 'type'), disabled: inherited || attr(el, 'disabled') === 'true',
      field: Object.create(null), fieldId: Object.create(null), mutation: {}, value: Object.create(null), statement: Object.create(null),
    }
    for (const child of children(el)) {
      const name = attr(child, 'name')
      switch (child.localName) {
        case 'field': b.field[name] = child.textContent ?? ''; b.fieldId[name] = attr(child, 'id'); break
        case 'mutation': b.mutation = attributes(child); break
        case 'value':
        case 'statement': {
          const value = input(child)
          if (value) (child.localName === 'value' ? b.value : b.statement)[name] = decode(value, b.disabled, depth + 1)
          break
        }
        case 'next': {
          const n = input(child)
          if (n) b.next = decode(n, inherited, depth + 1)
        }
      }
    }
    fingerprints[id] = JSON.stringify([b.type, b.disabled, b.field, b.mutation, Object.values(b.value).map(x => x?.id), Object.values(b.statement).map(x => x?.id), b.next?.id])
    return b
  }

  for (const el of children(root).filter(e => e.localName === 'block')) {
    const type = attr(el, 'type')
    if (type === 'procedures_definition') {
      if (attr(el, 'disabled') === 'true') continue
      const section = element(el, 'statement')
      const proto = section && input(section)
      const mutation = attributes(proto && element(proto, 'mutation'))
      const id = mutation.proceduredefid
      if (!id || Object.hasOwn(procedures, id)) throw new Error('Missing or duplicate My Block definition')
      const next = element(el, 'next')
      const first = next && input(next)
      procedures[id] = { id, name: mutation.proccode, args: list(mutation.argumentids), body: first && decode(first) }
    } else if (type.startsWith('v5_events_when_')) {
      events.push(decode(el))
    } else if (silentEvents.has(type) && attr(el, 'disabled') !== 'true') {
      issues.push({ id: attr(el, 'id'), type, owner: type, reason: 'This event never fires in the simulator', level: 'warning' })
    }
  }
  // Detached stacks are present in V32's workspace but are never launched by VEXcode.
  const longest = (type: string) => events.filter(e => !e.disabled && e.type === type)
    .sort((a, b) => routeWeight(b.next, !overrideRobot) - routeWeight(a.next, !overrideRobot))[0]
  // A generic program without an Autonomous event (not written for competition) runs its "when started" stack.
  const autonomous = longest('v5_events_when_autonomous')
  const route = autonomous ?? (overrideRobot ? undefined : longest('v5_events_when_started'))
  if (!autonomous && route) issues.push({ id: route.id, type: 'entrypoint', owner: name, level: 'warning',
    reason: 'No Autonomous event: the “when started” stack runs as the autonomous route' })
  const seen = new Set<Block>(), visited = new Set<string>()
  const hasDrivetrain = devices.some(d => d.type === 'Drivetrain')
  const isDevice = (name: string, ...types: string[]) => devices.some(d => d.name === name && types.includes(d.type))
  function visit(node: Block | undefined, owner: string) {
    for (let b = node; b; b = b.next) {
      if (seen.has(b)) return
      seen.add(b)
      if (b.disabled) { counts.disabled++; continue }
      counts.active++
      if (b.type === 'v5_variables_set_variable') assignments[b.field.VARIABLE] = (assignments[b.field.VARIABLE] ?? 0) + 1
      let reason = '', warning = ''
      if (!known.has(b.type)) {
        if (ignoredBlocks.has(b.type)) warning = 'Skipped: nothing to simulate'
        else if (Object.hasOwn(fixedReporters, b.type)) warning = 'Not modelled: reads ' + JSON.stringify(fixedReporters[b.type])
        else if (silentEvents.has(b.type)) warning = 'This event never fires in the simulator'
        else reason = 'Block type not supported yet'
      }
      if (b.type === 'procedures_call') {
        const id = b.mutation.proceduredefid
        if (!procedures[id]) reason = 'My Block definition not found'
        else if (!visited.has(id)) { visited.add(id); visit(procedures[id].body, procedures[id].name) }
        list(b.mutation.argumentids)
      }
      if (b.field.MOTOR && !motorSpecs.some(m => m.name === b!.field.MOTOR)) reason = 'Motor is not in the device list'
      if (drivetrainBlock(b.type) && !hasDrivetrain) reason = 'Needs a Drivetrain in the device list'
      if (b.field.UNITS && !['mm','in','pct','rpm','rev','deg','dps','Nm','InLb'].includes(b.field.UNITS)) reason = 'Unit not supported'
      if ((b.type === 'v5_sensing_distance_object_distance' || b.type === 'v5_sensing_gps_position') && !['mm','in'].includes(b.field.UNITS)) reason = 'Unit not supported'
      if (b.type === 'v5_sensing_gps_position' && !['X','Y'].includes(b.field.POSITION)) reason = 'GPS axis not supported'
      for (const [field,type] of Object.entries(sensorTypes)) {
        if (b.type.startsWith('v5_sensing_'+field.toLowerCase()+'_') &&
            !devices.some(d=>d.name===b!.field[field] && d.type===type)) reason = 'Sensor is not in the device list · ' + type
      }
      if (b.field.DIRECTION && !['fwd', 'rev'].includes(b.field.DIRECTION)) reason = 'Direction not supported'
      if (b.field.TURNDIRECTION && !['left', 'right'].includes(b.field.TURNDIRECTION)) reason = 'Direction not supported'
      if (b.field.GYRO && !isDevice(b.field.GYRO, 'Inertial', 'Gyro')) reason = 'Inertial sensor is not in the device list'
      if (b.field.INERTIAL && !isDevice(b.field.INERTIAL, 'Inertial')) reason = 'Inertial sensor is not in the device list'
      if (b.field.DIGITALOUT && !isDevice(b.field.DIGITALOUT, 'DigitalOut')) reason = 'Digital Out is not in the device list'
      if (b.field.BUMPER) {
        if (!isDevice(b.field.BUMPER, 'Bumper')) reason = 'Bumper is not in the device list'
        else if (!(overrideRobot && b.field.BUMPER === 'LiftBumper')) warning = 'Not modelled: this bumper never reads pressed'
      }
      if (/^v5_variables_.*array/.test(b.type)) reason = 'Lists are not supported yet'
      if (!reason && warning) issues.push({ id: b.id, type: b.type, owner, reason: warning, level: 'warning' })
      if (reason) issues.push({ id: b.id, type: b.type, owner, reason })
      else if (!warning) counts.supported++
      for (const child of [...Object.values(b.statement), ...Object.values(b.value)]) visit(child, owner)
    }
  }
  for (const e of events) visit(e, e.type)
  if (!route) issues.push({ id: '', type: 'entrypoint', owner: name, reason: 'No enabled Autonomous entry' })
  const hash = await sha256(bytes)
  registerProgram(hash, route && (overrideRobot ? deriveRoute(route, procedures) : deriveGenericRoute(route, procedures)), overrideRobot)
  return { name, hash, format: String(obj.fileFormat), version: String(obj.appVersion ?? ''), kind: 'blocks', devices, motors: motorSpecs, variables, procedures, events, route, issues, counts, fingerprints, assignments }
}
/** Constant value of a block input, or NaN when it depends on runtime state. */
function literal(b?: Block): number {
  if (!b) return NaN
  if (b.type.startsWith('math_')) return Number(b.field.NUM)
  if (b.type === 'v5_operator_math') {
    const a = literal(b.value.NUM1), z = literal(b.value.NUM2)
    return ({ '+': a + z, '-': a - z, '*': a * z, '/': a / z } as Record<string, number>)[b.field.MATH] ?? NaN
  }
  return NaN
}
const short = (n: number) => Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '?'
/**
 * Planned route read straight from the Autonomous blocks, one entry per step in routeSteps().
 * Each step is [label, drive distance mm, turn deg]; ArcPath groups keep their segments.
 */
export function deriveRoute(route: Block, procedures: Record<string, Procedure>): RouteGeometry {
  type Step = { names: string[]; distance: number; turn: number; arc?: RouteSegment[] }
  const steps: Step[] = []
  let current: Step | undefined, group = false, arc: RouteSegment[] | undefined
  const num = (v: number) => Number.isFinite(v) ? v : 0
  for (let b = route.next; b; b = b.next) {
    if (b.disabled || b.type !== 'procedures_call' || !procedures[b.mutation.proceduredefid]) continue
    const name = blockLabel(b)
    const args = procedureIds(b).map(id => literal(b!.value[id]))
    if (name === 'AndStart') { current = { names: [], distance: 0, turn: 0 }; steps.push(current); group = true; continue }
    if (name === 'AndEnd') { group = false; current = undefined; continue }
    if (!group) { current = { names: [], distance: 0, turn: 0 }; steps.push(current) }
    const step = current!
    const ft = num(args[0]) * 304.8 + num(args[1])
    switch (name) {
      case 'ArcPathBegin': arc = []; step.arc = arc; step.names.push('ArcPath'); break
      case 'ArcPathLine': case 'ArcPathLineSide': arc?.push({ lengthMm: ft, turnDeg: 0, pct: num(args[2]) }); step.distance += ft; break
      case 'ArcPathCurve': {
        const radiusMm = num(args[1]) * 25.4, turnDeg = num(args[0]), lengthMm = Math.abs(radiusMm * turnDeg * DEG)
        arc?.push({ lengthMm, turnDeg, radiusMm, pct: num(args[2]) }); step.distance += lengthMm; step.turn += turnDeg; break
      }
      case 'ArcPathRun': arc = undefined; break
      case 'PIDDrive': case 'DriveAndPick': case 'SideDrive': step.distance += ft; step.names.push(name + '(' + args.map(short).join(', ') + ')'); break
      case 'TurnPID': step.turn += num(args[0]); step.names.push('TurnPID(' + short(args[0]) + ')'); break
      default: step.names.push(name + (args.length ? '(' + args.map(short).join(', ') + ')' : ''))
    }
  }
  const arcs: Record<number, RouteSegment[]> = {}
  steps.forEach((s, i) => { if (s.arc?.length) arcs[i] = s.arc })
  const first = Object.keys(arcs).map(Number)[0] ?? -1
  return {
    steps: steps.map(s => [s.names.join(' + ') || '—', Math.round(s.distance * 1e6) / 1e6, s.turn]),
    arcStep: first, arcSegments: first >= 0 ? arcs[first] : [], arcs,
  }
}
/** How much of a route an Autonomous stack holds: My Block calls, and on a generic robot any other block a little. */
function routeWeight(b: Block | undefined, generic: boolean) {
  let count = 0
  for (; b; b = b.next) if (!b.disabled) count += b.type === 'procedures_call' ? 1 : generic && b.type !== 'v5_other_comment' ? 1e-3 : 0
  return count
}
/** Short readable name of a block in the Autonomous route, for the timeline. */
export function stepLabel(b: Block): string {
  if (b.type === 'procedures_call') return blockLabel(b)
  const n = (key: string) => { const v = literal(b.value[key]); return Number.isFinite(v) ? short(v) : '?' }
  switch (b.type) {
    case 'v5_drivetrain_drive_for': return 'Drive ' + (b.field.DIRECTION === 'rev' ? '−' : '') + n('AMOUNT') + ' ' + (b.field.UNITS ?? 'mm')
    case 'v5_drivetrain_turn_for': return 'Turn ' + b.field.TURNDIRECTION + ' ' + n('AMOUNT') + '°'
    case 'v5_drivetrain_turn_to_heading': return 'Turn to ' + n('HEADING') + '°'
    case 'v5_drivetrain_turn_to_rotation': return 'Turn to rotation ' + n('HEADING') + '°'
    case 'v5_drivetrain_drive': return 'Drive ' + (b.field.DIRECTION === 'rev' ? 'reverse' : 'forward')
    case 'v5_drivetrain_turn': return 'Turn ' + b.field.TURNDIRECTION
    case 'v5_motion_stop_driving': return 'Stop driving'
    case 'v5_control_wait': return 'Wait ' + n('DURATION') + ' s'
    case 'v5_motion_spin_for': return b.field.MOTOR + ' ' + (b.field.DIRECTION === 'rev' ? '−' : '') + n('AMOUNT') + ' ' + (b.field.UNITS ?? '')
    case 'v5_motion_spin_to_position': return b.field.MOTOR + ' to ' + n('AMOUNT') + ' ' + (b.field.UNITS ?? '')
    case 'v5_motion_spin': return b.field.MOTOR + ' spin'
    case 'v5_motion_stop_motor': return b.field.MOTOR + ' stop'
    case 'v5_sensing_set_digital_out': return b.field.DIGITALOUT + ' ' + b.field.STATE
  }
  return b.type.replace(/^v5_/, '').replace(/_/g, ' ')
}
/** Route blocks that only set something up: not steps of their own on a generic robot. */
const setupOnly = (type: string) => /^v5_(drivetrain_set_|motion_set_|variables_|other_comment|console_|screen_|controller_|sensing_reset_timer|sensing_set_gyro|sensing_calibrate)/.test(type)
/**
 * Planned route of a generic robot, from the Drivetrain blocks at the top level of the Autonomous route: one entry per
 * step in routeSteps(). Turns to a heading are planned from the heading the route has reached (start heading 0).
 */
export function deriveGenericRoute(route: Block, procedures: Record<string, Procedure>): RouteGeometry {
  void procedures
  const steps: (string | number)[][] = []
  let heading = 0, rotation = 0
  for (let b = route.next; b; b = b.next) {
    if (b.disabled) continue
    const v = (key: string) => literal(b!.value[key])
    if (b.type === 'v5_drivetrain_set_drive_heading' && Number.isFinite(v('HEADING'))) { heading = v('HEADING'); continue }
    if (b.type === 'v5_drivetrain_set_drive_rotation' && Number.isFinite(v('HEADING'))) { rotation = v('HEADING'); continue }
    if (setupOnly(b.type)) continue
    let distance = 0, turn = 0
    if (b.type === 'v5_drivetrain_drive_for') distance = (b.field.DIRECTION === 'rev' ? -1 : 1) * (Number.isFinite(v('AMOUNT')) ? v('AMOUNT') : 0) * (b.field.UNITS === 'in' ? 25.4 : 1)
    if (b.type === 'v5_drivetrain_turn_for' && Number.isFinite(v('AMOUNT'))) turn = (b.field.TURNDIRECTION === 'left' ? -1 : 1) * v('AMOUNT')
    if (b.type === 'v5_drivetrain_turn_to_heading' && Number.isFinite(v('HEADING'))) turn = ((v('HEADING') - heading) % 360 + 540) % 360 - 180
    if (b.type === 'v5_drivetrain_turn_to_rotation' && Number.isFinite(v('HEADING'))) turn = v('HEADING') - rotation
    heading = ((heading + turn) % 360 + 360) % 360; rotation += turn
    steps.push([stepLabel(b), Math.round(distance * 1e6) / 1e6, turn])
  }
  return { steps, arcStep: -1, arcSegments: [], arcs: {} }
}
export function routeSteps(program: Program) {
  const map = new Map<string, { step: number; end: boolean; label: string }>()
  let step = 0
  if (!isOverrideMotors(program.motors)) {
    // Generic robot: every block at the top level of the route is a step, apart from settings.
    for (let b = program.route?.next; b; b = b.next) {
      if (b.disabled || setupOnly(b.type)) continue
      map.set(b.id, { step: ++step, label: stepLabel(b), end: true })
    }
    return map
  }
  let group = false
  let label = ''
  for (let b = program.route?.next; b; b = b.next) {
    if (b.disabled || b.type !== 'procedures_call') continue
    const name = blockLabel(b)
    if (name === 'AndStart') {
      group = true; step++; label = 'AND'
    } else if (!group) {
      step++; label = name
    }
    map.set(b.id, { step, label, end: !group || name === 'AndEnd' })
    if (name === 'AndEnd') group = false
  }
  return map
}
export function diffPrograms(a: Program, b: Program) {
  const left = Object.keys(a.fingerprints), right = Object.keys(b.fingerprints)
  return {
    added: right.filter(id => !Object.hasOwn(a.fingerprints, id)).length,
    removed: left.filter(id => !Object.hasOwn(b.fingerprints, id)).length,
    changed: right.filter(id => Object.hasOwn(a.fingerprints, id) && a.fingerprints[id] !== b.fingerprints[id]).length,
    devicesChanged: JSON.stringify(a.devices) !== JSON.stringify(b.devices),
    proceduresAdded: Object.keys(b.procedures).filter(id => !Object.hasOwn(a.procedures, id)).map(id => b.procedures[id].name),
    proceduresRemoved: Object.keys(a.procedures).filter(id => !Object.hasOwn(b.procedures, id)).map(id => a.procedures[id].name),
  }
}
