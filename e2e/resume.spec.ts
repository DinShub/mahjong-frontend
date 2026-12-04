import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import {
  consoleErrors,
  evidence,
  expectAccessible,
  openReview,
  playToEnd,
  startCoached,
  storeCounts,
} from './support/app';
import { fakeClaude, withKey } from './support/claude';

/**
 * **[S10, L.8, `SPEC.md` A34]** Back comes back: a drill session (AC-D9) and a review (AC-R6)
 * stand where the learner left them after a trip to Settings, a reload, or Back and Forward through
 * other pages; a fresh visit starts at the start, as it always did.
 *
 * Nothing about the app is mocked. Claude's API is, for the failure that offers *Open Settings*
 * (`support/claude.ts`): what is proved here is the page coming back, not Claude.
 */

/** The drill places the tab keeps, by storage: their keys (the run ids and the index). */
async function keptKeys(page: Page): Promise<{ session: string[]; local: string[] }> {
  return page.evaluate(() => {
    const keys = (storage: Storage) =>
      Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '').filter(
        (key) => key.startsWith('mj.drill-run.') || key === 'mj.drill-runs',
      );
    return { session: keys(sessionStorage), local: keys(localStorage) };
  });
}

function sessionUrl(query: Record<string, string>): string {
  return `/drills/play?${new URLSearchParams(query).toString()}`;
}

function generated(type: string, seed: string, length = '3'): string {
  return sessionUrl({ source: 'generated', type, difficulty: 'normal', length, seed });
}

const session = (page: Page): Locator => page.getByTestId('drill-session');
const problem = (page: Page): Locator => page.getByTestId('drill-problem');
const result = (page: Page): Locator => page.getByTestId('drill-result');
const progress = (page: Page): Locator => page.getByTestId('drill-progress');

async function openSession(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
}

/** Answer the efficiency problem on screen with its first tile, and wait for the save. */
async function answerEfficiency(page: Page): Promise<void> {
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await expect(result(page)).toBeVisible();
  await expect(result(page)).toHaveAttribute('data-saved', 'true');
}

/** *Not tenpai* on a generated waits problem: always wrong, so always a card. */
async function answerWaitsWrong(page: Page): Promise<void> {
  await page.getByTestId('not-tenpai').click();
  await page.getByTestId('check-waits').click();
  await expect(result(page)).toHaveAttribute('data-correct', 'false');
  await expect(result(page)).toHaveAttribute('data-saved', 'true');
}

async function next(page: Page): Promise<void> {
  await page.getByTestId('drill-next').click();
}

