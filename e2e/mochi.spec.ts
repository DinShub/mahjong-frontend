import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  AGAINST_A_BUILD,
  awaitPrompt,
  board,
  expectAccessible,
  selectableTiles,
  startGame,
} from './support/app';

/**
 * Dark Mochi, in the running app (TASKS milestone D; `SPEC.md` A21–A23, docs/08 §2–§6).
 *
 * Runs at all three viewports (desktop, Pixel 7, 360 px), so the board checks cover the landscape
 * tray on desktop and the portrait tray on both phones. The coach's pieces are checked on the
 * development showcase (`/dev/mochi`) until M3 and M4 put them on real screens.
 */

const ROOM = 'rgb(27, 24, 48)';

async function bodyLook(page: Page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return {
      background: style.backgroundColor,
      colour: style.color,
      font: style.fontFamily,
      theme: document.documentElement.dataset['theme'] ?? null,
      themeClass: [...document.documentElement.classList].filter((c) => c.startsWith('theme-')),
    };
  });
}

test.describe('the one look', () => {
  for (const path of ['/', '/settings', '/no-such-page', '/drills']) {
    test(`${path} is dark Mochi, in M PLUS Rounded 1c, with no theme anywhere`, async ({
      page,
    }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const look = await bodyLook(page);
      expect(look.background).toBe(ROOM);
      expect(look.colour).toBe('rgb(242, 239, 252)');
      expect(look.font).toContain('M PLUS Rounded 1c');
      expect(look.theme).toBeNull();
      expect(look.themeClass).toEqual([]);
      await expect(page.locator('[data-testid^="theme-"]')).toHaveCount(0);

      // The webfont really is in use, from this site (A23), not just named.
      await page.evaluate(() => document.fonts.ready);
      const loaded = await page.evaluate(() =>
        [...document.fonts]
          .filter((face) => face.family.includes('M PLUS Rounded 1c') && face.status === 'loaded')
          .map((face) => face.weight),
      );
      expect(loaded).toContain('500');
      expect(await page.evaluate(() => document.fonts.check('500 16px "M PLUS Rounded 1c"'))).toBe(
        true,
      );
    });
  }
});

