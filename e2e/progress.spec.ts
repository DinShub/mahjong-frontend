import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { progressFixture } from '../src/app/features/progress/progress.fixture';

import { consoleErrors, evidence, expectAccessible, seedDatabase } from './support/app';

/**
 * Progress in the running app (TASKS M6.1; `SPEC.md` §7.5; AC-P1, AC-P2): the fixture database
 * from `progress.fixture.ts`, written into the browser's own IndexedDB, read back by the real
 * screen, compared with the hand count. The same fixture backs the unit test.
 */

const cell = (page: Page, skill: string, window: 'last50' | 'last200') =>
  page.getByTestId(`accuracy-${skill}`).getByTestId(window);

test('AC-P1: the numbers on screen match the hand count over the fixture database', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  await page.goto('/progress');
  await expect(page.getByTestId('boxes-empty')).toBeVisible();

  const now = Date.now();
  const fixture = progressFixture(now);
  await seedDatabase(page, {
    attempts: fixture.attempts,
    decisions: fixture.decisions,
    srsCards: fixture.cards,
  });

  const { expected } = fixture;
  for (const [skill, want] of Object.entries(expected.skills)) {
    for (const window of ['last50', 'last200'] as const) {
      await expect(cell(page, skill, window), `${skill} ${window}`).toHaveText(
        want[window] ?? 'none yet',
        { useInnerText: false },
      );
    }
  }
  for (const [index, count] of expected.boxes.entries()) {
    await expect(page.getByTestId(`box-${String(index + 1)}`).locator('b')).toHaveText(
      String(count),
    );
  }
  await expect(page.getByTestId('box-mastered').locator('b')).toHaveText(String(expected.mastered));
  await expect(page.getByTestId('boxes-due')).toHaveText(
    `${String(expected.due)} cards are due now, of ${String(expected.total)} in all.`,
  );
  // What next reads the same numbers.
  await expect(page.getByTestId('rule-reason')).toHaveText(
    'Waits is your weakest skill: 3 of 7 right (43%) over your last 7 answers.',
  );
  await expectAccessible(page);
  await evidence(page, 'M6.1', 'progress-fixture');

  // AC-P2: What next ends in a button that starts a real session…
  await page.getByTestId('rule-start').click();
  await expect(page).toHaveURL(/\/drills\/play\?source=generated&type=waits&difficulty=easy/);
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  // …and Back comes back to the same numbers.
  await page.goBack();
  await expect(page).toHaveURL(/\/progress$/);
  await expect(cell(page, 'efficiency', 'last200')).toHaveText('58% 115 of 200', {
    useInnerText: false,
  });

  // The review button opens exactly the cards due, in one session.
  await page.getByTestId('boxes-review').click();
  await expect(page).toHaveURL(/source=mistakes&type=mixed&length=3/);
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('board-hand')).toBeVisible();

  expect(errors).toEqual([]);
});

test('a first visit shows every zero state, and still a button', async ({ page }) => {
  await page.goto('/progress');
  for (const skill of ['efficiency', 'waits', 'scoring', 'defense', 'game']) {
    await expect(cell(page, skill, 'last50')).toHaveText('none yet');
    await expect(cell(page, skill, 'last200')).toHaveText('none yet');
  }
  await expect(page.getByTestId('boxes-empty')).toBeVisible();
  await expect(page.getByTestId('rule-start')).toBeVisible();
  await expectAccessible(page);
  // 360 px: the table fits; nothing scrolls sideways.
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.scrollingElement?.scrollWidth ?? 0,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
});