test('a drill session: Open Settings from a Claude failure, then Back, is the same problem (AC-D9)', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  await withKey(page);
  await fakeClaude(page, [{ status: 401, type: 'authentication_error' }]);
  await openSession(page, generated('efficiency', 'e2e-resume'));
  await expect(session(page)).toHaveAttribute('data-resumed', 'false');
  await answerEfficiency(page);
  await next(page);
  await expect(progress(page)).toHaveText('Problem 2 of 3');
  const second = await problem(page).getAttribute('data-problem-id');
  await answerEfficiency(page);
  const heading = await page.getByTestId('drill-result-heading').textContent();
  // The place is the tab's own: in session storage (one run and its index), none in local storage.
  const kept = await keptKeys(page);
  expect(kept.session).toHaveLength(2);
  expect(kept.local).toEqual([]);

  // Claude turns the key down; the failure offers Settings, and says Back returns.
  await page.getByTestId('claude-explain').click();
  await expect(page.getByTestId('claude-error')).toContainText('Claude rejected this key.');
  await expect(page.getByTestId('claude-settings-back')).toHaveText('(Back returns here)');
  await evidence(page, 'L.8', 'drill-before-settings');
  await page.getByTestId('claude-settings-link').click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('settings')).toBeVisible();

  // Back: the same problem, graded, with its result; Claude's panel is empty again (A10).
  await page.goBack();
  await expect(page).toHaveURL(/\/drills\/play\?/);
  await expect(session(page)).toHaveAttribute('data-resumed', 'true');
  await expect(session(page)).toHaveAttribute('data-phase', 'graded');
  await expect(progress(page)).toHaveText('Problem 2 of 3');
  await expect(problem(page)).toHaveAttribute('data-problem-id', second!);
  await expect(page.getByTestId('drill-result-heading')).toHaveText(heading!);
  await expect(result(page).getByTestId('coach-say')).toBeVisible();
  await expect(page.getByTestId('claude-explain')).toBeVisible();
  await expect(page.getByTestId('claude-error')).toHaveCount(0);
  await expectAccessible(page);
  await evidence(page, 'L.8', 'drill-back-from-settings');

  // A reload of the same entry stands there too; then on to problem 3, unanswered.
  await page.reload();
  await expect(progress(page)).toHaveText('Problem 2 of 3', { timeout: 30_000 });
  await expect(session(page)).toHaveAttribute('data-phase', 'graded');
  await next(page);
  await expect(progress(page)).toHaveText('Problem 3 of 3');
  await page.reload();
  await expect(progress(page)).toHaveText('Problem 3 of 3', { timeout: 30_000 });
  await expect(session(page)).toHaveAttribute('data-phase', 'answering');
  await expect(result(page)).toHaveCount(0);

  // The summary counts all three answers, the two from before the trip included.
  await answerEfficiency(page);
  await next(page);
  await expect(page.getByTestId('drill-score')).toContainText(/\b\d of 3 right\./);
  expect(errors.filter((e) => !e.includes('401'))).toEqual([]);
});

test('each visit is its own session: a fresh one starts at problem 1, Back and Forward keep both', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const url = generated('waits', 'e2e-resume-w');
  await openSession(page, url);
  await answerWaitsWrong(page);
  await next(page);
  await expect(progress(page)).toHaveText('Problem 2 of 3');

  // Away, then the same address again: a new visit, a new session (as before L.8).
  await page.goto('/settings');
  await expect(page.getByTestId('settings')).toBeVisible();
  await openSession(page, url);
  await expect(session(page)).toHaveAttribute('data-resumed', 'false');
  await expect(progress(page)).toHaveText('Problem 1 of 3');

  // Back through Settings to the first visit: problem 2, unanswered.
  await page.goBack();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.goBack();
  await expect(progress(page)).toHaveText('Problem 2 of 3', { timeout: 30_000 });
  await expect(session(page)).toHaveAttribute('data-resumed', 'true');
  await expect(session(page)).toHaveAttribute('data-phase', 'answering');
  await expect(page.getByTestId('not-tenpai')).not.toHaveAttribute('aria-pressed', 'true');

  // Forward to the second visit: its own place, problem 1.
  await page.goForward();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.goForward();
  await expect(progress(page)).toHaveText('Problem 1 of 3', { timeout: 30_000 });
  await evidence(page, 'L.8', 'drill-two-visits');
  expect(errors).toEqual([]);
});

const T0 = new Date('2026-12-03T09:00:00Z').getTime();
const DAY = 86_400_000;

test('after Reset everything, Back does not bring a My mistakes session back, nor its cards', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  await page.clock.setFixedTime(T0);
  for (const seed of ['e2e-resume-a', 'e2e-resume-b']) {
    await openSession(page, generated('waits', seed, '1'));
    await answerWaitsWrong(page);
  }
  await page.clock.setFixedTime(T0 + DAY + 60_000);
  await openSession(page, sessionUrl({ source: 'mistakes', type: 'mixed', length: '10' }));
  await expect(progress(page)).toHaveText('Problem 1 of 2');
  await answerWaitsWrong(page);
  await next(page);
  await expect(progress(page)).toHaveText('Problem 2 of 2');

  await page.goto('/settings');
  await page.getByTestId('data-reset').click();
  await page.getByTestId('reset-yes').click();
  await expect(page.getByTestId('data-result')).toContainText('Everything is reset');
  expect((await storeCounts(page))['srsCards']).toBe(0);
  // The tab's kept places went with everything else: no cards or answers left in it.
  expect(await keptKeys(page)).toEqual({ session: [], local: [] });

  // The kept place is from before the reset: the session starts fresh, and nothing is due.
  await page.goBack();
  await expect(page.getByTestId('drill-empty')).toContainText('Nothing is due', {
    timeout: 30_000,
  });
  await expect(session(page)).toHaveAttribute('data-resumed', 'false');
  expect((await storeCounts(page))['srsCards']).toBe(0);
  await evidence(page, 'L.8', 'mistakes-after-reset');
  expect(errors).toEqual([]);
});

