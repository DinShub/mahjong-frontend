import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  answerPrompt,
  answerPrompts,
  awaitPrompt,
  openReview,
  playToEnd,
  playToResult,
  startCoached,
  seedDatabase,
  startGame,
} from './support/app';
import { fakeClaude, withKey } from './support/claude';
import { progressFixture } from '../src/app/features/progress/progress.fixture';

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
 * Snapshots are per-platform — Playwright suffixes the file — because each platform rasterises
 * text and shadows its own way, webfont or not. Both the linux and the win32 baselines are
 * committed: the linux ones from the CI `baselines` job, the win32 ones locally.
 *
 * **[S02]** The lobby, profile and replay screens are gone with the server, and so are their
 * baselines. Home, the not-found page and a placeholder are new.
 *
 * **[D.12]** Every screen is dark Mochi now, and every baseline was regenerated for it. The
 * interface font is M PLUS Rounded 1c, self-hosted, so each snapshot waits for the fonts first: a
 * screenshot taken during `font-display: swap` is the fallback font, and differs run to run. The
 * coach showcase (development builds only, which is what the suite runs) is new.
 *
 * **[S05]** Drills: the setup screen, a problem on desktop and phone, and each type's feedback.
 * Home is the hub now (due cards, drills, skill snapshot), so its baseline was regenerated. The
 * placeholder baseline is the Games screen, as Drills is no longer one.
 *
 * **[S06]** Games and Review are built, so the placeholder baseline is Progress. New: the new-game
 * screen, a coach flag on the board, and a review open on its first slip. The review's date is
 * masked: it is the time the game was played.
 *
 * **[S07]** Progress is built, so the placeholder baseline is Privacy. Settings' Claude coach
 * section sits below the settings shot's 1400 px, so it has its own element shot. New: that
 * section, Progress's *What next*, and the Claude panel with a canned reply.
 *
 * **[S08]** Every screen has a baseline (TEST-03, M6.11). Privacy is built, so there is no
 * placeholder left and its baseline is gone. New: Privacy, Progress over the fixture database,
 * Settings' data section and its two confirmations, the glossary, and Games with a game in it.
 */
test.describe.configure({ mode: 'default' });

const MOVING_PARTS = ['.ring'];

const VIEWPORTS = [
  { name: 'desktop', width: 1600, height: 900 },
  { name: 'laptop', width: 1280, height: 720 },
  { name: 'phone', width: 390, height: 844 },
];

async function snap(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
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

test('coach showcase', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dev/mochi');
  await expect(page.getByTestId('coach-bubble')).toBeVisible();
  await snap(page, 'coach-showcase.png');
});

test('board at 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await startGame(page, 'e2e-1');
  await answerPrompts(page, 6);
  await awaitPrompt(page);
  await page.waitForTimeout(800);
  await snap(page, 'board-360.png');
});

// ---------------------------------------------------------------------------------------------
// [S08] M6: every screen has a baseline now (TEST-03, M6.11). Privacy replaces the placeholder.
// ---------------------------------------------------------------------------------------------

test('privacy', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto('/privacy');
  await expect(page.getByTestId('privacy')).toBeVisible();
  await snap(page, 'privacy.png');
});

test('progress, with practice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1500 });
  await page.goto('/progress');
  await expect(page.getByTestId('boxes-empty')).toBeVisible();
  const fixture = progressFixture(Date.now());
  await seedDatabase(page, {
    attempts: fixture.attempts,
    decisions: fixture.decisions,
    srsCards: fixture.cards,
  });
  await expect(page.getByTestId('boxes-due')).toBeVisible();
  await snap(page, 'progress-full.png');
});

test('settings data section, and its two questions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings');
  const section = page.getByTestId('data-settings');
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  await expect(section).toHaveScreenshot('settings-data.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
  await page.getByTestId('data-reset').click();
  await expect(page.getByTestId('reset-confirm')).toBeVisible();
  await expect(page.getByTestId('reset-confirm')).toHaveScreenshot('settings-reset.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
  await page.getByTestId('reset-no').click();
  // A file with nothing in it: the question is the same shape whatever it holds.
  const empty = {
    format: 'mahjong-trainer-export',
    version: 1,
    // Midday UTC: the date the dialog shows is 4 December in any time zone.
    exportedAt: new Date(Date.UTC(2026, 11, 4, 12)).toISOString(),
    app: { dbVersion: 1, settingsVersion: 4 },
    settings: {},
    stores: { games: [], decisions: [], attempts: [], srsCards: [], curatedProgress: [] },
  };
  await page.getByTestId('data-import-file').setInputFiles({
    name: 'mahjong-trainer-2026-12-04.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(empty)),
  });
  await expect(page.getByTestId('import-confirm')).toBeVisible();
  await expect(page.getByTestId('import-confirm')).toHaveScreenshot('settings-import.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
});

test('glossary', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(
    '/drills/play?source=generated&type=efficiency&difficulty=normal&length=1&seed=visual',
  );
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await page.getByTestId('coach-terms').click();
  const glossary = page.getByTestId('coach-glossary');
  await expect(glossary).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(glossary).toHaveScreenshot('glossary.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
});

// ---------------------------------------------------------------------------------------------
// [S07] The Claude coach: Progress's What next, and the Claude panel under a drill verdict. The
// panel's reply is canned (`support/claude.ts`), so the picture is the same every run.
// ---------------------------------------------------------------------------------------------

test('settings claude section', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings');
  const section = page.getByTestId('claude-settings');
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  await expect(section).toHaveScreenshot('settings-claude.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
});

test('progress what next', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/progress');
  await expect(page.getByTestId('rule-start')).toBeVisible();
  await snap(page, 'progress.png');
});

