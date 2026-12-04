import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  answerPrompt,
  awaitPrompt,
  board,
  consoleErrors,
  evidence,
  expectAccessible,
  myPond,
  openReview,
  playToEnd,
  startCoached,
  useSettings,
} from './support/app';

/**
 * Coached games (`TASKS.md` M4.1–M4.6, `SPEC.md` §7.3): the setup screen, the three coach modes,
 * the flag and take-back, the cards a game's mistakes make, and the Games list.
 *
 * Seeds, from `scripts/find-e2e-seeds.ts` (the same scripted player, headless):
 *
 * | Seed     | Human | First hand, in the player's decisions                              |
 * | -------- | ----- | ------------------------------------------------------------------ |
 * | `e2e-24` | East  | decision 0 is an efficiency `mistake` (a card); a win after 2      |
 * | `e2e-1`  | South | no slips at all in the first hand; a win after 8                   |
 */

test.describe.configure({ timeout: 180_000 });

const T0 = new Date('2026-12-04T09:00:00Z').getTime();
const DAY = 86_400_000;

/** My own concealed tiles, face up, in screen order. */
async function myTiles(page: Page): Promise<string[]> {
  return page
    .locator('mj-hand mj-tile:not([data-tile="back"])')
    .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-tile') ?? ''));
}

function allPondTiles(page: Page) {
  return page.locator('mj-pond mj-tile');
}

/** Nothing of the coach on screen: no flag, no hint, no Hint button. */
async function expectNoCoach(page: Page): Promise<void> {
  await expect(page.getByTestId('coach-flag')).toHaveCount(0);
  await expect(page.getByTestId('coach-hint')).toHaveCount(0);
  await expect(page.getByTestId('hint')).toHaveCount(0);
}

test.describe('game setup (M4.1)', () => {
  test('deals the game it describes, and does not change Settings', async ({ page }) => {
    const errors = consoleErrors(page);
    await useSettings(page, { fastBots: true });
    await page.goto('/');
    await page.getByTestId('play-game').click();
    await expect(page).toHaveURL(/\/play\/new$/);
    await expect(page.getByRole('heading', { level: 1, name: 'New game' })).toBeVisible();
    // Settings' defaults: silent, East only.
    await expect(page.getByTestId('coach-silent')).toBeChecked();
    await expect(page.getByTestId('length-tonpuusen')).toBeChecked();
    await expect(page.getByTestId('setup-abandons')).toHaveCount(0);
    await expectAccessible(page);

    await page.getByTestId('length-one-hand').check();
    await page.getByTestId('level-hard').check();
    await page.getByTestId('coach-hint-on-request').check();
    await expect(page.getByTestId('coach-note')).toContainText('Hint button');
    await evidence(page, 'M4.1', 'setup');
    await page.getByTestId('setup-start').click();

    await expect(page).toHaveURL(/\/play$/);
    await expect(board(page)).toBeVisible();
    await awaitPrompt(page);
    // Hint on request: the button is there on your turn.
    await expect(page.getByTestId('hint')).toBeVisible();

    // Back to setup with a game running: it says dealing again ends that one.
    await page.goto('/play/new');
    await expect(page.getByTestId('setup-abandons')).toBeVisible();

    // Settings still says silent: one game with hints is not a new default.
    await page.goto('/settings');
    await expect(page.getByTestId('coach-mode-silent')).toHaveAttribute('aria-checked', 'true');
    expect(errors).toEqual([]);
  });

  test('starts on the coach mode Settings names', async ({ page }) => {
    await page.goto('/settings');
    await page.getByTestId('coach-mode-flag-live').click();
    await expect(page.getByTestId('coach-mode-flag-live')).toHaveAttribute('aria-checked', 'true');
    await page.goto('/play/new');
    await expect(page.getByTestId('coach-flag-live')).toBeChecked();
    await page.reload();
    await expect(page.getByTestId('coach-flag-live')).toBeChecked();
  });
});

