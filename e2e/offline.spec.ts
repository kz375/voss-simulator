import { expect, test } from '@playwright/test'
import { pathToFileURL } from 'node:url'

const offlineFile = process.env.VOSS_TEST_OFFLINE_HTML

test('双击离线网页即可运行 V32 并使用批量模拟', async ({page,context})=>{
  test.skip(!offlineFile,'指定 VOSS_TEST_OFFLINE_HTML 以测试已打包的离线网页')
  if(!offlineFile)return
  const errors: string[] = []
  const networkRequests: string[] = []
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',request=>{if(/^https?:/.test(request.url()))networkRequests.push(request.url())})
  await context.setOffline(true)
  await page.goto(pathToFileURL(offlineFile).href)
  await expect(page.getByTestId('app-version')).toHaveText('v0.1.3')
  await expect(page.getByTestId('held-preload')).toBeVisible({timeout:20000})
  await expect(page.getByTestId('viewport')).toHaveAttribute('data-field-contacts','true')
  await page.getByLabel('仿真速度').selectOption('4')
  await page.getByRole('button',{name:'运行',exact:true}).click()
  await expect(page.getByTestId('held-preload')).toBeHidden({timeout:25000})
  await expect(page.getByTestId('held-stack')).toBeVisible({timeout:30000})
  await page.getByRole('button',{name:'停止',exact:true}).click()
  await page.getByRole('button',{name:'保存回放',exact:true}).click()
  await expect(page.getByText('回放已保存')).toBeVisible()
  await page.getByRole('button',{name:'批量测试'}).click()
  await page.getByLabel('模拟次数').fill('2')
  await page.getByRole('button',{name:'运行批量模拟'}).click()
  await expect(page.getByText('批量模拟完成')).toBeVisible({timeout:25000})
  await expect(page.getByText('2 / 2',{exact:true})).toBeVisible()
  expect(errors).toEqual([])
  expect(networkRequests).toEqual([])
})
