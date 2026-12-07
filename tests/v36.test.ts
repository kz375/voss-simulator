import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseBlocks, routeSteps } from '../src/core/blocks'
import { competitionStackCheckStart, idealRoute, isV32Source, routeForSource, v32 } from '../src/core/model'
import { headless } from '../src/core/simulation'

const program = parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')), 'Override V36')

test('V36 解析通过，路线从积木自动读出', async () => {
  const source = await program
  expect(source.hash).toBe(v32.sources.v36)
  expect(source.issues).toEqual([])
  expect(isV32Source(source.hash)).toBe(true)
  const steps = new Set([...routeSteps(source).values()].map(step => step.step))
  const route = routeForSource(source.hash)!
  expect(route.steps).toHaveLength(steps.size)
  expect(idealRoute(route).ends).toHaveLength(steps.size)
  // Step 2: ArcPathLine(0,25) + Curve(90°, 10 in) + Line(0.75 ft)
  expect(Number(route.steps[1][1])).toBeCloseTo(25 + 254 * Math.PI / 2 + 0.75 * 304.8, 3)
  expect(idealRoute(route).ends[1].heading).toBeCloseTo(90)
})

test('V36 在 Match 实体物理中运行并输出遥测行', async () => {
  const source = await program
  const replay = await headless(source, { layout: 'match', start: competitionStackCheckStart, record: false })
  const lines = (replay.console ?? []).map(c => c.text)
  // Printed so the CI log doubles as a quick report of the simulated run.
  console.log(['status ' + replay.status + ' · completed ' + replay.completed + ' · fails ' + replay.logs.filter(l => l.code < 0).length,
    ...replay.logs.map(l => [l.time.toFixed(2), l.step, l.tag, l.target, typeof l.error === 'number' ? l.error.toFixed(2) : l.error, l.code].join(' ')),
    ...lines.filter(l => !l.startsWith('#O')).slice(0, 60)].join('\n'))
  expect(replay.status).not.toBe('Execution error')
  expect(lines[0]).toMatch(/^#R,1,/)
  expect(lines.some(l => l.startsWith('#S,'))).toBe(true)
  expect(lines.some(l => l.startsWith('#O,'))).toBe(true)
  expect(replay.logs.length).toBeGreaterThan(10)
}, 120_000)
