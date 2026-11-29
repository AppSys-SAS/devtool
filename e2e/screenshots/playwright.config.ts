import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:17730'

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/screenshots',
  fullyParallel: false,
  workers: 1,
  timeout: 15 * 60_000,
  reporter: 'list',
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
    browserName: 'chromium'
  },
  webServer: {
    command: 'node e2e/screenshots/serve.mjs',
    cwd: '../..',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 10 * 60_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 60_000 }
  }
})
