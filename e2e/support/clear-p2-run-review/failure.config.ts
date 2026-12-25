import { defineConfig, devices } from '@playwright/test'

// Private child runner only. Never start a second app server.
export default defineConfig({
  testMatch: '**/failure-case.ts',
  reporter: 'json',
  projects: [{ name: 'mobile', use: { ...devices['Pixel 5'], viewport: { width: 320, height: 568 } } }],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'retain-on-failure' },
})
