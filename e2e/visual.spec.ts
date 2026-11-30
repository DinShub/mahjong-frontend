import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { answerPrompts, awaitPrompt, playToResult, startGame } from './support/app';

/**
 * Screenshot diffs of fixed states, per platform (`SPEC.md` §4 E10, §9).
 *
 * Three things make these deterministic:
 *
 * - **The game is a seed and a scripted player.** `e2e-1` after six decisions is the same board on
 *   every run, and `e2e-24` wins its first hand two decisions in (`scripts/find-e2e-seeds.ts`).
 * - **Nothing animates.** The config runs with `reducedMotion: 'reduce'`, which the motion layer
 *   reads; state still applies, it just cuts.
 * - **Moving parts are masked.** The turn ring is, by design, different every frame.
 *
 * Snapshots are per-platform — Playwright suffixes the file — because the UI text is drawn in the
 * platform's own font (no webfont is shipped; see `ASSETS.md`). Both the linux and the win32
 * baselines are committed: the linux ones from the CI `baselines` job, the win32 ones locally.
 *
 * **[S02]** The lobby, profile and replay screens are gone with the server, and so are their
 * baselines. Home, the not-found page and a placeholder are new.
 */
test.describe.configure({ mode: 'default' });

const MOVING_PARTS = ['.ring'];

const VIEWPORTS = [
  { name: 'desktop', width: 1600, height: 900 },
  { name: 'laptop', width: 1280, height: 720 },
  { name: 'phone', width: 390, height: 844 },
];

async function snap(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(name, {
    mask: MOVING_PARTS.map((selector) => page.locator(selector)),
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
}

for (const viewport of VIEWPORTS) {
  test(`board at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    // Far enough in to have discards in every pond and a call on the table.
    await startGame(page, 'e2e-1');
    await answerPrompts(page, 6);
    await awaitPrompt(page);
    await page.waitForTimeout(800);
    await snap(page, `board-${viewport.name}.png`);
  });
}

test('agari overlay', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await startGame(page, 'e2e-24');
  await playToResult(page, 6);
  await expect(page.getByTestId('agari-overlay')).toBeVisible();
  await page.waitForTimeout(500);
  await snap(page, 'agari-overlay.png');
});

test('home', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByTestId('play-game')).toBeVisible();
  await snap(page, 'home.png');
});

test('settings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await snap(page, 'settings.png');
});

test('not found', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/no-such-page');
  await expect(page.getByTestId('not-found')).toBeVisible();
  await snap(page, 'not-found.png');
});

test('placeholder', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/drills');
  await expect(page.getByTestId('placeholder')).toBeVisible();
  await snap(page, 'placeholder.png');
});
