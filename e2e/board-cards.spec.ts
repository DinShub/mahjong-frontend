import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  answerPrompts,
  awaitPrompt,
  board,
  evidence,
  expectAccessible,
  myPond,
  playUntil,
  selectableTiles,
  startGame,
} from './support/app';

/**
 * The board cards M4 took on (`TASKS.md` M4.9–M4.20), each checked in the browser where a browser
 * is what can show it. The layout cards (UX-06) are also held by `board-layout.spec.ts`, and the
 * look of the rest by the visual baselines.
 *
 * | Seed     | What it has                                                            |
 * | -------- | ---------------------------------------------------------------------- |
 * | `e2e-1`  | a call after 3 decisions; a riichi after 8                             |
 * | `e2e-10` | the player is offered two or more chi at decision 4                    |
 * | `e2e-13` | …at decisions 9 and 13, in the first hand                              |
 * | `e2e-28` | the player is offered a riichi at decision 12                          |
 */

function prompt(page: Page) {
  return page.locator('[data-testid="game"][data-prompt]');
}

test.describe('the keyboard (UX-01, UX-02, UX-03)', () => {
  test('Space and Enter on a focused control press it, and do not discard a selected tile (UX-01)', async ({
    page,
  }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);
    const pond = await myPond(page).count();
    const tile = selectableTiles(page).first();
    await tile.click();
    await expect(tile).toHaveClass(/selected/);

    const autoWin = page.getByTestId('auto-win');
    await autoWin.focus();
    await page.keyboard.press('Space');
    await expect(autoWin).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Enter');
    await expect(autoWin).toHaveAttribute('aria-pressed', 'false');
    await expect(myPond(page)).toHaveCount(pond);

    await page.getByTestId('leave-game').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('leave-confirm')).toBeVisible();
    await expect(myPond(page)).toHaveCount(pond);
    await page.keyboard.press('Escape');

    // The board's own keys still work once focus is back on the board.
    await expect(page.getByTestId('leave-confirm')).toBeHidden();
    await tile.click();
    await expect(myPond(page)).toHaveCount(pond + 1, { timeout: 10_000 });
  });

  test('Escape closes the chi chooser and keeps the call open (UX-02)', async ({ page }) => {
    await startGame(page, 'e2e-10');
    await answerPrompts(page, 4);
    const id = await awaitPrompt(page);
    await page.getByTestId('action-chi').click();
    await expect(page.getByTestId('variant-1')).toBeVisible();
    await evidence(page, 'M4.14', 'chooser-open');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('variants')).toHaveCount(0);
    // Still the same question: Escape backed out of the chi, it did not pass.
    await expect(prompt(page)).toHaveAttribute('data-prompt', id);
    await expect(page.getByTestId('action-chi')).toBeVisible();
  });

  test('a later chi opens with the chooser closed (UX-03)', async ({ page }) => {
    // e2e-13: two or more chi are offered at decisions 9 and 13 of the first hand. A chooser open
    // when the question went away by any route but the bar's own buttons — here, Escape: the first
    // closes the chooser, the second passes — used to come back already open at 13.
    await startGame(page, 'e2e-13');
    await answerPrompts(page, 9);
    const id = await awaitPrompt(page);
    await page.getByTestId('action-chi').click();
    await expect(page.getByTestId('variant-1')).toBeVisible();
    const asked = async (): Promise<boolean> =>
      (await prompt(page).getAttribute('data-prompt')) === id;
    await page.keyboard.press('Escape');
    // Wait for the first Escape to land — the chooser shut, or (the old bug) the question passed —
    // rather than for a fixed time, before deciding whether a second one is needed.
    await expect
      .poll(async () => (await page.getByTestId('variants').count()) === 0 || !(await asked()))
      .toBe(true);
    if (await asked()) await page.keyboard.press('Escape');
    await expect(prompt(page)).not.toHaveAttribute('data-prompt', id);

    await answerPrompts(page, 3);
    await awaitPrompt(page);
    await expect(page.getByTestId('action-chi')).toBeVisible();
    await expect(page.getByTestId('variants')).toHaveCount(0);
  });

  test('Riichi, a digit, then Space declares riichi on that tile (keyboard riichi)', async ({
    page,
  }) => {
    // e2e-28: the player is offered a riichi at decision 12. With Space left to the focused control
    // (UX-01), the Riichi button — still focused from arming it — took the confirming Space and
    // disarmed riichi instead (S06 review, C3). The digit now moves focus to the tile it picks.
    await startGame(page, 'e2e-28');
    await answerPrompts(page, 12);
    await awaitPrompt(page);
    const riichi = page.getByTestId('action-riichi');
    await riichi.focus();
    await page.keyboard.press('Space');
    await expect(riichi).toHaveAttribute('aria-pressed', 'true');

    const turned = page.locator('[data-testid*="-tile-"].riichi');
    const before = await turned.count();
    const pond = await myPond(page).count();
    const slots = await selectableTiles(page).evaluateAll((tiles) =>
      tiles.map((tile) => Number(/-(\d+)$/.exec(tile.getAttribute('data-testid') ?? '')?.[1])),
    );
    const slot = slots.find((n) => n >= 0 && n <= 9);
    expect(slot, 'a riichi discard on a digit key').toBeDefined();
    await page.keyboard.press(String(slot));
    await page.keyboard.press('Space');

    await expect(myPond(page)).toHaveCount(pond + 1, { timeout: 10_000 });
    await expect(turned).toHaveCount(before + 1);
  });
});

