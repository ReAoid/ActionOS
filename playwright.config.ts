import { defineConfig } from '@playwright/test'

const baseURL = process.env.ACTIONOS_E2E_URL || 'http://127.0.0.1:3210'
const browserChannel = process.env.ACTIONOS_E2E_CHANNEL || 'chrome'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL,
    ...(browserChannel === 'chromium' ? {} : { channel: browserChannel }),
    headless: true,
    locale: 'zh-CN',
    timezoneId: 'Asia/Hong_Kong',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.ACTIONOS_E2E_URL
    ? undefined
    : {
        command: 'node tests/e2e/start-server.mjs',
        url: `${baseURL}/api/v1/health`,
        reuseExistingServer: false,
        timeout: 60_000,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
      },
})
