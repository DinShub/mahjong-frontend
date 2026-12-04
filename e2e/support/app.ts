import { mkdirSync } from 'node:fs';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/**
 * Helpers for driving the app the way a player does.
 *
 * Everything goes through the interface — no reaching into the store. The one thing set up behind
 * the interface is settings, before the page loads, and only the ones a test names.
 *
 * **[S02] No mock server.** The game is a `LocalTable` in the tab, so a test deals a seeded game
 * (`/play?seed=…`) and plays it with {@link answerPrompt}, a scripted player whose every choice
 * follows from what is on screen. A seeded game with a scripted player is the same game every
 * time, so a test can name the seed in which its situation happens and how many decisions in
 * (`scripts/find-e2e-seeds.ts` finds them, with the same player).
 */

/**
 * **[S08]** Whether the suite runs against a production build (`E2E_BASE_URL`: one served locally, or
 * the deployed site) rather than the dev server. A production build has no `__mjCoach` hook and no
 * `/dev/mochi` showcase (CI checks both are gone), so the tests that drive those skip themselves.
 */
export const AGAINST_A_BUILD = process.env['E2E_BASE_URL'] !== undefined;

/**
 * Every console error the page logs from now on, in an array the test reads at the end.
 *
 * **[S05] One is excused: a page's own document answered 404.** On GitHub Pages a deep link
 * (`/settings`, `/drills/play?…`) is served the app from `404.html` with status 404 — the SPA
 * fallback `deploy-pages.yml` sets up — and Chromium logs that as "Failed to load resource". The app
 * itself loads and works. Only a 404 on a URL the page navigated to is excused; any other failed
 * resource (a missing chunk, a font, a sprite) is still an error.
 */
export function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  const documents404 = new Set<string>();
  page.on('response', (response) => {
    if (response.status() === 404 && response.request().isNavigationRequest()) {
      documents404.add(response.url());
    }
  });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const from = message.location().url;
    if (message.text().includes('status of 404') && documents404.has(from)) return;
    errors.push(message.text());
  });
  return errors;
}

/** Settings to put in `localStorage` before the app boots, merged over whatever is there. */
export async function useSettings(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.addInitScript((values) => {
    const key = 'mj.settings.v1';
    const current = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(key, JSON.stringify({ ...current, ...values }));
  }, patch);
}

/**
 * Deal a seeded game and wait for the board.
 *
 * *Fast bots* is on, so a test waits on the game and never on a bot pretending to think. It
 * changes no bot's play (`LocalTable`), so the seed reports still hold.
 */
export async function startGame(page: Page, seed: string): Promise<void> {
  await useSettings(page, { fastBots: true });
  await page.goto(`/play?seed=${encodeURIComponent(seed)}`);
  // The seed leaves the address once the game exists, so a reload resumes rather than re-deals.
  await expect(page).toHaveURL(/\/play$/);
  await expect(board(page)).toBeVisible();
}

/** The board, in whichever layout the viewport asked for. */
export function board(page: Page): Locator {
  return page.locator('[data-testid="board"], [data-testid="board-portrait"]');
}

/**
 * Tiles in your own hand the current prompt allows you to discard.
 *
 * `role="button"` is the discriminator, not the absence of `aria-disabled`: a tile with no prompt
 * outstanding is an `img` and carries no disabled state at all.
 */
export function selectableTiles(page: Page): Locator {
  return page.locator('mj-hand [role="button"]:not([aria-disabled="true"])');
}

/** Your own pond, in either layout. */
export function myPond(page: Page): Locator {
  return page.locator('[data-testid*="pond-bottom-tile-"]');
}

/** Anything the current prompt lets the player touch. */
export function actionable(page: Page): Locator {
  return page.locator(
    'button.action:not(.empty), mj-hand [role="button"]:not([aria-disabled="true"])',
  );
}

/** A hand result waiting for *Continue*. */
export function resultOverlay(page: Page): Locator {
  return page.locator('[data-testid="agari-overlay"], [data-testid="ryuukyoku-overlay"]');
}

/**
 * Wait until the table is asking this seat for something, and return which question it is.
 *
 * The game screen carries the open prompt's id in `data-prompt`. Waiting on that rather than on a
 * button matters: the tiles of a turn just played stay on screen for a frame after it is answered,
 * and a helper that looked for "something clickable" would click them.
 */
export async function awaitPrompt(page: Page, timeout = 20_000): Promise<string> {
  const open = page.locator('[data-testid="game"][data-prompt]');
  await expect(open).toHaveCount(1, { timeout });
  await expect(actionable(page).first()).toBeVisible({ timeout });
  return (await open.getAttribute('data-prompt')) ?? '';
}

