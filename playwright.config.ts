import { defineConfig, devices } from '@playwright/test';

/**
 * E2E against the real Pages Functions runtime (wrangler) in demo mode (STORE_DRIVER=memory from
 * .dev.vars, copied from .dev.vars.example). Run: npm run e2e
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  retries: 0,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:8788', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: 'npm run e2e:server',
    url: 'http://127.0.0.1:8788/api/health',
    timeout: 180_000,
    // always build + start fresh so tests never run against a stale dist/
    reuseExistingServer: false,
  },
});
