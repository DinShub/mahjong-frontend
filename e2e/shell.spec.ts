import { expect, test } from '@playwright/test';

import { consoleErrors, expectAccessible, useSettings } from './support/app';

/**
 * The app shell (`TASKS.md` M0.17, M0.18, M0.19): every route, the not-found page, the settings
 * upgrade, and the accessibility check on each screen.
 */

// [S06] Review and Games are built (M4.6, M4.7): `review.spec.ts`, `coached.spec.ts`.
// [S07] Progress is built (M5.7, its What next): `claude.spec.ts`.
// [M6.3] Privacy is built, so there is no placeholder left: every route is a real screen.

test.describe('home', () => {
  test('a first visit shows the hub, and every link leads somewhere that works', async ({
    page,
  }) => {
    const errors = consoleErrors(page);

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Mahjong Trainer' })).toBeVisible();
    await expect(page.getByTestId('play-game')).toBeVisible();
    await expect(page.getByTestId('resume-game')).toHaveCount(0);
    await expectAccessible(page);

    for (const [testId, url] of [
      ['to-drills', /\/drills$/],
      ['to-games', /\/games$/],
      ['to-progress', /\/progress$/],
      ['to-settings', /\/settings$/],
      ['privacy-link', /\/privacy$/],
    ] as const) {
      await page.goto('/');
      await page.getByTestId(testId).click();
      await expect(page).toHaveURL(url);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }

    // [S06] Play goes through the new-game screen (M4.1), and Deal starts the game.
    await page.goto('/');
    await page.getByTestId('play-game').click();
    await expect(page).toHaveURL(/\/play\/new$/);
    await page.getByTestId('setup-start').click();
    await expect(page).toHaveURL(/\/play$/);
    await expect(page.getByTestId('game')).toBeVisible();

    // Nothing on the happy path logs an error: no socket to fail, no server to refuse.
    expect(errors).toEqual([]);
  });
});

test.describe('routes', () => {
  // M6.3 (SPEC.md §10.5): the privacy page loads directly, says the four things §10.5 asks for,
  // and links to the Settings where each is done; Settings links back to it.
  test('/privacy loads directly and says what is kept, what is sent, and how to take it away', async ({
    page,
  }) => {
    const errors = consoleErrors(page);
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
    await expect(page.getByTestId('privacy-stored')).toContainText('in this browser');
    // L.8 (A34): what the tab keeps for Back, and that Reset and Import clear it
    // (`e2e/resume.spec.ts` holds the claim itself).
    for (const words of [
      'session storage',
      'which decision you had open',
      'clear the drill places',
    ]) {
      await expect(page.getByTestId('privacy-tab-place')).toContainText(words);
    }
    await expect(page.getByTestId('privacy-sent')).toContainText('Without a Claude key, nothing.');
    await expect(page.getByTestId('privacy-sent')).toContainText('No analytics, no cookies');
    for (const words of ['Export', 'Reset everything', 'Forget key']) {
      await expect(page.getByTestId('privacy-control')).toContainText(words);
    }
    await expectAccessible(page);
    await page.getByTestId('privacy-control').getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId('data-settings').getByRole('link', { name: 'Privacy' }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/settings$/);
    expect(errors).toEqual([]);
  });

  test('/games with no games says so, with a way to play one', async ({ page }) => {
    await page.goto('/games');
    await expect(page.getByRole('heading', { level: 1, name: 'Games' })).toBeVisible();
    await expect(page.getByTestId('games-empty')).toBeVisible();
    await expectAccessible(page);
    await page.getByTestId('games-empty').getByRole('link', { name: 'Play' }).click();
    await expect(page).toHaveURL(/\/play\/new$/);
  });

  test('/review of a game that is not here says so, rather than an empty screen', async ({
    page,
  }) => {
    await page.goto('/review/some-game');
    await expect(page.getByRole('heading', { level: 1, name: 'Review' })).toBeVisible();
    await expect(page.getByTestId('review-missing')).toBeVisible();
    await expectAccessible(page);
  });

  test('a mistyped URL shows not found with a link home, not a silent redirect (AC-N1)', async ({
    page,
  }) => {
    await page.goto('/drils/efficiency');
    await expect(page).toHaveURL(/\/drils\/efficiency$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect(page.getByTestId('not-found-path')).toHaveText('/drils/efficiency');
    await expectAccessible(page);

    await page.getByTestId('not-found-home').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('home')).toBeVisible();
  });

  test('the old multiplayer routes are gone, not quietly redirected', async ({ page }) => {
    for (const path of ['/lobby', '/profile', '/game/abc', '/table/abc', '/replay/abc']) {
      await page.goto(path);
      await expect(page.getByTestId('not-found')).toBeVisible();
    }
  });
});