/**
 * Make one decision, the way `scripts/find-e2e-seeds.ts → scriptedAnswer` does: decline a call if
 * declining is offered, otherwise discard the leftmost tile the prompt allows; failing both, take
 * the first button. Waits until the table has taken the answer.
 *
 * A hand result on screen comes first: with `dismissResults` it is put away (and that counts as
 * the step), otherwise this returns `false` and leaves it for the caller to look at. Also `false`
 * when nothing was asked within `timeout`.
 */
export async function answerPrompt(
  page: Page,
  timeout = 10_000,
  dismissResults = false,
): Promise<boolean> {
  if (await resultOverlay(page).first().isVisible()) {
    if (!dismissResults) return false;
    await dismissResult(page);
    return true;
  }

  let id: string;
  try {
    id = await awaitPrompt(page, timeout);
  } catch {
    return false;
  }
  // The question can arrive while the last hand's result is still up (the board holds it until
  // Continue); the result is what the player deals with first.
  if (await resultOverlay(page).first().isVisible()) {
    if (!dismissResults) return false;
    await dismissResult(page);
    return true;
  }

  const pass = page.getByTestId('action-pass');
  const tile = selectableTiles(page).first();
  if (await pass.isVisible()) {
    await pass.click();
  } else if (await tile.isVisible()) {
    // Select, then confirm — the default two-click discard.
    await tile.click();
    await tile.click();
  } else {
    const button = page.locator('button.action:not(.empty)').first();
    if (!(await button.isVisible())) return false;
    await button.click();
    const variant = page.getByTestId('variant-0');
    if (await variant.isVisible()) await variant.click();
  }
  await expect(page.getByTestId('game')).not.toHaveAttribute('data-prompt', id);
  return true;
}

/** Answer `count` decisions, waiting for each. */
export async function answerPrompts(page: Page, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    expect(
      await answerPrompt(page, 10_000, true),
      `decision ${String(index + 1)} of ${String(count)}`,
    ).toBe(true);
  }
}

/** Keep answering until `target` shows up, or `maxPrompts` decisions have gone by. */
export async function playUntil(page: Page, target: Locator, maxPrompts = 30): Promise<void> {
  for (let index = 0; index < maxPrompts; index += 1) {
    if (await target.first().isVisible()) return;
    await answerPrompt(page, 3_000);
  }
}

/** Play until a hand result is on screen. */
export async function playToResult(page: Page, maxPrompts = 40): Promise<void> {
  await playUntil(page, resultOverlay(page), maxPrompts);
  await expect(resultOverlay(page).first()).toBeVisible({ timeout: 20_000 });
}

/** Put the current hand result away. */
export async function dismissResult(page: Page): Promise<void> {
  const button = page.locator('[data-testid="dismiss-agari"], [data-testid="dismiss-ryuukyoku"]');
  await button.first().click();
  await expect(resultOverlay(page)).toHaveCount(0);
}

/**
 * **[M6]** Write records into the browser's own `mahjong-trainer` database, then reload so the app
 * reads them. The page must already have opened the database once (any screen that reads storage —
 * Progress, Games, Home — does), so the stores exist at the app's own version and nothing here
 * creates or upgrades them.
 */
export async function seedDatabase(
  page: Page,
  stores: Partial<
    Record<'games' | 'decisions' | 'attempts' | 'srsCards' | 'curatedProgress', unknown[]>
  >,
): Promise<void> {
  await page.evaluate(async (data) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('mahjong-trainer');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const names = Object.keys(data);
    const transaction = db.transaction(names, 'readwrite');
    for (const name of names) {
      for (const record of data[name as keyof typeof data] ?? []) {
        transaction.objectStore(name).put(record);
      }
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  }, stores);
  await page.reload();
}

/** How many records each data store of `mahjong-trainer` holds, read straight from the browser. */
export async function storeCounts(page: Page): Promise<Record<string, number>> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('mahjong-trainer');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const out: Record<string, number> = {};
    for (const name of ['games', 'decisions', 'attempts', 'srsCards', 'curatedProgress']) {
      out[name] = await new Promise<number>((resolve, reject) => {
        const count = db.transaction(name, 'readonly').objectStore(name).count();
        count.onsuccess = () => resolve(count.result);
        count.onerror = () => reject(count.error);
      });
    }
    db.close();
    return out;
  });
}

