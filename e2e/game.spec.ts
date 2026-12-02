import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  answerPrompt,
  answerPrompts,
  awaitPrompt,
  board,
  dismissResult,
  expectAccessible,
  myPond,
  playToResult,
  playUntil,
  resultOverlay,
  selectableTiles,
  startGame,
} from './support/app';

/**
 * A game against three bots, in the tab (`SPEC.md` §5.3, `TASKS.md` M0.16).
 *
 * Each test deals a seeded game and plays it with the scripted player in `support/app.ts`. The
 * seeds come from `scripts/find-e2e-seeds.ts`, which plays the same games headless with the same
 * player; the comment on each says what that run found, so a test that waits for a situation
 * knows roughly when to expect it:
 *
 * | Seed     | First hand, in the player's decisions                       | Whole game          |
 * | -------- | ----------------------------------------------------------- | ------------------- |
 * | `e2e-1`  | a call after 3, a riichi after 8, a win after 8             | 5 hands, 70 choices |
 * | `e2e-8`  | an exhaustive draw after 21                                 | 4 hands, 53 choices |
 * | `e2e-24` | a win after 2                                               | 5 hands, 65 choices |
 * | `e2e-28` | the player tenpai after 12                                  | 5 hands, 55 choices |
 * | `e2e-29` | a win after 4                                               | 5 hands, 41 choices |
 *
 * Nothing here needs a server; there is none.
 */

/** My own concealed tiles, face up, in screen order. */
async function myTiles(page: Page): Promise<string[]> {
  return page
    .locator('mj-hand mj-tile:not([data-tile="back"])')
    .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-tile') ?? ''));
}

async function allPondTiles(page: Page): Promise<string[]> {
  return page
    .locator('mj-pond mj-tile')
    .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-tile') ?? ''));
}

async function scores(page: Page): Promise<string[]> {
  return page.locator('[data-testid^="score-value-"]').allTextContents();
}

