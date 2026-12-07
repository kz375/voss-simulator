import { calibrate, sweepCombo, type Combo } from './jobs'
import { parseProgram } from './python'
import type { CalibrationKey, RealRun } from './realrun'
import type { Options } from './simulation'

type Job =
  | { kind: 'sweep'; bytes: Uint8Array<ArrayBuffer>; name: string; options: Options; combos: Combo[]; seeds: number }
  | { kind: 'calibrate'; bytes: Uint8Array<ArrayBuffer>; name: string; options: Options; real: RealRun; keys: CalibrationKey[] }

self.onmessage = async (event: MessageEvent<Job>) => {
  try {
    const job = event.data
    const program = await parseProgram(job.bytes, job.name)
    if (job.kind === 'sweep') {
      for (const values of job.combos) self.postMessage({ row: await sweepCombo(program, job.options, values, job.seeds) })
      self.postMessage({ done: true })
    } else {
      const result = await calibrate(program, job.options, job.real, job.keys, (done, total, step) => self.postMessage({ progress: { done, total, step } }))
      self.postMessage({ done: true, result })
    }
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }) }
}