test.describe('silent (AC-G3)', () => {
  test('shows no coach during play, and every decision is in the review', async ({ page }) => {
    await startCoached(page, 'e2e-24', 'silent');
    await expectNoCoach(page);
    let decisions = 0;
    await playToEnd(page, async () => {
      decisions++;
      await expectNoCoach(page);
    });
    expect(decisions).toBeGreaterThan(0);

    await openReview(page);
    const items = page.getByTestId('timeline-item');
    await expect(items.first()).toBeVisible();
    const total = await items.count();
    // Every decision is there, graded or recorded as not graded.
    await expect(page.getByTestId('summary-graded')).toContainText(`of ${String(total)} decisions`);
    await evidence(page, 'M4.2', 'silent-review');
  });
});

test.describe('flag every mistake (AC-G5)', () => {
  test('flags the slip before the next bot acts; Take it back restores the position', async ({
    page,
  }) => {
    // e2e-24: the player's first decision is an efficiency mistake.
    await startCoached(page, 'e2e-24', 'flag-live');
    await awaitPrompt(page);
    const hand = await myTiles(page);
    const ponds = await allPondTiles(page).count();
    const mine = await myPond(page).count();

    expect(await answerPrompt(page)).toBe(true);
    const flag = page.getByTestId('coach-flag');
    await expect(flag).toBeVisible({ timeout: 20_000 });
    await expect(flag.getByTestId('coach-grade')).toContainText(/Mistake|Inaccuracy/);
    // The discard is on the table, and nothing after it: the bots wait on the flag.
    await expect(myPond(page)).toHaveCount(mine + 1);
    await page.waitForTimeout(1_500);
    await expect(allPondTiles(page)).toHaveCount(ponds + 1);
    // The flagged discard is ringed in the pond, and the better cut in the hand.
    await expect(page.locator('mj-pond mj-tile.flagged')).toHaveCount(1);
    await expect(page.locator('mj-hand mj-tile.better')).toHaveCount(1);
    // A keyboard player lands on the answer.
    await expect(page.getByTestId('keep-playing')).toBeFocused();
    // On a phone the card is taller than its box: its grade and both answers are still in view (S4).
    for (const id of ['coach-grade', 'take-back', 'keep-playing']) {
      await expect(flag.getByTestId(id)).toBeInViewport({ ratio: 0.9 });
    }
    await expectAccessible(page);
    await evidence(page, 'M4.4', 'flag');

    await page.getByTestId('take-back').click();
    await expect(flag).toHaveCount(0);
    await awaitPrompt(page);
    expect(await myTiles(page)).toEqual(hand);
    await expect(myPond(page)).toHaveCount(mine);
    await expect(page.getByTestId('practice-badge')).toBeVisible();
    await evidence(page, 'M4.4', 'taken-back');

    // It stays a practice game across a reload, and in Games.
    await page.reload();
    await awaitPrompt(page);
    await expect(page.getByTestId('practice-badge')).toBeVisible();
    await page.goto('/games');
    await expect(page.getByTestId('game-row').first().getByTestId('game-practice')).toBeVisible();
  });

  test('Keep playing lets the game go on', async ({ page }) => {
    await startCoached(page, 'e2e-24', 'flag-live');
    await awaitPrompt(page);
    const ponds = await allPondTiles(page).count();
    expect(await answerPrompt(page)).toBe(true);
    await expect(page.getByTestId('coach-flag')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('keep-playing').click();
    await expect(page.getByTestId('coach-flag')).toHaveCount(0);
    await expect
      .poll(async () => allPondTiles(page).count(), { timeout: 20_000 })
      .toBeGreaterThan(ponds + 1);
    await expect(page.getByTestId('practice-badge')).toHaveCount(0);
  });

  test('says nothing about a good move', async ({ page }) => {
    // e2e-1: no slips in the first hand's first decisions.
    await startCoached(page, 'e2e-1', 'flag-live');
    for (let step = 0; step < 3; step++) {
      expect(await answerPrompt(page, 10_000, true)).toBe(true);
      await expect(page.getByTestId('coach-flag')).toHaveCount(0);
    }
    // The flag comes from the worker after the answer, so "no flag" right after it proves little.
    // A table held on a flag never asks again: the next question is the proof for the third.
    await awaitPrompt(page);
    await expect(page.getByTestId('coach-flag')).toHaveCount(0);
  });
});

test.describe('hint on request (AC-G4)', () => {
  test('the hint is the verdict review shows for that decision', async ({ page }) => {
    await startCoached(page, 'e2e-24', 'hint-on-request');
    await awaitPrompt(page);

    await page.getByTestId('hint').click();
    const hint = page.getByTestId('coach-hint');
    await expect(hint.getByTestId('coach-say')).toBeVisible({ timeout: 20_000 });
    const grade = (await hint.getByTestId('coach-grade').innerText()).trim();
    const pick = page.locator('mj-hand mj-tile.better');
    await expect(pick).toHaveCount(1);
    const tile = (await pick.getAttribute('data-tile')) ?? '';
    await expect(hint.getByTestId('coach-say')).toContainText('cut the');
    // One hint per question.
    await expect(page.getByTestId('hint')).toBeDisabled();
    await evidence(page, 'M4.3', 'hint');

    // Take it: select, then confirm.
    await pick.click();
    await pick.click();
    await expect(hint).toHaveCount(0);

    await playToEnd(page);
    await openReview(page);
    const first = page.getByTestId('timeline-item').first();
    await first.click();
    await expect(first).toContainText(`cut ${tile}`);
    const card = page.getByTestId('review-card');
    await expect(card.getByTestId('coach-grade')).toHaveText(grade);
    await expect(card.getByTestId('review-hint')).toContainText(`Cut ${tile}`);
    await evidence(page, 'M4.3', 'hint-in-review');
  });
});

test.describe('cards and the Games list (AC-G7, AC-R5)', () => {
  test('a game’s mistakes become cards, and deleting the game keeps them', async ({ page }) => {
    await page.clock.setFixedTime(T0);
    await useSettings(page, { fastBots: true });
    await page.goto('/');
    await expect(page.getByTestId('due-empty')).toBeVisible();

    // e2e-24: decision 0 is a mistake that makes a card.
    await startCoached(page, 'e2e-24', 'silent');
    await playToEnd(page);
    await openReview(page);

    // A card is due the day after the mistake, as a drill's is.
    await page.goto('/');
    await expect(page.getByTestId('due-empty')).toBeVisible();
    await page.clock.setFixedTime(T0 + DAY + 60_000);
    await page.goto('/');
    const due = Number(await page.getByTestId('due-count').innerText());
    expect(due).toBeGreaterThan(0);
    await evidence(page, 'M4.5', 'home-game-cards-due');

    await page.goto('/games');
    const row = page.getByTestId('game-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('One hand');
    await expect(row).toContainText('Finished');
    await expect(row.getByTestId('game-place')).toBeVisible();
    await expectAccessible(page);

    // A delete asks first, and Escape is No.
    await evidence(page, 'M4.6', 'games-list');
    await row.getByTestId('game-delete').click();
    await expect(page.getByTestId('delete-confirm')).toBeVisible();
    await evidence(page, 'M4.6', 'delete-confirm');
    await expect(page.getByTestId('delete-no')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('delete-confirm')).toHaveCount(0);
    await expect(row).toHaveCount(1);

    await row.getByTestId('game-delete').click();
    await page.getByTestId('delete-yes').click();
    await expect(page.getByTestId('games-empty')).toBeVisible();
    // The row that had focus is gone; the keyboard keeps its place, here on the page (C9).
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await page.reload();
    await expect(page.getByTestId('games-empty')).toBeVisible();

    // The cards stay, and still open.
    await page.goto('/');
    await expect(page.getByTestId('due-count')).toHaveText(String(due));
    await page.getByTestId('review-due').click();
    await expect(page).toHaveURL(/\/drills\/play/);
    await expect(page.locator('[data-testid="board-hand"] mj-tile').first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('drill-title')).toHaveText('My mistakes');
    await evidence(page, 'M4.6', 'card-opens-after-delete');
  });
});
