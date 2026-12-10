import { blockLabel, procedureIds, type Block, type Program, type Scalar } from './blocks'
import { DEG, clamp } from './model'
import type { Brake, Hardware } from './plant'
import { perform } from './reference'

export type Stage = 'boot' | 'auto' | 'driver' | 'stopped'
export type Log = { time: number; tag: string; target: Scalar; error: Scalar; duration: number; code: number; blockId: string; taskId: number; step: number }
export type Task = { id: number; parent?: number; name: string; blockId: string; rootId: string; stage: Stage; start: number; end?: number; state: 'active' | 'done' | 'cancelled' | 'error'; resource?: string; detail?: string }
type Running = { record: Task; addr: Map<string, Scalar>; iterator: Generator<Yield, void>; wake: number; stack: string[]; step: number }
type Yield = { s: number } | { waitUntil: () => boolean }
type Env = Map<string, Scalar>
const LOOP_S = 0.005
const tag = (v: Scalar) => ['?', 'DR', 'TN', 'AR', 'LF', 'IN', 'AND', 'WT'][Number(v)] ?? String(v)
export const codeDescription: Record<string, Record<number, string>> = {
  DR: {1:'In place',[-1]:'Timeout',[-5]:'Stalled or stage change',[-6]:'Sides out of sync or reversed',[-7]:'Driver took over'},
  TN: {1:'In place',[-1]:'Timeout',[-2]:'Inertial not ready',[-3]:'Loop timing fault',[-5]:'Stage change'},
  AR: {1:'In place',[-1]:'Timeout',[-6]:'Stalled or out of sync',[-7]:'Driver took over',[-8]:'Correction turn failed'},
  LF: {2:'In place',[-2]:'Safety check or not reached',[-4]:'Invalid level',[-6]:'Taken over or cancelled'},
  IN: {2:'Done',[-2]:'Did not reach turns',[-3]:'Not configured',[-4]:'Turns out of range',[-6]:'Busy or taken over'},
  AND: {2:'Group done',[-9]:'Group failed'}, WT: {3:'Distance wait done'},
}
export function numeric(value: Scalar) {
  if (typeof value === 'string' && !value.trim()) throw new Error('Expected a number, got empty text')
  const n = Number(value)
  if (!Number.isFinite(n)) throw new Error('Expected a finite number, got ' + String(value).slice(0, 120))
  return n
}
const text = (x: Scalar) => typeof x === 'boolean' ? (x ? 'True' : 'False') : String(x)
const bool = (x: Scalar) => Boolean(x)
const safe = (x: Scalar) => {
  if (typeof x === 'string' && x.length > 65536) throw new Error('Text too long')
  if (typeof x === 'number' && !Number.isFinite(x)) throw new Error('Math produced a non-finite value')
  return x
}
class BreakSignal {}
class ContinueSignal {}
class ReturnSignal {}
const variableKey = (b: Block, field: string) => b.fieldId[field] || b.field[field]
const loops = new Set(['v5_control_repeat', 'v5_control_forever', 'v5_control_repeat_until'])
const MAX_CONSOLE = 20000
// VEXcode reports battery capacity in percent. Map the plant's pack voltage onto a simple linear curve.
export const batteryPercent = (volts: number) => Math.round(clamp((volts - 10.5) / (12 - 10.5) * 100, 0, 100))

