import { test, expect, type BrowserContext, type Page } from '@playwright/test'

/**
 * The VOSS ↔ Auto Viewer link (src/core/link.ts), both directions. A stand-in Auto Viewer is served on the same
 * origin at /override-auto-viewer/ (where VOSS looks for it outside kz375.github.io); it runs the same link code.
 */
const stub = `<!doctype html><title>Stub viewer</title><body>stub viewer<script type="module">
import { createLink } from '/src/core/link.ts'
window.got = []
const link = createLink({ app: 'vav', appVersion: 'stub', peerUrl: location.origin + '/', onReceive: d => { window.got.push(d); return { ok: true } } })
window.link = link
link.cleanup()
const p = new URLSearchParams(location.search)
if (p.get('link')) link.takeFromUrl(p.toString()).then(r => { window.taken = r })
window.ready = true
</script></body>`
async function withStub(context: BrowserContext) {
  await context.route('**/override-auto-viewer/**', route => route.fulfill({ contentType: 'text/html', body: stub }))
}
const lines = [
  '#R,1,12.6,1,150,auto', '#S,1,10,DR,0,800,305,2,OK', '#S,2,20,TN,800,1500,90,1,OK',
  ...Array.from({ length: 20 }, (_, i) => `#O,${i * 75},${i * 10},${i * 10},${i * 4},${i * 15},0`),
].map((s, i) => ({ t: i * .05, s }))
async function finishedRun(page: Page) {
  await page.goto('/')
  await expect(page.getByLabel('Override 3D field')).toBeVisible()
  await page.getByLabel('Simulation speed').selectOption('4')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Open in Auto Viewer' })).toBeEnabled({ timeout: 180000 })
}

test('VOSS → Auto Viewer: a new tab the first time, the open tab after that, one ack each', async ({ page, context }) => {
  test.setTimeout(240000)
  await withStub(context)
  await finishedRun(page)
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open in Auto Viewer' }).click()
  const viewer = await opened
  await viewer.waitForFunction(() => (window as unknown as { got?: unknown[] }).got?.length === 1, null, { timeout: 30000 })
  const first = await viewer.evaluate(() => (window as unknown as { got: { kind: string; sim: boolean; runId: string; text: string }[] }).got[0])
  expect(first.kind).toBe('voss-run')
  expect(first.sim).toBe(true)
  expect(first.text).toContain('#S,')
  await expect(page.getByTestId('link-note')).toContainText('new Auto Viewer tab')
  // The hand-over left nothing behind in storage.
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('link.pending.') || k === 'voss.run'))).toEqual([])
  // Second time: the open tab takes it, no new tab.
  let extra = 0
  context.on('page', () => extra++)
  await page.getByRole('button', { name: 'Open in Auto Viewer' }).click()
  await viewer.waitForFunction(() => (window as unknown as { got: unknown[] }).got.length === 2, null, { timeout: 15000 })
  await expect(page.getByTestId('link-note')).toContainText('Sent to the open Auto Viewer tab')
  const second = await viewer.evaluate(() => (window as unknown as { got: { runId: string }[] }).got[1])
  expect(second.runId).toBe(first.runId)
  expect(extra).toBe(0)
})

test('Auto Viewer → VOSS: delivered to the open VOSS tab without a reload; a simulated run is not kept as real', async ({ page, context }) => {
  test.setTimeout(240000)
  await withStub(context)
  await page.goto('/')
  await expect(page.getByLabel('Override 3D field')).toBeVisible()
  await page.evaluate(() => { (window as unknown as { marker: number }).marker = 42 })
  const viewer = await context.newPage()
  await viewer.goto('/override-auto-viewer/')
  await viewer.waitForFunction(() => (window as unknown as { ready?: boolean }).ready)
  // Wait for VOSS's hello so the stub knows the tab is open.
  await viewer.waitForFunction(() => Boolean((window as unknown as { link: { peer(): unknown } }).link.peer()), null, { timeout: 15000 })
  const real = await viewer.evaluate(l => (window as unknown as { link: { send(d: unknown): Promise<unknown> } }).link.send({ kind: 'vav-run', id: 'stub-1', name: 'Stub real run', lines: l, sim: false }), lines)
  expect(real).toMatchObject({ ok: true, via: 'tab' })
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(42)
  await expect(page.getByText('Run “Stub real run” received from the Auto Viewer')).toBeVisible()
  // It plays on the field (the real run, with a simulated ghost).
  await expect(page.getByText('REAL RUN', { exact: true })).toBeVisible({ timeout: 120000 })
  const openRealPanel = async () => {
    if (!(await page.getByRole('dialog', { name: 'Real robot' }).isVisible())) await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Real & replays', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Real robot' })).toBeVisible()
  }
  await openRealPanel()
  await expect(page.getByRole('group', { name: 'Saved real runs' })).toContainText('Stub real run')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  // A run that came from VOSS in the first place goes back as simulated: shown, not saved, not used to calibrate.
  const sim = await viewer.evaluate(l => (window as unknown as { link: { send(d: unknown): Promise<unknown> } }).link.send({ kind: 'vav-run', id: 'stub-2', name: 'VOSS sim run', lines: l, sim: true }), lines)
  expect(sim).toMatchObject({ ok: true })
  await expect(page.getByText('REAL RUN', { exact: true })).toBeVisible({ timeout: 120000 })
  await openRealPanel()
  await expect(page.getByText('Simulated run: it came from VOSS')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Saved real runs' })).not.toContainText('VOSS sim run')
  // A run without step records is refused, and the sender is told why.
  const empty = await viewer.evaluate(() => (window as unknown as { link: { send(d: unknown): Promise<unknown> } }).link.send({ kind: 'vav-run', id: 'stub-3', name: 'Empty', lines: [{ t: 0, s: 'hello' }] }))
  expect(empty).toMatchObject({ ok: false, reason: 'refused' })
})

test('Auto Viewer → VOSS in a new tab (?link=<id>)', async ({ page, context }) => {
  test.setTimeout(120000)
  await withStub(context)
  await page.goto('/override-auto-viewer/')
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready)
  const opened = context.waitForEvent('page')
  const result = page.evaluate(l => (window as unknown as { link: { send(d: unknown): Promise<unknown> } }).link.send({ kind: 'vav-run', id: 'stub-9', name: 'New tab run', lines: l, sim: false }), lines)
  const voss = await opened
  expect(await result).toMatchObject({ ok: true, via: 'new-tab' })
  await expect(voss.getByText('REAL RUN', { exact: true })).toBeVisible({ timeout: 120000 })
  expect(new URL(voss.url()).search).toBe('')
})
