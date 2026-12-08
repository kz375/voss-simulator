import { expect, test } from '@playwright/test'
import { pathToFileURL } from 'node:url'

const offlineFile = process.env.VOSS_TEST_OFFLINE_HTML

test('the single-file offline page runs V36, saves a replay and runs a worker batch', async ({page,context})=>{
  test.skip(!offlineFile,'Set VOSS_TEST_OFFLINE_HTML to test the packaged offline page')
  if(!offlineFile)return
  const errors: string[] = []
  const networkRequests: string[] = []
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',request=>{if(/^https?:/.test(request.url()))networkRequests.push(request.url())})
  await context.setOffline(true)
  await page.goto(pathToFileURL(offlineFile).href)
  await expect(page.getByTestId('app-version')).toHaveText('v0.2.0')
  await expect(page.getByTestId('held-preload')).toBeVisible({timeout:40000})
  await expect(page.getByTestId('viewport')).toHaveAttribute('data-field-contacts','true')
  await page.getByLabel('Simulation speed').selectOption('4')
  await page.getByRole('button',{name:'Run',exact:true}).click()
  await expect(page.getByTestId('held-preload')).toBeHidden({timeout:50000})
  await page.getByRole('button',{name:'Stop',exact:true}).click()
  await page.getByRole('button',{name:'Save replay',exact:true}).click()
  await expect(page.getByText('Replay saved')).toBeVisible()
  // Sidebar sections open their tools as tabs.
  await page.getByRole('navigation',{name:'Sections'}).getByRole('button',{name:'Analysis',exact:true}).click()
  await page.getByRole('tab',{name:'Batch test'}).click()
  await page.getByLabel('Runs',{exact:true}).fill('2')
  await page.getByRole('button',{name:'Run batch'}).click()
  await expect(page.getByText('Batch finished')).toBeVisible({timeout:120000})
  await expect(page.getByText('2 / 2',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Close',exact:true}).click()
  await page.getByRole('navigation',{name:'Sections'}).getByRole('button',{name:'Tuning',exact:true}).click()
  await page.getByRole('tab',{name:'PID sweep'}).click()
  await page.getByRole('button',{name:'Remove'}).nth(0).click()
  await page.getByRole('button',{name:'Remove'}).nth(0).click()
  await page.getByLabel('Runs per combination').fill('1')
  await page.getByRole('button',{name:'Start sweep'}).click()
  await expect(page.getByText('Best so far')).toBeVisible({timeout:180000})
  expect(errors).toEqual([])
  expect(networkRequests).toEqual([])
})