test.describe('overlays and landmarks (A11Y-07, A11Y-08)', () => {
  test('the board has one main landmark and one level-one heading (A11Y-08)', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByTestId('game-title')).toContainText('East 1');
  });

  test('a dialog keeps focus in, and gives it back when it closes (A11Y-07)', async ({ page }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);
    const leave = page.getByTestId('leave-game');
    await leave.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByTestId('leave-confirm');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('leave-confirm-yes')).toBeFocused();

    for (let press = 0; press < 12; press++) {
      await page.keyboard.press(press % 3 === 2 ? 'Shift+Tab' : 'Tab');
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(leave).toBeFocused();
  });
});

test.describe('the portrait board (A11Y-04, A11Y-05)', () => {
  test('the controls sit on the screen and every tile in the hand is at least 24 px', async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'chromium', 'the portrait board: phone projects only');
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);
    await expect(page.getByTestId('board-portrait')).toBeVisible();

    // A11Y-04: the action bar and the auto-buttons row, all on the screen.
    const viewport = page.viewportSize()!;
    for (const id of ['action-bar', 'auto-win', 'auto-pass', 'auto-tsumogiri']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box!.y + box!.height, id).toBeLessThanOrEqual(viewport.height);
      expect(box!.x, id).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, id).toBeLessThanOrEqual(viewport.width + 0.5);
    }

    const tiles = await selectableTiles(page).evaluateAll((list) =>
      list.map((tile) => {
        const box = tile.getBoundingClientRect();
        return { width: box.width, height: box.height };
      }),
    );
    expect(tiles.length).toBeGreaterThanOrEqual(13);
    for (const tile of tiles) {
      expect(tile.width).toBeGreaterThanOrEqual(23.95);
      expect(tile.height).toBeGreaterThanOrEqual(24);
    }
    // …and each one takes a tap over a strip above it, for a target at least 44 px tall (A27): the
    // highest point that still lands on the tile, down to its foot.
    const reach = await selectableTiles(page).evaluateAll((list) =>
      list.map((tile) => {
        const box = tile.getBoundingClientRect();
        const x = box.left + box.width / 2;
        let top = box.top;
        for (let y = box.top - 1; y > box.top - 40; y--) {
          const hit = document.elementFromPoint(x, y);
          if (hit === null || !tile.contains(hit)) break;
          top = y;
        }
        return box.bottom - top;
      }),
    );
    for (const height of reach) expect(height).toBeGreaterThanOrEqual(43.5);
    // The tap: a tile can be discarded by touch.
    const pond = await myPond(page).count();
    const first = selectableTiles(page).first();
    await first.tap();
    await first.tap();
    await expect(myPond(page)).toHaveCount(pond + 1, { timeout: 10_000 });
    await expectAccessible(page);
    await evidence(page, 'M4.10', 'portrait-hand');
  });
});