test('a review: Back and a reload open on the same decision and toggles; a fresh visit on the first slip (AC-R6)', async ({
  page,
}) => {
  // A whole game is played first.
  test.setTimeout(180_000);
  const errors = consoleErrors(page);
  await withKey(page);
  await fakeClaude(page, [{ status: 401, type: 'authentication_error' }]);
  await startCoached(page, 'e2e-24', 'silent');
  await playToEnd(page);
  const id = await openReview(page);
  const items = page.getByTestId('timeline-item');
  const firstSlip = await items.first().getAttribute('data-action-index');
  await expect(items.first()).toHaveAttribute('aria-pressed', 'true');

  // The last graded decision, every hand shown, the slips only.
  const graded = page.locator('[data-testid="timeline-item"]:not([data-grade="none"])');
  const chosen = graded.last();
  const index = (await chosen.getAttribute('data-action-index'))!;
  expect(index).not.toBe(firstSlip);
  await chosen.click();
  await page.getByTestId('show-all-hands').check();
  await page.getByTestId('mistakes-only').check();

  async function expectKept(): Promise<void> {
    await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('mistakes-only')).toBeChecked();
    await expect(page.getByTestId('show-all-hands')).toBeChecked();
    await expect(page.getByTestId('review-card')).toBeVisible();
    // The kept decision is on the board even with Mistakes only hiding it from the list.
    await page.getByTestId('mistakes-only').uncheck();
    await expect(
      page.locator(`[data-testid="timeline-item"][data-action-index="${index}"]`),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mistakes-only').check();
  }

  // Leave from the card's Claude failure, then Back.
  await page.getByTestId('review-card').getByTestId('claude-explain').click();
  await expect(page.getByTestId('claude-error')).toContainText('Claude rejected this key.');
  await page.getByTestId('claude-settings-link').click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/review/${id}$`));
  await expectKept();
  // Claude's panel comes back empty (A10): Explain is offered again, the failure is gone.
  await expect(page.getByTestId('review-card').getByTestId('claude-explain')).toBeVisible();
  await expect(page.getByTestId('claude-error')).toHaveCount(0);
  await expectAccessible(page);
  await evidence(page, 'L.8', 'review-back-from-settings');

  await page.reload();
  await expectKept();

  // A fresh visit from Games: the first slip, toggles off.
  await page.goto('/games');
  await page
    .locator(`[data-testid="game-row"][data-game-id="${id}"]`)
    .getByTestId('game-review')
    .click();
  await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('mistakes-only')).not.toBeChecked();
  await expect(page.getByTestId('show-all-hands')).not.toBeChecked();
  await expect(items.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(items.first()).toHaveAttribute('data-action-index', firstSlip!);

  // Back past Games to the first visit: its kept place. Forward to the second: its own.
  await page.goBack();
  await expect(page).toHaveURL(/\/games$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/review/${id}$`));
  await expectKept();
  await page.goForward();
  await expect(page).toHaveURL(/\/games$/);
  await page.goForward();
  await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('mistakes-only')).not.toBeChecked();
  await expect(page.getByTestId('show-all-hands')).not.toBeChecked();
  await expect(items.first()).toHaveAttribute('data-action-index', firstSlip!);
  await expect(items.first()).toHaveAttribute('aria-pressed', 'true');
  expect(errors.filter((e) => !e.includes('401'))).toEqual([]);
});