/** **[L.11]** Every record of one store, from the browser's own IndexedDB, sorted by id. */
export async function readStore(page: Page, name: string): Promise<{ id: string }[]> {
  return page.evaluate(async (store) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('mahjong-trainer');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const records = await new Promise<{ id: string }[]>((resolve, reject) => {
      const all = db.transaction(store, 'readonly').objectStore(store).getAll();
      all.onsuccess = () => resolve(all.result as { id: string }[]);
      all.onerror = () => reject(all.error);
    });
    db.close();
    return records.sort((a, b) => a.id.localeCompare(b.id));
  }, name);
}

/**
 * A screenshot for the sprint's evidence folder, when `EVIDENCE_DIR` is set; nothing otherwise.
 * JPEG at CSS pixels, one per project: evidence is for reading, not diffing (the S05 review).
 */
export async function evidence(page: Page, task: string, name: string): Promise<void> {
  const root = process.env['EVIDENCE_DIR'];
  if (root === undefined || root === '') return;
  const dir = `${root}/${task}`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({
    path: `${dir}/${name}-${test.info().project.name}.jpg`,
    type: 'jpeg',
    quality: 70,
    scale: 'css',
    fullPage: true,
  });
}

export type CoachMode = 'silent' | 'hint-on-request' | 'flag-live';

/**
 * **[M4]** Deal a seeded game with a setup (`/play?seed=…&length=…&coach=…`, which the setup screen
 * also builds): one hand by default, so a test reaches the standings — and the review — quickly.
 */
export async function startCoached(
  page: Page,
  seed: string,
  coach: CoachMode,
  length: 'one-hand' | 'tonpuusen' = 'one-hand',
): Promise<void> {
  await useSettings(page, { fastBots: true });
  await page.goto(`/play?seed=${encodeURIComponent(seed)}&length=${length}&coach=${coach}`);
  await expect(page).toHaveURL(/\/play$/);
  await expect(board(page)).toBeVisible();
}

/** The final standings. */
export function standings(page: Page): Locator {
  return page.getByTestId('game-end-overlay');
}

/**
 * **[M4]** Play the scripted player to the final standings, putting each hand's result away.
 * `each` runs after every step, for a test that checks something all the way through.
 */
export async function playToEnd(
  page: Page,
  each: () => Promise<void> = () => Promise.resolve(),
  maxSteps = 200,
): Promise<void> {
  for (let step = 0; step < maxSteps && !(await standings(page).isVisible()); step += 1) {
    if (await resultOverlay(page).first().isVisible()) {
      await dismissResult(page);
    } else {
      await answerPrompt(page, 2_000);
    }
    await each();
  }
  await expect(standings(page)).toBeVisible({ timeout: 30_000 });
}

/** **[M4]** From the standings to the game's review, and wait for it to be graded. */
export async function openReview(page: Page): Promise<string> {
  await standings(page).getByTestId('game-end-review').click();
  await expect(page).toHaveURL(/\/review\/[^/]+$/);
  await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
  return page.url().split('/review/')[1] ?? '';
}

/**
 * Violations that are already ticketed, excused by rule **and** element.
 *
 * An entry excuses only the nodes its selector matches, so the same rule failing anywhere else
 * still fails the test. Each one names the task that removes it; when that task lands, its entry
 * goes, and the check holds the fix in place.
 */
const KNOWN_VIOLATIONS: { rule: string; target: RegExp; until: string }[] = [
  // Empty since M4: the portrait hand (A11Y-05, M4.10) and the portrait controls (A11Y-04, M4.9)
  // were its last two entries.
];

function excused(rule: string, target: string): boolean {
  return KNOWN_VIOLATIONS.some((known) => known.rule === rule && known.target.test(target));
}

/**
 * Accessibility, on whatever is on screen now (TEST-01).
 *
 * Fails on a *serious* or *critical* axe violation, which is the bar `SPEC.md` §9 sets, apart
 * from the ticketed ones in {@link KNOWN_VIOLATIONS}. The violations are listed in the failure,
 * one line each, so the report says what to fix.
 */
export async function expectAccessible(page: Page): Promise<void> {
  // The hand-transition card dims the whole board for 400 ms. Checked under it, axe cannot measure
  // contrast and reports nothing; it once hid a real 3.9:1 pair that way. Check the board itself.
  await expect(page.locator('mj-hand-transition')).toHaveCount(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      ...violation,
      nodes: violation.nodes.filter(
        (node) => !excused(violation.id, node.target.map(String).join(' ')),
      ),
    }))
    .filter((violation) => violation.nodes.length > 0);
  expect(
    blocking.map(
      (violation) =>
        `${violation.impact ?? '?'} ${violation.id}: ${violation.help} — ${violation.nodes
          .slice(0, 3)
          .map((node) => node.target.join(' '))
          .join(', ')}`,
    ),
  ).toEqual([]);
}
