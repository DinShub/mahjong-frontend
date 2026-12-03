import { defineConfig, devices } from '@playwright/test';

/**
 * A dedicated port, never the app's own :4200, and `reuseExistingServer: false`. Reusing whatever
 * happens to be listening means an unrelated project on the same port gets tested instead.
 */
const APP_PORT = 4300;
const APP_URL = `http://localhost:${APP_PORT}`;

/**
 * **[S05]** `E2E_BASE_URL` points the suite at an app that is already running — a production build
 * served locally, or the deployed site — and starts no server. Tests that need the development
 * build's `__mjCoach` hook skip themselves there.
 */
const EXTERNAL_URL = process.env['E2E_BASE_URL'];

/**
 * **[S02] No mock server.** The game is a `LocalTable` in the tab, so every test runs the real app
 * and nothing else: a seeded game with a scripted player is the same game every time
 * (`e2e/support/app.ts`). Each test has its own browser context — its own `localStorage` and
 * IndexedDB — so tests no longer share anything and run in parallel.
 *
 * Three viewports for every behavioural test (`SPEC.md` §9): desktop, a Pixel 7 (412 px) and a
 * 360 px phone (TEST-02), the narrowest the layout is promised to.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  workers: process.env['CI'] ? 2 : 4,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 2 : 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : [['list']],
  timeout: 120_000,
  expect: { timeout: 10_000 },

  use: {
    baseURL: EXTERNAL_URL ?? APP_URL,
    // Playwright's default is "wait forever". A click with nothing under it should fail the test
    // it is in, not consume the whole suite's budget.
    actionTimeout: 15_000,
    trace: 'on-first-retry',
    video: 'retain-on-failure',
    // The motion layer reads this; with it on, animations are skipped and state cuts instead.
    contextOptions: { reducedMotion: 'reduce' },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: '**/visual.spec.ts',
    },
    // Mobile is a first-class target (docs/08-graphics-ux.md §2): the portrait layout is a
    // separate module, so it needs its own run rather than a narrower desktop one.
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'] },
      testIgnore: '**/visual.spec.ts',
    },
    // TEST-02: the narrowest phone the layout supports. A Pixel 7 is 412 px; this is 360.
    {
      name: 'narrow-360',
      use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } },
      testIgnore: '**/visual.spec.ts',
    },
    {
      name: 'visual',
      use: { ...devices['Desktop Chrome'] },
      testMatch: '**/visual.spec.ts',
    },
  ],

  webServer:
    EXTERNAL_URL !== undefined
      ? undefined
      : {
          command: `npm run start -- --port ${APP_PORT}`,
          url: APP_URL,
          reuseExistingServer: false,
          timeout: 180_000,
        },
});
