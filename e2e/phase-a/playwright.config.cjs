const { defineConfig } = require('@playwright/test')
const { dir, origin } = require('./stack.cjs')

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '**/*.spec.cjs',
  outputDir: dir + '/playwright',
  timeout: 150_000,
  expect: { timeout: 12_000 },
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: dir + '/results.json' }]],
  use: {
    baseURL: origin, browserName: 'chromium', headless: true, timezoneId: 'Asia/Kolkata',
    actionTimeout: 15_000, navigationTimeout: 35_000, serviceWorkers: 'block',
    trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off',
  },
})