test.describe('the board', () => {
  test('is the tray with the round dial and four upright corner plates (D.5, D.6)', async ({
    page,
  }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);

    const tray = page.getByTestId('tray');
    await expect(tray).toBeVisible();
    const trayStyle = await tray.evaluate((el) => {
      const style = getComputedStyle(el);
      return { radius: style.borderTopLeftRadius, shadow: style.boxShadow };
    });
    expect(trayStyle.radius).toBe('64px');
    // The rim and the base under it: a raised object, not a flat rectangle.
    expect(trayStyle.shadow).toContain('rgb(47, 107, 91)');
    expect(trayStyle.shadow).toContain('rgb(22, 58, 49)');

    // The dial: round, with the round, the wall in a pill and the dora named in words.
    const dial = page.getByTestId('centre-panel');
    expect(await dial.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('50%');
    await expect(dial.getByTestId('round')).toContainText(/[東南西北]\d/);
    await expect(dial.getByTestId('wall-count')).toContainText(/\d+ left/);
    await expect(dial.getByTestId('dora-name')).toContainText(/^Dora: \S/);

    // Four plates, upright, one in each corner of the tray, where docs/08 §2 puts them.
    const trayBox = (await tray.boundingBox())!;
    const corner = async (pos: string) => {
      const plate = page.getByTestId(`nameplate-${pos}`);
      await expect(plate).toBeVisible();
      const box = (await plate.boundingBox())!;
      const transform = await plate.evaluate((el) => getComputedStyle(el).transform);
      return {
        left: box.x + box.width / 2 < trayBox.x + trayBox.width / 2,
        top: box.y + box.height / 2 < trayBox.y + trayBox.height / 2,
        // A scale and no rotation: matrix(a, b, c, d, …) with b = c = 0.
        upright: transform === 'none' || /^matrix\([\d.]+, 0, 0, [\d.]+/.test(transform),
      };
    };
    expect(await corner('bottom')).toEqual({ left: false, top: false, upright: true });
    expect(await corner('right')).toEqual({ left: false, top: true, upright: true });
    expect(await corner('top')).toEqual({ left: true, top: true, upright: true });
    expect(await corner('left')).toEqual({ left: true, top: false, upright: true });

    // Each plate: the wind on an avatar, a score with its placing; exactly one dealer, in words.
    for (const pos of ['bottom', 'right', 'top', 'left']) {
      const plate = page.getByTestId(`nameplate-${pos}`);
      await expect(plate.locator('.avatar')).toHaveText(/[東南西北]/);
      await expect(page.getByTestId(`score-value-${pos}`)).toHaveText(/^\d+$/);
      await expect(plate.getByTestId(`nameplate-${pos}-placing`)).toHaveText(
        /^[1-4](st|nd|rd|th)$/,
      );
    }
    await expect(page.getByTestId('dealer-label')).toHaveCount(1);
    await expect(page.getByTestId('dealer-label')).toHaveText('dealer');

    // Opponents' hands are the lilac CSS back (D.4), not the vendored Back.svg.
    const back = page.locator('[data-testid="tray"] mj-tile.back').first();
    await expect(back).toBeVisible();
    await expect(back.locator('use')).toHaveCount(0);
    const backStyle = await back.evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(backStyle).toContain('rgb(140, 123, 217)');

    // Your own hand is under the tray, not on it.
    const hand = selectableTiles(page).first();
    const handBox = (await hand.boundingBox())!;
    expect(handBox.y).toBeGreaterThan(trayBox.y + trayBox.height - 1);

    await expectAccessible(page);
  });

  test('springs a hand tile on hover, and the spring is off under reduced motion (D.7, D.11)', async ({
    page,
  }) => {
    await startGame(page, 'e2e-1');
    await awaitPrompt(page);
    const tile = selectableTiles(page).first();
    // The suite runs with prefers-reduced-motion: the transition is switched off, the lift is not.
    const reduced = await tile.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(reduced).toBe('0s');

    // "Full motion" in Settings overrides the system: the 160 ms spring is back.
    await page.evaluate(() => {
      const key = 'mj.settings.v1';
      const current = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...current, reduceMotion: false }));
    });
    await page.reload();
    await expect(board(page)).toBeVisible();
    await awaitPrompt(page);
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
    const full = await selectableTiles(page)
      .first()
      .evaluate((el) => ({
        duration: getComputedStyle(el).transitionDuration,
        easing: getComputedStyle(el).transitionTimingFunction,
      }));
    expect(full.duration).toBe('0.16s');
    expect(full.easing).toBe('cubic-bezier(0.3, 1.6, 0.5, 1)');
  });
});

test.describe('the coach, on the development showcase', () => {
  test.skip(AGAINST_A_BUILD, '/dev/mochi is a development route; a build has no showcase');
  test('speaks in three layers, labels best and yours in words, and marks both tiles (D.7, D.10)', async ({
    page,
  }) => {
    await page.goto('/dev/mochi');
    const bubble = page.getByTestId('coach-bubble');
    await expect(bubble).toBeVisible();

    await expect(bubble.getByTestId('coach-grade')).toHaveText(/^\s*Inaccuracy\s+exact\s*$/);
    await expect(bubble.getByTestId('coach-say')).toHaveText(
      /^Nearly! (4p|6p|8s|9s) keeps more tiles in play\.$/,
    );
    await expect(bubble.getByTestId('coach-in-numbers')).toContainText(
      'In numbers: Cutting 4p keeps 1-shanten with 12 tiles accepted',
    );
    await expect(bubble.getByRole('button', { name: 'Take it back' })).toBeVisible();
    await expect(bubble.getByRole('button', { name: 'Keep playing' })).toBeVisible();

    await expect(bubble.getByTestId('cut-3m')).toContainText('yours');
    await expect(bubble.locator('li.is-best').first()).toContainText('best');

    // The better cut: a jade ring and the "this one" tag over it, in the hand.
    const better = page.locator('[data-testid="showcase-hand"] mj-tile.better');
    await expect(better).toHaveCount(1);
    await expect(better).toHaveAttribute('aria-label', /the better cut$/);
    expect(await better.evaluate((el) => getComputedStyle(el).boxShadow)).toContain(
      'rgb(116, 226, 182)',
    );
    await expect(page.getByTestId('this-one')).toHaveText('this one');
    // The flagged discard: a berry ring in the pond.
    const flagged = page.locator('[data-testid="showcase-pond"] mj-tile.flagged');
    await expect(flagged).toHaveCount(1);
    expect(await flagged.evaluate((el) => getComputedStyle(el).boxShadow)).toContain(
      'rgb(255, 139, 171)',
    );

    await expectAccessible(page);

    // A heuristic verdict says so on its tag.
    await page.getByTestId('show-defense').click();
    await expect(bubble.getByTestId('coach-grade')).toHaveText(/^\s*Mistake\s+heuristic\s*$/);
    await expect(bubble.getByTestId('coach-say')).toHaveText(
      /^Careful! \S+ was a safer tile here\.$/,
    );
    await expectAccessible(page);
  });
});