export class Runtime {
  vars = new Map<string, Scalar>()
  names = new Map<string, string>()
  tasks: Task[] = []
  logs: Log[] = []
  messages: { time: number; text: string }[] = []
  /** Every v5_console_print line in order, for telemetry export (#R / #S / #O). */
  console: { time: number; text: string }[] = []
  resources = new Map<string, number>()
  stage: Stage = 'boot'
  time = 0
  autoTime = -1
  fatal = ''
  breakpoints = new Set<string>()
  pauseRequested = false
  currentBlock = ''
  currentProcedure = ''
  currentStep = 0
  steps = new Map<number, { start: number; end?: number; cancelled?: boolean }>()
  completed = false
  private running = new Map<number, Running>()
  private nextTaskId = 1
  private ops = 0
  private autoMain?: number
  private stepInfo: ReturnType<typeof import('./blocks').routeSteps>
  private pending = new Map<number, Yield>()
  private physicsFault = false
  private previousBumper = false
  constructor(
    readonly program: Program, readonly hw: Hardware,
    stepInfo: Runtime['stepInfo'],
    readonly experiments: { crazy?: boolean; overrides?: Record<string, number>; trace?: boolean } = {},
  ) {
    this.stepInfo = stepInfo
    for (const [key, name] of Object.entries(program.variables)) {
      this.vars.set(key, 0); this.names.set(name, key)
    }
  }
  get(name: string) { const key = this.names.get(name) ?? name; return this.vars.get(key) ?? 0 }
  set(name: string, n: Scalar) { this.vars.set(this.names.get(name) ?? name, n) }
  get active() { return [...this.running.values()].map(r => r.record) }
  private spend() { if (++this.ops > 26000) throw new Error('Block budget for one scheduler tick used up (infinite loop without a wait?)') }
  private startEvent(e: Block, parent?: Running) {
    if (e.disabled || !e.next) return undefined
    if (this.running.size >= 48 || this.tasks.length >= 2500) throw new Error('Too many event threads')
    const id = this.nextTaskId++
    const topic = e.field.BROADCAST_OPTION
    const name = topic ?? e.type.replace('v5_events_when_', '')
    const record: Task = {
      id, name, rootId: e.id, blockId: e.id, parent: parent?.record.id, stage: this.stage, start: this.autoTime, state: 'active',
      resource: e.field.RESOURCE ?? (topic?.toLowerCase().includes('drive') ? 'Drive' : topic?.toLowerCase().includes('lift') ? 'Lift' : topic?.toLowerCase().includes('intake') ? 'Intake' : undefined),
    }
    const task: Running = { record, iterator: undefined as never, addr: new Map(), wake: this.time, stack: [], step: parent?.step ?? 0 }
    task.iterator = this.sequence(e.next, task, task.addr, true)
    this.running.set(id, task)
    this.tasks.push(record)
    return id
  }
  boot() {
    for (const e of this.program.events.filter(e => e.type === 'v5_events_when_started')) this.startEvent(e)
  }
  startStage(stage: 'auto' | 'driver', now: number) {
    this.time = now
    this.autoTime = 0
    if (this.stage !== 'boot') this.cancel('Competition stage change', false)
    this.stage = stage
    this.completed = false
    if (stage === 'auto') {
      // Initialization-only Autonomous event runs before the route event at the same simulated instant.
      for (const e of this.program.events.filter(e => e.type === 'v5_events_when_autonomous' && e !== this.program.route)) this.startEvent(e)
      if (this.program.route) this.autoMain = this.startEvent(this.program.route)
    } else for (const e of this.program.events.filter(e => e.type === 'v5_events_when_driver')) this.startEvent(e)
  }
  cancel(reason: string, all = true) {
    for (const run of this.running.values()) {
      if (!all && run.record.stage === 'boot') continue
      this.finish(run, 'cancelled', reason)
    }
    for (const time of this.steps.values()) if (time.end === undefined) { time.end = this.autoTime; time.cancelled = true }
    this.resources.clear()
    this.hw.stopAll()
    this.set('stageIsAuto', 0)
    this.stage = 'stopped'
  }
  private finish(t: Running, status: Task['state'], detail?: string) {
    t.record.state = status
    t.record.detail = detail
    t.record.end = this.autoTime
    this.running.delete(t.record.id)
    this.pending.delete(t.record.id)
    for (const [motor, id] of this.resources) if (t.record.id === id) this.resources.delete(motor)
    if (t.record.id === this.autoMain && status === 'done') this.completed = true
  }
  tick(time: number, relative: number) {
    this.time = time; this.autoTime = relative; this.ops = 0; this.pauseRequested = false
    if (this.stage === 'stopped') return
    try {
      if (this.hw.bumper && !this.previousBumper) {
        for (const event of this.program.events.filter(e => e.type === 'v5_events_when_bumper' && e.field.EVENTTYPE === 'pressed')) this.startEvent(event)
      }
      this.previousBumper = this.hw.bumper
      for (const t of this.running.values()) {
        if (t.wake > time + 1e-8) continue
        const pending = this.pending.get(t.record.id)
        if (pending && 'waitUntil' in pending && !pending.waitUntil()) continue
        this.pending.delete(t.record.id)
        const gen = t.iterator.next()
        if (gen.done) this.finish(t, 'done')
        else {
          this.pending.set(t.record.id, gen.value)
          t.wake = 's' in gen.value ? time + gen.value.s : time
        }
        if (this.pauseRequested) break
      }
    } catch (error) {
      this.fatal = error instanceof Error ? error.message : String(error)
      this.physicsFault = true
      this.cancel(this.fatal)
    }
  }
  get errored() { return this.physicsFault }
  private *sequence(first: Block | undefined, task: Running, env: Env, root = false): Generator<Yield, void> {
    for (let b = first; b; b = b.next) {
      if (b.disabled) continue
      this.spend()
      task.record.blockId = b.id
      const onRoute = root && task.record.id === this.autoMain
      const step = onRoute ? this.stepInfo.get(b.id) : undefined
      if (step) {
        task.step = step.step
        this.currentStep = step.step
        if (!this.steps.has(step.step)) this.steps.set(step.step, { start: this.autoTime })
      }
      if (task.record.stage === 'auto' && (task.record.id === this.autoMain || task.record.resource)) {
        this.currentBlock = b.id
        this.currentProcedure = task.stack.at(-1) ?? task.record.name
      }
      if (this.breakpoints.has(b.id)) {
        this.pauseRequested = true
        yield { s: 0 }
      }
      yield* this.statement(b, task, env)
      if (step?.end) this.steps.get(step.step)!.end = this.autoTime
    }
  }
  private eval(b: Block | undefined, env: Env): Scalar {
    this.spend()
    if (!b || b.disabled) return 0
    const f = b.field
    const v = (name: string) => this.eval(b.value[name], env)
    const number = (name: string) => numeric(v(name))
    switch (b.type) {
      case 'py_literal':
        return f.kind === 'number' ? numeric(f.value) : f.kind === 'bool' ? f.value === 'True' : f.value
      case 'py_variable': {
        const scope = f.local === 'true' ? env : this.vars
        if (!scope.has(f.name)) throw new Error('Python variable not defined · ' + f.name)
        return scope.get(f.name)!
      }
      case 'py_unary': {
        const value = v('value')
        if (f.op === 'not') return !bool(value)
        if (f.op === '+') return numeric(value)
        if (f.op === '-') return -numeric(value)
        break
      }
      case 'py_binary': {
        const left = v('left')
        if (f.op === 'and') return left && v('right')
        if (f.op === 'or') return left || v('right')
        return this.pythonBinary(f.op, left, v('right'))
      }
      case 'py_builtin': {
        const params = Object.keys(b.value).map(k => v(k))
        const fn = f.name
        if (fn === 'str') return text(params[0] ?? '')
        if (fn === 'len' && typeof params[0] === 'string') return [...params[0]].length
        const args = params.map(numeric)
        const [a, z = 0] = args
        const functions: Record<string, (...values:number[])=>number> = {
          abs:Math.abs, min:Math.min, max:Math.max, int:Math.trunc, float:x=>x,
          'math.sqrt':Math.sqrt, 'math.sin':Math.sin, 'math.cos':Math.cos,
          'math.floor':Math.floor, 'math.ceil':Math.ceil, 'math.atan2':Math.atan2,
          'math.radians':x=>x*DEG, 'math.degrees':x=>x/DEG,
        }
        if (fn === 'round') {
          const scale=10**clamp(Math.trunc(z),-12,12), value=a*scale, lower=Math.floor(value)
          return (value-lower===.5 && lower%2===0 ? lower : Math.round(value))/scale
        }
        if (Object.hasOwn(functions,fn)) return safe(functions[fn](...args))
        break
      }
      case 'py_sensor': {
        const scale = f.units === 'TURNS' ? 1 / 360 : 1
        switch (f.kind) {
          case 'rotation': return this.hw.rotation(this.time) * scale
          case 'heading': return this.hw.heading(this.time) * scale
          case 'gyro_rate': return this.hw.angularDegS
          case 'timer': return this.time * (f.units === 'MSEC' || !f.units ? 1000 : 1)
          case 'is_calibrating': return this.time < this.hw.calibrationUntil
        }
        break
      }
      case 'math_number':
      case 'math_number_string':
      case 'math_positive_number':
      case 'math_whole_number': return numeric(f.NUM || 0)
      case 'text': return f.TEXT ?? ''
      case 'comment_text': return f.comment ?? ''
      case 'argument_reporter_number': {
        if (!env.has(b.mutation.argumentid)) throw new Error('Argument not bound · ' + f.VALUE)
        return env.get(b.mutation.argumentid)!
      }
      case 'v5_variables_variable': return this.vars.get(variableKey(b, 'VARIABLE')) ?? 0
      case 'v5_operator_comparison': {
        const left = v('NUM1'), right = v('NUM2')
        switch (f.COMPARISON) {
          case '==': return left === right || (typeof left !== 'string' && typeof right !== 'string' && Number(left) === Number(right))
          case '!=': return left !== right
          case '<': return left < right
          case '>': return left > right
          case '<=': return left <= right
          case '>=': return left >= right
        }
        break
      }
      case 'v5_operator_math': {
        const a = number('NUM1'), z = number('NUM2')
        switch (f.MATH) {
          case '+': return safe(a + z)
          case '-': return safe(a - z)
          case '*': return safe(a * z)
          case '/': return safe(a / z)
          case '%': return safe(a % z)
          case '**': return safe(a ** z)
        }
        break
      }
      case 'v5_operator_and_or': {
        const left = bool(v('OPERAND1'))
        return f.CHECK === 'and' ? left && bool(v('OPERAND2')) : f.CHECK === 'or' ? left || bool(v('OPERAND2')) : (() => { throw new Error('Unsupported boolean operation') })()
      }
      case 'v5_operator_not': return !bool(v('OPERAND'))
      case 'v5_operator_join': return safe(text(v('STRING1')) + text(v('STRING2')))
      case 'v5_operator_round': {
        const decimals = clamp(Math.trunc(number('DECIMAL')), -12, 12)
        const scale = 10 ** decimals
        const value = number('NUM') * scale
        const floor = Math.floor(value)
        return (value - floor === 0.5 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(value)) / scale
      }
      case 'v5_operator_function': {
        const n = number('NUM')
        const op = { abs: Math.abs, sin: (x: number) => Math.sin(x * DEG), cos: (x: number) => Math.cos(x * DEG), floor: Math.floor, sqrt: Math.sqrt }[f.OPERATOR]
        if (op) return safe(op(n))
        break
      }
      case 'v5_sensing_timer_value': return this.time
      case 'v5_sensing_rotation_of_gyro': return this.hw.rotation(this.time)
      case 'v5_sensing_heading_of_gyro': return this.hw.heading(this.time)
      case 'v5_sensing_battery_level': return Math.round(Math.min(batteryPercent(this.hw.profile.batteryVolts), this.hw.profile.batteryPct))
      case 'v5_operator_function_atan2': return safe(Math.atan2(number('Y'), number('X')) / DEG)
      case 'v5_sensing_pressing_bumper': return this.hw.bumper
      case 'v5_sensing_pressing_controller': return this.hw.buttons.has(f.BUTTON)
      case 'v5_sensing_position_of_controller': return this.hw.axes[f.AXIS] ?? 0
      case 'v5_sensing_position_of_motor': return this.hw.motor(f.MOTOR).position * (f.UNITS === 'deg' ? 360 : 1)
      case 'v5_sensing_velocity_of_motor': {
        const m = this.hw.motor(f.MOTOR)
        return m.velocity * (f.UNITS === 'rpm' ? 60 : f.UNITS === 'dps' ? 360 : 6000 / m.spec.rpm)
      }
      case 'v5_sensing_temperature_of_motor': return this.hw.motor(f.MOTOR).temp
      case 'v5_sensing_motor_is_done': return this.hw.motor(f.MOTOR).isDone()
      case 'v5_sensing_distance_found_object': return this.hw.distanceMm(f.DISTANCE)!==undefined
      case 'v5_sensing_distance_object_distance': return (this.hw.distanceMm(f.DISTANCE)??9999)/(f.UNITS==='in'?25.4:1)
      case 'v5_sensing_gps_position': return this.hw.gps()[f.POSITION==='X'?'x':'y']/(f.UNITS==='in'?25.4:1)
      case 'v5_sensing_gps_heading': return this.hw.gps().heading
      case 'v5_sensing_gps_signal_quality': return this.hw.gps().quality
      case 'v5_sensing_optical_found_object': return this.hw.optical(f.OPTICAL).found
      case 'v5_sensing_optical_hue': return this.hw.optical(f.OPTICAL).hue
      case 'v5_sensing_optical_brightness': return this.hw.optical(f.OPTICAL).brightness
    }
    throw new Error('Unsupported expression · ' + b.type + ' · ' + b.id)
  }
  private pythonBinary(op:string, left:Scalar, right:Scalar):Scalar {
    if (op === '+' && typeof left === 'string' && typeof right === 'string') return safe(left+right)
    if (op === '==') return left===right || (typeof left!=='string' && typeof right!=='string' && Number(left)===Number(right))
    if (op === '!=') return !this.pythonBinary('==',left,right)
    if (op === '<') return left<right
    if (op === '>') return left>right
    if (op === '<=') return left<=right
    if (op === '>=') return left>=right
    const a=numeric(left), z=numeric(right)
    switch(op){
      case '+':return safe(a+z)
      case '-':return safe(a-z)
      case '*':return safe(a*z)
      case '/':return safe(a/z)
      case '//':return safe(Math.floor(a/z))
      case '%':return safe(a-Math.floor(a/z)*z)
      case '**':return safe(a**z)
      default:throw new Error('Python Operator not supported · '+op)
    }
  }
  private *pythonMotor(b:Block, env:Env, task:Running):Generator<Yield, void> {
    const m=this.hw.motor(b.field.motor), args=b.value
    const get=(key:string, fallback:Scalar=0)=>args[key]?this.eval(args[key],env):fallback
    const num=(key:string, fallback=0)=>numeric(get(key,fallback))
    const pct=(value:number, unit:Scalar)=>value*(unit==='RPM'?100/m.spec.rpm:unit==='DPS'?100/(6*m.spec.rpm):1)
    const brake=(mode:Scalar)=>{
      const value=String(mode).toLowerCase()
      if(!['brake','hold','coast'].includes(value))throw new Error('Invalid Python stopping mode')
      return value as Brake
    }
    const setOwner=()=>this.resources.set(m.spec.name,task.record.id)
    const direction=()=>get('0','FORWARD')==='REVERSE'?-1:1
    switch(b.field.method){
      case 'set_velocity':m.setVelocity(pct(num('0'),get('1','RPM')));return
      case 'set_stopping':m.brake=brake(get('0'));return
      case 'set_position':m.setPosition(num('0')/(get('1','DEGREES')==='DEGREES'?360:1));return
      case 'set_timeout':m.timeoutS=clamp(num('0')/(get('1','MSEC')==='MSEC'?1000:1),0,300);return
      case 'stop':if(args[0])m.brake=brake(get('0'));m.finish();this.resources.delete(m.spec.name);return
      case 'spin':{
        setOwner()
        const speed=num('1'), unit=get('2','RPM')
        if(args[1]&&unit==='VOLT')m.spin(direction(),clamp(speed,-12,12))
        else {
          if(args[1])m.setVelocity(pct(speed,unit))
          m.spin(direction())
        }
        return
      }
      case 'spin_for':
      case 'spin_to_position':{
        setOwner()
        const absolute=b.field.method==='spin_to_position'
        const offset=absolute?0:1
        const amount=num(String(offset))/(get(String(offset+1),'DEGREES')==='DEGREES'?360:1)-(absolute?m.position:0)
        const speed=String(offset+2)
        if(args[speed]||args.velocity)m.setVelocity(pct(num(args.velocity?'velocity':speed),get(String(offset+3),'RPM')))
        m.spinFor(absolute?1:direction(),amount,this.time)
        if(bool(get('wait',get(String(offset+4),true))))yield {waitUntil:()=>m.isDone()}
        return
      }
    }
    throw new Error('Python motor API not supported')
  }
  private *statement(b: Block, task: Running, env: Env): Generator<Yield, void> {
    const f = b.field
    const v = (name: string) => this.eval(b.value[name], env)
    const n = (name: string) => numeric(v(name))
    const motor = () => this.hw.motor(f.MOTOR)
    const dir = () => f.DIRECTION === 'rev' ? -1 : 1
    switch (b.type) {
      case 'ref_action': {
        const start=this.time
        const action=perform({hw:this.hw,now:()=>this.time,get:n=>this.get(n),set:(n,value)=>this.set(n,value),crazy:Boolean(this.experiments.crazy)},
          f.motion as Parameters<typeof perform>[1],numeric(f.target))
        let next=action.next()
        while(!next.done){yield {s:next.value};next=action.next()}
        this.logs.push({time:this.autoTime,tag:next.value.tag,target:next.value.goal,error:next.value.error,code:next.value.code,
          duration:this.time-start,blockId:b.id,taskId:task.record.id,step:task.step})
        return
      }
      case 'py_wait': yield {s:clamp(n('duration')/(f.msec==='true'?1000:1),0,300)};return
      case 'py_assign': {
        const table=f.local==='true'?env:this.vars
        const updated=safe(v('value'))
        if(f.op!=='='&&!table.has(f.name))throw new Error('Python variable not defined · '+f.name)
        table.set(f.name,f.op==='='?updated:this.pythonBinary(f.op.slice(0,-1),table.get(f.name)!,updated))
        return
      }
      case 'py_motor':yield* this.pythonMotor(b,env,task);return
      case 'py_calibrate':this.hw.calibrate(this.time);return
      case 'py_continue':throw new ContinueSignal()
      case 'py_return':throw new ReturnSignal()
      case 'py_print':{
        const message=Object.keys(b.value).map(k=>text(v(k))).join(' ')
        if(this.messages.length>=300)this.messages.shift()
        this.messages.push({time:this.autoTime,text:message.slice(0,400)})
        return
      }
      case 'py_while':
      case 'py_for': {
        const count=b.type==='py_for'?clamp(Math.trunc(n('count')),0,50000):Infinity
        const store=f.local==='true'?env:this.vars
        for(let i=0;i<count&&(b.type==='py_for'||bool(v('condition')));i++){
          if(b.type==='py_for')store.set(f.name,i)
          try {yield* this.sequence(b.statement.body,task,env)}
          catch(error){
            if(error instanceof BreakSignal)break
            if(!(error instanceof ContinueSignal))throw error
          }
          // Keep live tasks cooperative when a Python loop omits a wait.
          yield {s:0}
        }
        return
      }
      case 'procedures_call': {
        const procedure = this.program.procedures[b.mutation.proceduredefid]
        if (!procedure || task.stack.length > 40) throw new Error('My Block call depth exceeded or definition missing')
        const args = procedureIds(b).map(v)
        const local = new Map(procedure.args.map((key, i) => [key, args[i] ?? 0]))
        const label = blockLabel(b)
        if ((label === 'AutoLog' || label === 'zAutoLog') && this.autoTime >= 0 && this.logs.length < 4000) {
          const [type, target, error, duration, code] = args
          this.logs.push({ time: this.autoTime, tag: tag(type), target, error, duration: numeric(duration), code: numeric(code), blockId: b.id, taskId: task.record.id, step: task.step })
        }
        task.stack.push(label)
        try { yield* this.sequence(procedure.body, task, local) }
        catch (error) { if (!(error instanceof ReturnSignal)) throw error }
        finally { task.stack.pop() }
        return
      }
      case 'v5_variables_set_variable': {
        const override = this.experiments.overrides?.[f.VARIABLE]
        let value = override ?? v('VALUE')
        if (this.stage === 'auto' && this.experiments.crazy && f.VARIABLE === 'stageStart') {
          this.set('crazyStamp', this.time + 10)
        }
        this.vars.set(variableKey(b, 'VARIABLE'), safe(value))
        return
      }
      case 'v5_control_if_then':
      case 'v5_control_if_then_else':
        yield* this.sequence(bool(v('CONDITION')) ? b.statement.SUBSTACK : b.statement.SUBSTACK2, task, env)
        return
      case 'v5_control_if_elseif_else':
        for (const key of Object.keys(b.value).filter(k => k.startsWith('CONDITION')).sort((a, z) => Number(a.slice(9)) - Number(z.slice(9)))) {
          if (bool(v(key))) { yield* this.sequence(b.statement['SUBSTACK' + key.slice(9)], task, env); return }
        }
        yield* this.sequence(b.statement.SUBSTACK_ELSE, task, env)
        return
      case 'v5_control_break': throw new BreakSignal()
      case 'v5_control_wait': yield { s: clamp(n('DURATION'), 0, 300) }; return
      case 'v5_events_broadcast': {
        const ids = this.program.events.filter(e => e.type === 'v5_events_when_broadcasted' && e.field.BROADCAST_OPTION === f.BROADCAST_OPTION)
          .map(e => this.startEvent(e, task))
        if (f.andwait_mutator === 'true') yield { waitUntil: () => ids.every(id => id === undefined || !this.running.has(id)) }
        return
      }
      case 'v5_motion_set_motor_velocity': {
        const m = motor(), units = f.UNITS
        this.resources.set(f.MOTOR, task.record.id)
        m.setVelocity(n('VELOCITY') * (units === 'rpm' ? 100 / m.spec.rpm : units === 'dps' ? 100 / (6 * m.spec.rpm) : 1)); return
      }
      case 'v5_motion_set_motor_stopping': motor().brake = f.MODE as Brake; return
      case 'v5_motion_set_motor_torque': motor().setMaxTorque(n('TORQUE')); return
      case 'v5_sensing_optical_set_light_power': this.hw.setOpticalLight(f.OPTICAL,n('POWER')); return
      case 'v5_motion_set_motor_timeout': motor().timeoutS = clamp(n('TIMEOUT'), 0, 300); return
      case 'v5_motion_spin': this.resources.set(f.MOTOR, task.record.id); motor().spin(dir()); return
      case 'v5_motion_spin_at_voltage': this.resources.set(f.MOTOR, task.record.id); motor().spin(dir(), clamp(n('VOLTAGE'), -12, 12)); return
      case 'v5_motion_spin_for': {
        const m = motor()
        this.resources.set(f.MOTOR, task.record.id)
        m.spinFor(dir(), n('AMOUNT') / (f.UNITS === 'deg' ? 360 : 1), this.time)
        if (f.anddontwait_mutator !== 'true') yield { waitUntil: () => m.isDone() }
        return
      }
      case 'v5_motion_stop_motor': motor().finish(); this.resources.delete(f.MOTOR); return
      case 'v5_sensing_calibrate_gyro': this.hw.calibrate(this.time); yield { waitUntil: () => this.time >= this.hw.calibrationUntil }; return
      case 'v5_screen_clear_all_rows':
      case 'v5_screen_set_cursor':
      case 'v5_screen_set_font':
      case 'v5_other_comment': return
      case 'v5_looks_controller_play_rumble':
        if (this.messages.length >= 300) this.messages.shift()
        this.messages.push({ time: this.autoTime, text: '[controller rumble ' + (f.PATTERN ?? '') + ']' })
        return
      case 'v5_console_print':
      case 'v5_screen_print': {
        const line = text(v('DATA')).slice(0, 400)
        if (this.messages.length >= 300) this.messages.shift()
        this.messages.push({ time: this.autoTime, text: line })
        if (b.type === 'v5_console_print' && this.console.length < MAX_CONSOLE) this.console.push({ time: this.autoTime, text: line })
        return
      }
    }
    if (loops.has(b.type)) {
      const times = b.type === 'v5_control_repeat' ? clamp(Math.trunc(n('TIMES')), 0, 50000) : Infinity
      const until = b.type === 'v5_control_repeat_until'
      try {
        for (let i = 0; i < times; i++) {
          if (until && bool(v('CONDITION'))) break
          yield* this.sequence(b.statement.SUBSTACK, task, env)
          yield { s: LOOP_S }
        }
      } catch (error) { if (!(error instanceof BreakSignal)) throw error }
      return
    }
    throw new Error('Unsupported statement · ' + b.type + ' · ' + b.id)
  }
}