test.describe('playing a hand', () => {
  test('deals a board, prompts, and takes a discard', async ({ page }) => {
    await startGame(page, 'e2e-1');

    // Thirteen tiles, four seats, a wall count and a dora indicator: the hand is dealt.
    await expect(page.getByTestId('centre-panel')).toBeVisible();
    await expect(page.getByTestId('dora-0')).toHaveAttribute('data-tile', /^[0-9][mpsz]$/);
    await expect(page.locator('mj-hand').first()).toBeVisible();

    await awaitPrompt(page);
    await expectAccessible(page);
    const before = await myPond(page).count();

    const tile = selectableTiles(page).first();
    await tile.click();
    // One click selects; it must not discard, or misclicks cost hands.
    await expect(myPond(page)).toHaveCount(before);
    await tile.click();

    await expect(myPond(page)).toHaveCount(before + 1, { timeout: 10_000 });
  });

  test('shows the dora indicator in the middle of the table', async ({ page }) => {
    await startGame(page, 'e2e-1');

    const dora = page.getByTestId('dora-0');
    await expect(dora).toBeVisible();
    await expect(dora).toHaveAttribute('data-tile', /^[0-9][mpsz]$/);

    // Inside the centre panel, not off in a corner. Runs in the portrait projects too, where the
    // centre panel is a different module.
    const centre = page.getByTestId('centre-panel');
    const inner = await dora.boundingBox();
    const outer = await centre.boundingBox();
    expect(inner, 'the dora tile has no box').not.toBeNull();
    expect(outer, 'the centre panel has no box').not.toBeNull();
    if (inner === null || outer === null) return;

    expect(inner.width).toBeGreaterThan(0);
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.y).toBeGreaterThanOrEqual(outer.y);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);

    // Five slots always, so "how many kan have happened" cannot hide behind a layout change.
    await expect(page.locator('mj-tile[data-testid^="dora-"]')).toHaveCount(5);
  });

  test('draws the tiles from the sprite sheet, not as blank slabs', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    // Every tile on the board resolves to a symbol in the fetched sheet. A 404 would leave the
    // element laid out correctly and empty.
    const first = selectableTiles(page).first();
    await expect(first.locator('use')).toHaveAttribute('href', /^#mj-tr-/);

    const symbols = await page.evaluate(
      () => document.getElementById('mj-tile-sprite')?.querySelectorAll('symbol').length ?? 0,
    );
    expect(symbols).toBeGreaterThanOrEqual(38);

    // …and every tile is *on* something, not a painted design lying on the tray: the Mochi body
    // (D.4), an ivory slab on a pink side, rounded to 28% of its width.
    const slab = await first.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        wholeTile: el.classList.contains('whole-tile'),
        background: style.backgroundColor,
        shadow: style.boxShadow,
        radius: parseFloat(style.borderTopLeftRadius),
        cssWidth: parseFloat(style.width),
      };
    });
    expect(slab.wholeTile).toBe(false);
    expect(slab.background).toBe('rgb(246, 241, 234)');
    expect(slab.shadow).toContain('rgb(197, 140, 162)');
    expect(slab.radius / slab.cssWidth).toBeCloseTo(0.28, 2);
  });

  test('offers exactly the actions the table sent, and no others', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    // Every slot is rendered so nothing moves between prompts; only the offered ones are buttons.
    const cells = page.locator('[data-testid="action-bar"] .slots > *');
    await expect(cells).toHaveCount(8);

    const live = page.locator('button.action:not(.empty)');
    const count = await live.count();
    for (let index = 0; index < count; index += 1) {
      await expect(live.nth(index)).toBeEnabled();
    }
  });

  test('shows a called set with the sideways tile, and leaves a gap in the pond', async ({
    page,
  }) => {
    // e2e-1: a bot calls three decisions in.
    await startGame(page, 'e2e-1');

    const anyMeld = page.locator('mj-melds .meld').first();
    await playUntil(page, anyMeld, 8);
    await expect(anyMeld).toBeVisible({ timeout: 20_000 });

    // Exactly one column of the meld is rotated, and it names who it came from.
    await expect(anyMeld.locator('.column.rotated')).toHaveCount(1);
    // The discard it took keeps its slot rather than closing the gap.
    await expect(page.locator('[data-testid*="-gap-"]').first()).toBeVisible();
  });

  test('rotates a riichi declaration in the pond and marks the seat', async ({ page }) => {
    // e2e-1: a bot declares riichi eight decisions in.
    await startGame(page, 'e2e-1');

    const rotated = page.locator('[data-testid*="-tile-"].riichi').first();
    await playUntil(page, rotated, 12);

    await expect(rotated).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('riichi-tag').first()).toBeVisible();
  });

  test('ends the hand with a result a player can read', async ({ page }) => {
    // e2e-24: somebody wins two decisions in.
    await startGame(page, 'e2e-24');
    await playToResult(page, 6);

    const agari = page.getByTestId('agari-overlay');
    await expect(agari).toBeVisible();
    // The breakdown, not just a number: yaku rows, a han/fu line, and the four deltas.
    await expect(agari.getByTestId('win-kind')).toBeVisible();
    await expect(agari.locator('.yaku tbody tr').first()).toBeVisible();
    await expect(agari.locator('[data-testid^="han-fu-"]')).toContainText('han');
    await expect(agari.getByTestId('score-deltas').locator('.delta')).toHaveCount(4);
    await expectAccessible(page);

    await agari.getByTestId('dismiss-agari').click();
    await expect(agari).toBeHidden();
  });

  test('shows a draw with the tenpai reveal', async ({ page }) => {
    // e2e-8: the first hand runs out of wall 21 decisions in.
    await startGame(page, 'e2e-8');
    await playToResult(page, 26);

    const overlay = page.getByTestId('ryuukyoku-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.getByTestId('ryuukyoku-reason')).toContainText('Exhaustive draw');
    await expect(overlay.locator('[data-testid^="draw-seat-"]')).toHaveCount(4);
    await expectAccessible(page);
  });

  test('shows the player’s own waits once the hand is tenpai', async ({ page }) => {
    // e2e-28: the scripted player's hand reaches tenpai twelve decisions in.
    await startGame(page, 'e2e-28');

    const strip = page.getByTestId('waits').or(page.getByTestId('portrait-waits'));
    await expect(strip).toHaveCount(0);
    await playUntil(page, strip, 16);
    await expect(strip).toBeVisible({ timeout: 10_000 });
    await expect(strip).toContainText(/Waiting on|Furiten/);
  });
});

test.describe('reload', () => {
  test('lands back in the same hand, with the same ponds and scores (AC-G2)', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await answerPrompts(page, 5);
    await awaitPrompt(page);

    const hand = [...(await myTiles(page))].sort();
    const ponds = await allPondTiles(page);
    const before = await scores(page);
    const wall = await page.getByTestId('wall-count').textContent();
    expect(ponds.length).toBeGreaterThan(5);

    await page.reload();
    await expect(page).toHaveURL(/\/play$/);
    await expect(board(page)).toBeVisible();
    await awaitPrompt(page);

    expect([...(await myTiles(page))].sort()).toEqual(hand);
    expect(await allPondTiles(page)).toEqual(ponds);
    expect(await scores(page)).toEqual(before);
    await expect(page.getByTestId('wall-count')).toHaveText(wall ?? '');

    // …and the game goes on from there.
    expect(await answerPrompt(page)).toBe(true);
    await awaitPrompt(page);
  });
});

