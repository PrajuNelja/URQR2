const { defineConfig } = require('@playwright/test')
const path = require('node:path')

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '**/*.spec.cjs',
  outputDir: path.resolve(__dirname, '../../tmp/phase-b/playwright'),
  timeout: 150_000,
  expect: { timeout: 12_000 },
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: path.resolve(__dirname, '../../tmp/phase-b/results.json') }]],
  use: {
    baseURL: 'http://127.0.0.1:15175',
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
