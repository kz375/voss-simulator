import { parseProgram } from './python'
import { batch, type Options } from './simulation'

self.onmessage = async (event: MessageEvent<{ bytes: Uint8Array<ArrayBuffer>; name: string; options: Options; count: number }>) => {
  try {
    const { bytes, name, options, count } = event.data
    const p = await parseProgram(bytes,name)
    const rows = await batch(p, options, count, row => self.postMessage({ row }))
    self.postMessage({ done: true, rows })
  } catch (error) { self.postMessage({error: error instanceof Error ? error.message : String(error)}) }
}