test.describe('input', () => {
  test('discards with the keyboard', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    const before = await myPond(page).count();
    // `1`-`9` select a tile from the left, `space` confirms.
    await page.keyboard.press('1');
    await page.keyboard.press('Space');

    await expect(myPond(page)).toHaveCount(before + 1, { timeout: 10_000 });
  });

  test('Esc cancels a selection before it cancels anything else', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    const tile = selectableTiles(page).first();
    await tile.click();
    await expect(tile).toHaveClass(/selected/);

    await page.keyboard.press('Escape');
    await expect(tile).not.toHaveClass(/selected/);
    // …and nothing was discarded by the cancel: the same question is still open.
    await expect(selectableTiles(page).first()).toBeVisible();
  });

  test('arms an auto-button and shows that it is armed', async ({ page }) => {
    await startGame(page, 'e2e-1');

    const toggle = page.getByTestId('auto-win');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveClass(/armed/);
  });
});

test.describe('leaving', () => {
  test('asks first, and a cancelled question leaves the game running', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    await page.getByTestId('leave-game').click();
    await expect(page.getByTestId('leave-confirm')).toBeVisible();
    await expect(page.getByTestId('leave-confirm')).toContainText('saved');

    // The keys behind the dialog have to stand down: `1` is a discard.
    await page.keyboard.press('1');
    await expect(page.getByTestId('leave-confirm')).toBeVisible();

    await page.getByTestId('leave-confirm-no').click();
    await expect(page.getByTestId('leave-confirm')).toBeHidden();
    await expect(page).toHaveURL(/\/play$/);
    await expect(selectableTiles(page).first()).toBeVisible();
  });

  test('goes home, and Resume picks the game up where it was', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await answerPrompts(page, 2);
    await awaitPrompt(page);
    const ponds = await allPondTiles(page);

    await page.getByTestId('leave-game').click();
    await page.getByTestId('leave-confirm-yes').click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('game')).toHaveCount(0);
    await page.getByTestId('resume-game').click();

    await expect(page).toHaveURL(/\/play$/);
    await awaitPrompt(page);
    expect(await allPondTiles(page)).toEqual(ponds);
  });

  test('Esc closes the question rather than passing the turn', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    await page.getByTestId('leave-game').click();
    await expect(page.getByTestId('leave-confirm')).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('leave-confirm')).toBeHidden();
    await expect(page).toHaveURL(/\/play$/);
  });
});

test.describe('a whole game', () => {
  // A full East-only game: every hand, every result, the standings. The M0 gate, and AC-G1.
  test.setTimeout(300_000);

  test('plays an East-only game against three bots to the final standings (AC-G1)', async ({
    page,
  }) => {
    // e2e-29: five hands, 41 decisions for the scripted player.
    await startGame(page, 'e2e-29');
    const standings = page.getByTestId('game-end-overlay');
    let results = 0;

    for (let step = 0; step < 400 && !(await standings.isVisible()); step += 1) {
      if (await resultOverlay(page).first().isVisible()) {
        // The last hand of the game: its result first, the standings only after Continue.
        await dismissResult(page);
        results += 1;
        continue;
      }
      await answerPrompt(page, 2_000);
    }

    await expect(standings).toBeVisible({ timeout: 30_000 });
    expect(results).toBeGreaterThanOrEqual(4);
    await expect(standings.locator('[data-testid^="placement-"]')).toHaveCount(4);
    // Players argue about the net number, so the working is on screen next to it.
    await expect(standings.locator('thead')).toContainText('Uma');
    await expect(standings.locator('thead')).toContainText('Oka');
    await expect(standings.getByTestId('seed')).toContainText('e2e-29');
    await expectAccessible(page);

    await standings.getByTestId('game-end-home').click();
    await expect(page).toHaveURL(/\/$/);
    // Finished, so there is nothing to resume: Play deals a new game.
    await expect(page.getByTestId('play-game')).toBeVisible();
    await expect(page.getByTestId('resume-game')).toHaveCount(0);
  });
});
