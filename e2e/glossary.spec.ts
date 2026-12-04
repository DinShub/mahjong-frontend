import { expect, test } from '@playwright/test';

import {
  awaitPrompt,
  consoleErrors,
  evidence,
  expectAccessible,
  startCoached,
} from './support/app';

/**
 * The glossary on the verdict card (TASKS M6.4; `SPEC.md` §10.1): a native popover behind a
 * *Terms* button on every coach bubble — a drill's result, a game's flag or hint, Review's card.
 */

test.describe.configure({ timeout: 180_000 });

const TERMS = ['Shanten', 'Ukeire', 'Genbutsu', 'Suji', 'Kabe', 'One-chance', 'Fu'];

test('a drill result: Terms opens the seven definitions; Escape and Close put focus back', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  await page.goto(
    '/drills/play?source=generated&type=efficiency&difficulty=normal&length=2&seed=glossary',
  );
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await expect(page.getByTestId('drill-result')).toBeVisible();

  const terms = page.getByTestId('coach-terms');
  const glossary = page.getByTestId('coach-glossary');
  await expect(glossary).toBeHidden();
  await terms.click();
  await expect(glossary).toBeVisible();
  await expect(glossary.locator('dt')).toHaveText(TERMS);
  await expect(page.getByTestId('coach-glossary-close')).toBeFocused();
  // It opens at its first term, though focus is on Close at the end of a list that may scroll.
  expect(await glossary.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(glossary.locator('dt').first()).toBeInViewport();
  await expectAccessible(page);
  await evidence(page, 'M6.4', 'glossary-drill');

  // Focus stays inside while it is open: Tab and Shift+Tab cycle, never reach the page it covers.
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('coach-glossary-close')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('coach-glossary-close')).toBeFocused();
  await expect(glossary).toBeVisible();

  // Escape closes it, and only it: the drill is still on its result.
  await page.keyboard.press('Escape');
  await expect(glossary).toBeHidden();
  await expect(terms).toBeFocused();
  await expect(page.getByTestId('drill-result')).toBeVisible();

  // Close does too; and a click outside (light dismiss).
  await terms.click();
  await page.getByTestId('coach-glossary-close').click();
  await expect(glossary).toBeHidden();
  await terms.click();
  await expect(glossary).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(glossary).toBeHidden();
  await expect(page.getByTestId('drill-result')).toBeVisible();
  expect(errors).toEqual([]);
});

test('in a game, Escape closes the glossary and does not reach the table', async ({ page }) => {
  const errors = consoleErrors(page);
  await startCoached(page, 'e2e-24', 'hint-on-request');
  await awaitPrompt(page);
  await page.getByTestId('hint').click();
  const hint = page.getByTestId('coach-hint');
  await expect(hint.getByTestId('coach-say')).toBeVisible({ timeout: 20_000 });

  // A tile half-chosen: on the table, Escape would put it back.
  const pick = page.locator('mj-hand mj-tile.better');
  await pick.click();
  await expect(pick).toHaveClass(/selected/);

  await hint.getByTestId('coach-terms').click();
  const glossary = hint.getByTestId('coach-glossary');
  await expect(glossary).toBeVisible();
  await expect(glossary.locator('dt')).toHaveText(TERMS);
  await evidence(page, 'M6.4', 'glossary-game');
  await page.keyboard.press('Escape');
  await expect(glossary).toBeHidden();
  // The table never saw it: the tile is still chosen, the hint still up.
  await expect(pick).toHaveClass(/selected/);
  await expect(hint).toBeVisible();
  // And once the glossary is shut, Escape is the table's again.
  await page.keyboard.press('Escape');
  await expect(pick).not.toHaveClass(/selected/);
  expect(errors).toEqual([]);
});
