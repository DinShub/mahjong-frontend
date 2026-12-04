import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  awaitPrompt,
  consoleErrors,
  evidence,
  expectAccessible,
  openReview,
  playToEnd,
  startCoached,
} from './support/app';

/**
 * Review (`TASKS.md` M4.7, M4.8, `SPEC.md` §7.4): a finished game replayed from its stored actions,
 * every decision graded, on the replay viewer. AC-R1 to AC-R4 against the running app; AC-R5 (delete
 * from Games) is in `coached.spec.ts`.
 *
 * `e2e-24` (`scripts/find-e2e-seeds.ts`): the scripted player's first decision is an efficiency
 * `mistake`, and the hand — one hand is the whole game here — is won two decisions in.
 */

test.describe.configure({ timeout: 180_000 });

const FAULTS = ['inaccuracy', 'mistake', 'wrong'];

function items(page: Page) {
  return page.getByTestId('timeline-item');
}

async function grades(page: Page): Promise<string[]> {
  return items(page).evaluateAll((list) =>
    list.map((item) => item.getAttribute('data-grade') ?? ''),
  );
}

/** Opponents' concealed tiles drawn face down, in either layout. */
function hiddenTiles(page: Page) {
  return page.locator('[data-testid^="seat-"][data-testid$="-hand"] mj-tile[data-tile="back"]');
}

async function finishedGame(page: Page): Promise<string> {
  await startCoached(page, 'e2e-24', 'silent');
  await playToEnd(page);
  return openReview(page);
}

test.describe('review', () => {
  test('opens on the scripted mistake, with the better discard on the card and the board (AC-R1)', async ({
    page,
  }) => {
    const errors = consoleErrors(page);
    await finishedGame(page);

    // Opened on the first slip: the player's first decision.
    const opened = items(page).first();
    await expect(opened).toHaveAttribute('aria-pressed', 'true');
    await expect(opened).toHaveAttribute('data-grade', 'mistake');
    await expect(opened).toContainText('East 1');
    await expect(opened).toContainText(/cut \d[mpsz]/);

    const card = page.getByTestId('review-card');
    await expect(card.getByTestId('coach-grade')).toContainText('Mistake');
    await expect(card.getByTestId('coach-say')).toBeVisible();
    // The better discard: on the card's chips, and ringed in the hand on the board.
    await expect(card.getByTestId('coach-cuts')).toBeVisible();
    await expect(page.locator('mj-hand mj-tile.better')).toHaveCount(1);
    await expect(page.getByTestId('this-one')).toBeVisible();

    await expect(page.getByTestId('summary-graded')).toContainText('decisions graded');
    await expect(page.getByTestId('count-mistake')).toBeVisible();
    await expect(page.getByTestId('summary-efficiency')).toContainText('%');
    await expectAccessible(page);
    await evidence(page, 'M4.7', 'review-opened-on-mistake');

    // What review shows is stored: a reload reads the same grades back.
    const before = await grades(page);
    await page.reload();
    await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
    expect(await grades(page)).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('Mistakes only keeps the slips and nothing else (AC-R2)', async ({ page }) => {
    await finishedGame(page);
    const all = await grades(page);
    const slips = all.filter((grade) => FAULTS.includes(grade));
    expect(slips.length).toBeGreaterThan(0);

    await page.getByTestId('mistakes-only').check();
    await expect.poll(async () => grades(page)).toEqual(slips);
    await evidence(page, 'M4.7', 'mistakes-only');

    await page.getByTestId('mistakes-only').uncheck();
    await expect.poll(async () => grades(page)).toEqual(all);
  });

  test('a decision moves the board to it, and Show all hands changes no verdict (AC-R3)', async ({
    page,
  }) => {
    await finishedGame(page);
    const position = page.getByTestId('replay-position');
    const before = await position.innerText();
    const last = items(page).last();
    await last.click();
    await expect(last).toHaveAttribute('aria-pressed', 'true');
    await expect(position).not.toHaveText(before);

    const verdicts = await grades(page);
    const card = await page.getByTestId('review-card').innerText();
    expect(await hiddenTiles(page).count()).toBeGreaterThan(0);

    await page.getByTestId('show-all-hands').check();
    await expect(hiddenTiles(page)).toHaveCount(0);
    expect(await grades(page)).toEqual(verdicts);
    expect(await page.getByTestId('review-card').innerText()).toEqual(card);
    await evidence(page, 'M4.7', 'show-all-hands');

    await page.getByTestId('show-all-hands').uncheck();
    await expect.poll(async () => hiddenTiles(page).count()).toBeGreaterThan(0);
  });

  test('the result overlay’s Continue works (AC-R4)', async ({ page }) => {
    await finishedGame(page);
    const scrub = page.getByTestId('replay-scrub');
    await scrub.fill((await scrub.getAttribute('max')) ?? '0');
    const overlay = page.locator(
      '[data-testid="agari-overlay"], [data-testid="ryuukyoku-overlay"]',
    );
    await expect(overlay).toBeVisible();
    await evidence(page, 'M4.8', 'result-in-review');

    await page.locator('[data-testid="dismiss-agari"], [data-testid="dismiss-ryuukyoku"]').click();
    await expect(overlay).toHaveCount(0);
    // The review is usable again: the timeline answers.
    await items(page).first().click();
    await expect(items(page).first()).toHaveAttribute('aria-pressed', 'true');
  });

  test('Back from the review of a game just played deals nothing (C1)', async ({ page }) => {
    // The standings' *Review this game* replaces `/play` in the history. Back used to land on
    // `/play`, which, with nothing to resume, dealt an East-only game nobody chose.
    await page.goto('/');
    await finishedGame(page);
    await page.getByTestId('back').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('resume-game')).toHaveCount(0);
    await page.goto('/games');
    await expect(page.getByTestId('game-row')).toHaveCount(1);
    await expect(page.getByTestId('game-resume')).toHaveCount(0);

    // A bare `/play` with nothing to resume is the setup screen.
    await page.goto('/play');
    await expect(page).toHaveURL(/\/play\/new$/);
    await expect(page.getByTestId('setup-start')).toBeVisible();
  });

  test('opens from Games, and back returns there', async ({ page }) => {
    const id = await finishedGame(page);
    await page.goto('/games');
    await page.getByTestId('game-review').click();
    await expect(page).toHaveURL(new RegExp(`/review/${id}$`));
    await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(page).toHaveURL(/\/games$/);
  });

  test('a game still being played is resumed, not reviewed; an unknown one says so', async ({
    page,
  }) => {
    await startCoached(page, 'e2e-24', 'silent');
    await awaitPrompt(page);
    await page.goto('/games');
    const id = await page.getByTestId('game-row').first().getAttribute('data-game-id');
    await expect(page.getByTestId('game-resume')).toBeVisible();

    await page.goto(`/review/${id ?? ''}`);
    await expect(page.getByTestId('review-unfinished')).toBeVisible();
    await expect(page.getByTestId('show-all-hands')).toHaveCount(0);
    await page.getByRole('link', { name: 'Resume it' }).click();
    await expect(page).toHaveURL(/\/play$/);
    await awaitPrompt(page);

    await page.goto('/review/no-such-game');
    await expect(page.getByTestId('review-missing')).toBeVisible();
    await expectAccessible(page);
  });
});
