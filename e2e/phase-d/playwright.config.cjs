process.env.URQR_E2E_PHASE = 'phase-d'
const { defineConfig } = require('@playwright/test')
const path = require('node:path')
const { origin } = require('../phase-a/stack.cjs')

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '**/*.spec.cjs',
  outputDir: path.resolve(__dirname, '../../tmp/phase-d/playwright'),
  timeout: 150_000,
  expect: { timeout: 12_000 },
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: path.resolve(__dirname, '../../tmp/phase-d/results.json') }]],
  use: {
    baseURL: origin,
    browserName: 'chromium',
    headless: true,
    timezoneId: 'Asia/Kolkata',
    actionTimeout: 15_000,
    navigationTimeout: 35_000,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
})