test('claude panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await withKey(page);
  await fakeClaude(page, [
    {
      text: 'Your cut kept the hand moving, but the 4p would have kept one more shape open.\n\nNext time, look for the tile that connects to the fewest others.',
    },
  ]);
  await page.goto(
    '/drills/play?source=generated&type=efficiency&difficulty=normal&length=1&seed=visual',
  );
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await page.getByTestId('claude-explain').click();
  await expect(page.getByTestId('claude-turn')).toHaveAttribute('data-status', 'done');
  const panel = page.getByTestId('claude-coach');
  await panel.scrollIntoViewIfNeeded();
  // The Explain click left the pointer over the panel; a hover state is not part of the picture.
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await expect(panel).toHaveScreenshot('claude-panel.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
});

// ---------------------------------------------------------------------------------------------
// [S06] Coached games and review. `e2e-24`: the scripted player's first decision is a mistake.
// ---------------------------------------------------------------------------------------------

test('game setup', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/play/new');
  await expect(page.getByTestId('setup-start')).toBeVisible();
  await snap(page, 'game-setup.png');
});

test('coach flag', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await startCoached(page, 'e2e-24', 'flag-live');
  await awaitPrompt(page);
  await answerPrompt(page);
  await expect(page.getByTestId('coach-flag')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await snap(page, 'coach-flag.png');
});

test('review', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await startCoached(page, 'e2e-24', 'silent');
  await playToEnd(page);
  await openReview(page);
  await expect(page.locator('mj-hand mj-tile.better')).toHaveCount(1);
  await page.waitForTimeout(500);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot('review.png', {
    mask: [...MOVING_PARTS, '[data-testid="review-meta"]'].map((selector) =>
      page.locator(selector),
    ),
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });

  // [S08] Games, with that game in it; its date is masked, as Review's is.
  await page.goto('/games');
  await expect(page.getByTestId('game-row')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot('games.png', {
    mask: [page.locator('[data-testid="game-row"] .when')],
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
  });
});

// ---------------------------------------------------------------------------------------------
// [S05] Drills. Each problem is a fixed seed, so each screen is the same on every run.
// ---------------------------------------------------------------------------------------------

function drill(type: string, seed: string): string {
  return `/drills/play?source=generated&type=${type}&difficulty=normal&length=1&seed=${seed}`;
}

async function openDrill(page: Page, type: string, seed: string): Promise<void> {
  await page.goto(drill(type, seed));
  await expect(page.locator('[data-testid="board-hand"] mj-tile').first()).toBeVisible({
    timeout: 30_000,
  });
}

test('drill setup', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto('/drills');
  await expect(page.getByTestId('drill-start')).toBeVisible();
  await snap(page, 'drill-setup.png');
});

test('drill: efficiency, asked and answered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await openDrill(page, 'efficiency', 'e2e-eff');
  await snap(page, 'drill-efficiency.png');
  await page.locator('[data-testid="board-hand"] [role="button"]').nth(2).click();
  await expect(page.getByTestId('efficiency-table')).toBeVisible();
  await snap(page, 'drill-efficiency-feedback.png');
});

test('drill: efficiency on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDrill(page, 'efficiency', 'e2e-eff');
  await snap(page, 'drill-phone.png');
});

test('drill: waits, answered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await openDrill(page, 'waits', 'e2e-waits');
  await page.getByTestId('wait-3m').click();
  await page.getByTestId('check-waits').click();
  await expect(page.getByTestId('waits-table')).toBeVisible();
  await snap(page, 'drill-waits-feedback.png');
});

test('drill: scoring, answered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await openDrill(page, 'scoring', 'e2e-score');
  const fields = page.locator('[data-testid^="pay-"]');
  for (let i = 0; i < (await fields.count()); i++) await fields.nth(i).fill('1000');
  await page.getByTestId('check-score').click();
  await expect(page.getByTestId('scoring-breakdown')).toBeVisible();
  await snap(page, 'drill-scoring-feedback.png');
});

test('drill: defense, answered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1800 });
  await openDrill(page, 'defense', 'e2e-def');
  const tiles = page.locator('[data-testid="board-hand"] [role="button"]');
  const picked = new Set<string>();
  for (const tile of await tiles.all()) {
    const face = (await tile.getAttribute('data-tile'))!;
    if (picked.has(face)) continue;
    picked.add(face);
    await tile.click();
    if (picked.size === 3) break;
  }
  await page.getByTestId('check-defense').click();
  await expect(page.getByTestId('defense-map')).toBeVisible();
  await snap(page, 'drill-defense-feedback.png');
});
