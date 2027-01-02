import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 240_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    headless: true,
    actionTimeout: 60_000,
    viewport: { width: 1280, height: 720 },
    // The films that play once have been seen: tests begin at the title
    storageState: {
      cookies: [],
      origins: [{
        origin: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
        localStorage: [{ name: 'ebfd_films_seen', value: '["intro","houseChosen:AT","houseChosen:HK","houseChosen:OR"]' }],
      }],
    },
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
      command: 'node esbuild.config.js',
      env: { STRICT: '1' }, // the rules for programs as online, see server/serve.js
      url: 'http://localhost:8080',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
});
