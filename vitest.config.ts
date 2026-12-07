import { defineConfig } from 'vitest/config'

// Physics runs take a few seconds each on CI runners; the 5 s default is too tight there.
export default defineConfig({test:{include:['tests/**/*.test.ts'],testTimeout:60_000}})
