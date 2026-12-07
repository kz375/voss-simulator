import type { Block, Program } from './blocks'
import type { Log } from './runtime'
import type { Replay } from './simulation'

/**
 * Test bench: runs short test sequences through the program's own My Blocks (TurnPID, PIDDrive, ElevatorTo, ArcPath…)
 * instead of the Autonomous route. Every test is wrapped in console markers so the output can be grouped:
 *   #T,<id>,<name>     test starts
 *   #T,<id>,end        test ends
 */
export type BenchCall = { proc: string; args: number[] }
export type BenchTest = { id: string; name: string; note: string; calls: BenchCall[] }

const turn = (deg: number): BenchCall => ({ proc: 'TurnPID', args: [deg] })
const drive = (ft: number, mm = 0): BenchCall => ({ proc: 'PIDDrive', args: [ft, mm] })
const lift = (level: number): BenchCall => ({ proc: 'ElevatorTo', args: [level] })

export const benchTests: BenchTest[] = [
  { id: 'T1', name: 'Turns ±10/45/90/180°', note: 'Turn accuracy and settle time at each size',
    calls: [10, -10, 45, -45, 90, -90, 180, -180].map(turn) },
  { id: 'T2', name: 'Drives ±300/600/900 mm', note: 'Drive accuracy and time at each distance',
    calls: [300, -300, 600, -600, 900, -900].map(mm => drive(0, mm)) },
  { id: 'T3', name: '1219 mm straight, there and back ×2', note: 'Distance calibration (pidMmPerTurn) on the real robot',
    calls: [drive(4), drive(-4), drive(4), drive(-4)] },
  { id: 'T4', name: '360° spin each way', note: 'Track width check: compare wheel turns on the real robot',
    calls: [turn(360), turn(-360)] },
  { id: 'T5', name: '10 × 360° (IMU)', note: 'IMU scale check: heading after 3600°',
    calls: Array.from({ length: 10 }, () => turn(360)) },
  { id: 'T6', name: 'Lift levels 1–5 and back', note: 'Lift time and accuracy per level',
    calls: [1, 2, 3, 4, 5, 0].map(lift) },
  { id: 'T7', name: 'Square: 600 mm + 90° ×4', note: 'Chained moves: drift and total time',
    calls: Array.from({ length: 4 }, () => [drive(0, 600), turn(90)]).flat() },
  { id: 'T8', name: 'Arc 90° at 10″', note: 'ArcPath accuracy',
    calls: [{ proc: 'ArcPathBegin', args: [] }, { proc: 'ArcPathCurve', args: [90, 10, 55] }, { proc: 'ArcPathRun', args: [] }] },
]

let serial = 0
const id = () => 'bench-' + (++serial)
function block(type: string, init: Partial<Block> = {}): Block {
  return { id: id(), type, disabled: false, field: {}, fieldId: {}, mutation: {}, value: {}, statement: {}, ...init }
}
const number = (n: number) => block('math_number', { field: { NUM: String(n) } })
const print = (text: string) => block('v5_console_print', { field: { andsetcursortonextrow_mutator: 'true' }, value: { DATA: block('text', { field: { TEXT: text } }) } })
const wait = (s: number) => block('v5_control_wait', { value: { DURATION: number(s) } })

/** Which of the tests can run on this program (it needs the named My Blocks). */
export function benchSupport(program: Program) {
  const names = new Set(Object.values(program.procedures).map(p => p.name.split(' %')[0]))
  return Object.fromEntries(benchTests.map(t => [t.id, t.calls.every(c => names.has(c.proc))]))
}

/** A copy of the program whose Autonomous route runs the chosen tests one after another. */
export function benchProgram(program: Program, ids: string[], pauseS = 0.5): Program {
  if (!program.route) throw new Error('The program has no Autonomous entry')
  const procs = Object.values(program.procedures)
  const chain: Block[] = []
  for (const test of benchTests.filter(t => ids.includes(t.id))) {
    chain.push(print('#T,' + test.id + ',' + test.name))
    for (const call of test.calls) {
      const proc = procs.find(p => p.name.split(' %')[0] === call.proc)
      if (!proc) throw new Error('My Block ' + call.proc + ' not found, so ' + test.id + ' cannot run')
      const value: Record<string, Block> = {}
      proc.args.forEach((arg, i) => { value[arg] = number(call.args[i] ?? 0) })
      chain.push(block('procedures_call', {
        mutation: { proceduredefid: proc.id, argumentids: JSON.stringify(proc.args), proccode: proc.name }, value,
      }))
      chain.push(wait(pauseS))
    }
    chain.push(print('#T,' + test.id + ',end'))
  }
  if (!chain.length) throw new Error('Pick at least one test')
  chain.reduce((a, b) => { a.next = b; return b })
  const route: Block = { ...program.route, id: id(), next: chain[0] }
  return {
    ...program, name: program.name + ' · test bench', hash: program.hash, route,
    events: [...program.events.filter(e => e !== program.route), route],
  }
}

export type BenchResult = {
  id: string; name: string; start: number; end: number; logs: Log[]
  count: number; fails: number; meanAbsErr: number; maxAbsErr: number; meanS: number; totalS: number
}

/** Group the run's action logs by the #T markers in the console. */
export function benchResults(run: Replay): BenchResult[] {
  const marks = (run.console ?? []).map(c => ({ time: c.time, m: /^#T,([^,]+),(.*)$/.exec(c.text) })).filter(x => x.m)
  const out: BenchResult[] = []
  for (const { time, m } of marks) {
    const [, tid, rest] = m!
    if (rest === 'end') { const r = out.findLast(o => o.id === tid); if (r) r.end = time; continue }
    out.push({ id: tid, name: rest, start: time, end: run.duration, logs: [], count: 0, fails: 0, meanAbsErr: 0, maxAbsErr: 0, meanS: 0, totalS: 0 })
  }
  for (const r of out) {
    r.logs = run.logs.filter(l => l.time >= r.start - 1e-6 && l.time <= r.end + 1e-6 && l.tag !== 'AND' && l.tag !== '?')
    const errs = r.logs.map(l => Math.abs(Number(l.error) || 0))
    r.count = r.logs.length
    r.fails = r.logs.filter(l => l.code < 0).length
    r.meanAbsErr = errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : 0
    r.maxAbsErr = errs.length ? Math.max(...errs) : 0
    r.meanS = r.count ? r.logs.reduce((a, l) => a + l.duration, 0) / r.count : 0
    r.totalS = r.end - r.start
  }
  return out
}

