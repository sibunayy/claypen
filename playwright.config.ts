import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4181',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'ipad-pro-11-webkit',
      use: {
        ...devices['iPad Pro 11 landscape'],
        browserName: 'webkit',
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: 'npm run preview -- --port 4181 --host 127.0.0.1',
    url: 'http://127.0.0.1:4181',
    reuseExistingServer: false,
  },
});