/**
 * The coach's own moments, by the element they move: the bubble, the coach's bob, the better cut's
 * hop and its tag. Anything else on the page that animates is not this test's business.
 */
function coachMotion(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => animation.playState === 'running')
      .map((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        return target instanceof Element ? String(target.className) : '';
      })
      .filter((name) => /\b(bubble|face|better|this-one)\b/.test(name)),
  );
}

/**
 * Every animation on the page twenty times slower, through the DevTools protocol, so "still
 * running" does not depend on how fast the machine is (S04a review, hygiene M2).
 */
async function slowMotion(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.05 });
}

test.describe('Mochi motion (D.11)', () => {
  test.skip(AGAINST_A_BUILD, '/dev/mochi is a development route; a build has no showcase');
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('the bubble pops and the better cut hops, and a key finishes all of it', async ({
    page,
  }) => {
    await slowMotion(page);
    await page.goto('/dev/mochi');
    await expect(page.getByTestId('coach-bubble')).toBeVisible();
    await expect
      .poll(async () => {
        const during = await coachMotion(page);
        return ['bubble', 'better', 'this-one'].every((part) =>
          during.some((name) => name.includes(part)),
        );
      })
      .toBe(true);

    await page.keyboard.press('Shift');
    await expect.poll(() => coachMotion(page)).toEqual([]);
  });

  test('a click finishes it too, and lands at once: no input waits on the motion', async ({
    page,
  }) => {
    await slowMotion(page);
    await page.goto('/dev/mochi');
    await expect.poll(async () => (await coachMotion(page)).length).toBeGreaterThan(0);

    // A click mid-motion: on the next verdict's button. At a twentieth of normal speed the pop
    // would run for ten seconds; the click is answered in well under one.
    await page.getByTestId('show-mistake').click();
    await expect(page.getByTestId('coach-grade')).toHaveText(/^\s*Mistake\s+exact\s*$/, {
      timeout: 1_000,
    });
    // The new verdict pops again; a click anywhere — here, on the heading — finishes it.
    await expect.poll(async () => (await coachMotion(page)).length).toBeGreaterThan(0);
    await page.getByRole('heading', { level: 1 }).click();
    await expect.poll(() => coachMotion(page)).toEqual([]);
  });
});

test.describe('Mochi motion under reduced motion (D.11)', () => {
  test.skip(AGAINST_A_BUILD, '/dev/mochi is a development route; a build has no showcase');
  // The suite's default: `reducedMotion: 'reduce'` (playwright.config.ts).
  test('none of it plays, and the marks are there from the first frame', async ({ page }) => {
    await page.goto('/dev/mochi');
    await expect(page.getByTestId('coach-bubble')).toBeVisible();
    await expect(page.getByTestId('this-one')).toBeVisible();
    expect(await coachMotion(page)).toEqual([]);
    expect(
      await page.evaluate(
        () => document.getAnimations().filter((a) => a.playState !== 'finished').length,
      ),
    ).toBe(0);
  });
});
