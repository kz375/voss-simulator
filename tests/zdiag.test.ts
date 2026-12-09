import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { parseBlocks } from '../src/core/blocks'
import { headless } from '../src/core/simulation'
test('timing', async () => {
  const v36 = await parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')), 'V36')
  for (let k = 0; k < 3; k++) {
    const t = performance.now()
    await headless(v36, { layout: 'match', start: { x: -1525, y: 8, heading: 90 }, record: false } as any)
    console.log('TIME', (performance.now() - t).toFixed(0))
  }
}, 600000)