test.describe('the board’s drawing (UX-04, UX-05)', () => {
  test('a called set sits on one baseline, the sideways tile included (UX-05)', async ({
    page,
  }) => {
    // e2e-1: a bot calls three decisions in.
    await startGame(page, 'e2e-1');
    const meld = page.locator('mj-melds .meld').first();
    await playUntil(page, meld, 8);
    await expect(meld).toBeVisible({ timeout: 20_000 });

    // Measured in the meld's own layout frame (offsets ignore transforms): an opponent's meld is
    // in a seat turned a quarter, where the screen's "bottom" is the meld's side. A turned tile's
    // painted bottom is its centre plus half its *width*.
    const bottoms = await meld.locator('.column').evaluateAll((columns) =>
      columns.map((column) => {
        const tile = column.querySelector<HTMLElement>('mj-tile')!;
        const rotated = column.classList.contains('rotated');
        const centre = tile.offsetTop + tile.offsetHeight / 2;
        return {
          rotated,
          bottom: centre + (rotated ? tile.offsetWidth : tile.offsetHeight) / 2,
        };
      }),
    );
    const upright = bottoms.filter((column) => !column.rotated);
    const sideways = bottoms.find((column) => column.rotated)!;
    expect(sideways).toBeDefined();
    for (const column of upright) {
      // The same baseline, to within a pixel of rounding at whatever scale the stage is drawn.
      expect(Math.abs(column.bottom - sideways.bottom)).toBeLessThanOrEqual(1.5);
    }
    await evidence(page, 'M4.17', 'meld-baseline');
  });
});

test.describe('the riichi discard, with motion on (UX-04)', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('lands rotated and stays rotated', async ({ page }) => {
    // Every quarter-turning animation the page plays, by its frames: the riichi discard's is the
    // one that turns a tile from 0 to 90 degrees.
    await page.addInitScript(() => {
      const played: string[][] = [];
      (window as unknown as { quarterTurns: string[][] }).quarterTurns = played;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (Array.isArray(frames)) {
          const transforms = frames.map((frame) => String(frame['transform'] ?? ''));
          if (transforms.some((transform) => transform.includes('rotate(90deg)'))) {
            played.push(transforms);
          }
        }
        return animate.call(this, frames, options);
      };
    });

    // e2e-1: a bot declares riichi eight decisions in.
    await startGame(page, 'e2e-1');
    const rotated = page.locator('[data-testid*="-tile-"].riichi').first();
    await playUntil(page, rotated, 12);
    await expect(rotated).toBeVisible({ timeout: 25_000 });

    const turns = await page.evaluate(
      () => (window as unknown as { quarterTurns: string[][] }).quarterTurns,
    );
    expect(turns.length).toBeGreaterThan(0);
    for (const frames of turns) {
      // It ends where the tile rests: turned. Ending on `none` was the snap back (UX-04).
      expect(frames.at(-1)).toContain('rotate(90deg)');
    }

    // At rest, turned a quarter in its own frame (the seat around it may be turned too).
    const resting = await rotated.evaluate((tile) => {
      for (const animation of tile.getAnimations()) animation.finish();
      return getComputedStyle(tile).transform;
    });
    const [a, b] = (/matrix\(([^,]+), ([^,]+)/.exec(resting) ?? ['', 'NaN', 'NaN'])
      .slice(1)
      .map(Number);
    expect(Math.abs(a!)).toBeLessThan(0.01);
    expect(b!).toBeGreaterThan(0.99);
    await expect(board(page)).toBeVisible();
  });
});
