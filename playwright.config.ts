import { defineConfig } from '@playwright/test'

const existing = process.env.VOSS_TEST_URL
const baseURL = existing ?? 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  // CI runners render WebGL in software; give runs room.
  timeout: 240000,
  expect: { timeout: 15000 },
  use: {
    baseURL,
    viewport: { width: 1440, height: 965 },
    channel: 'chrome',
    launchOptions: { args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] },
  },
  webServer: existing ? undefined : { command: 'npm run dev -- --port 4173 --strictPort', url:baseURL, reuseExistingServer:true },
})
