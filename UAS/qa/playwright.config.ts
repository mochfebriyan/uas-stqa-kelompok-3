import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'reports/playwright-html', open: 'never' }], ['junit', { outputFile: 'reports/playwright-junit.xml' }]],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:5173',
    viewport: { width: 1400, height: 1000 },
    screenshot: 'on',
    trace: 'off',
  },
})