test.describe('settings from before the pivot', () => {
  test('keep their stored values after the upgrade (AC-S3)', async ({ page }) => {
    // Exactly what the multiplayer client stored: no schema version, and none of the new fields.
    await useSettings(page, {
      theme: 'dark',
      tileSet: 'high-contrast',
      suitColour: true,
      discardMode: 'one-click',
      tileNaming: 'japanese',
      yakuNaming: 'kanji',
      highlightDora: false,
      autoSortHand: false,
      reduceMotion: true,
      locale: 'en',
      sound: { sfx: 0.25 },
    });
    const errors = consoleErrors(page);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/settings');

    // The stored theme loads without error and is dropped (A21, D.2): no theme anywhere.
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
    await expect(page.locator('[data-testid^="theme-"]')).toHaveCount(0);
    await expect(page.getByTestId('tileset-high-contrast')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('discard-one-click')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('yaku-kanji')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('tilenaming-japanese')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('suit-colour')).toBeChecked();
    await expect(page.getByTestId('highlight-dora')).not.toBeChecked();
    await expect(page.getByTestId('auto-sort')).not.toBeChecked();
    // The slider is in percent.
    await expect(page.getByTestId('volume-sfx')).toHaveValue('25');
    // …and the new ones are there, at their defaults.
    await expect(page.getByTestId('fast-bots')).not.toBeChecked();
    await expect(page.getByTestId('bot-level-normal')).toHaveAttribute('aria-checked', 'true');

    const stored = await page.evaluate(
      () => JSON.parse(localStorage.getItem('mj.settings.v1') ?? '{}') as Record<string, unknown>,
    );
    expect(stored['schemaVersion']).toBe(4);
    expect(stored).not.toHaveProperty('theme');
    expect(stored['tileSet']).toBe('high-contrast');
    // [S07] Schema 4 adds the Claude model, at its default (M5.1, A19).
    expect(stored['claudeModel']).toBe('claude-opus-5-5');
    expect(stored['sound']).toEqual({ sfx: 0.25, voice: 0 });
    expect(errors).toEqual([]);
  });

  test('a stored classic-green theme from S02-S04 is dropped too, and nothing else is', async ({
    page,
  }) => {
    await useSettings(page, {
      schemaVersion: 2,
      theme: 'classic-green',
      tileSet: 'traditional',
      discardMode: 'one-click',
      fastBots: true,
      botLevel: 'easy',
    });
    await page.goto('/settings');
    await expect(page.getByTestId('discard-one-click')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('bot-level-easy')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('fast-bots')).toBeChecked();
    const stored = await page.evaluate(
      () => JSON.parse(localStorage.getItem('mj.settings.v1') ?? '{}') as Record<string, unknown>,
    );
    expect(stored['schemaVersion']).toBe(4);
    expect(stored).not.toHaveProperty('theme');
  });
});

test.describe('the accessibility check', () => {
  test('fails on a planted violation (TEST-01)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('home')).toBeVisible();
    // An image with no text alternative and a button with no name: two serious failures.
    await page.evaluate(() => {
      const main = document.querySelector('main');
      const img = document.createElement('img');
      img.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
      const button = document.createElement('button');
      main?.append(img, button);
    });

    let failed = false;
    try {
      await expectAccessible(page);
    } catch (error) {
      failed = true;
      expect(String(error)).toMatch(/image-alt|button-name/);
    }
    expect(failed, 'the planted violations were not reported').toBe(true);
  });
});

test.describe('the console check', () => {
  test('still reports a resource that fails to load (S05)', async ({ page }) => {
    // `consoleErrors` excuses only a page's own document answered 404 (GitHub Pages' SPA
    // fallback). A missing image, chunk or font must still be an error.
    const errors = consoleErrors(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await page.evaluate(() => {
      const img = document.createElement('img');
      img.alt = '';
      img.src = '/no-such-image-s05.png';
      document.body.append(img);
    });
    await expect.poll(() => errors.join(' ')).toContain('404');
  });
});
