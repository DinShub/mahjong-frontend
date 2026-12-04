import { expect, test } from '@playwright/test';

import { evidence, expectAccessible } from './support/app';

/** The settings screen (`SPEC.md` §7.6). Moved here from `around-the-game.spec.ts` in S02. */
test.describe('settings', () => {
  test('is reachable from home and passes the accessibility check', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('to-settings').click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expectAccessible(page);
  });

  test('has no theme control: dark Mochi is the only look (A21, D.2)', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.locator('[data-testid^="theme-"]')).toHaveCount(0);
    await expect(page.getByRole('radiogroup', { name: 'Theme' })).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
    // The one look, from the tokens on :root: the plum room behind everything.
    const background = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    );
    expect(background).toBe('#1b1830');
  });

  test('changes a setting, and the change survives a reload', async ({ page }) => {
    await page.goto('/settings');
    await page.getByTestId('tileset-high-contrast').click();
    await page.reload();
    await expect(page.getByTestId('tileset-high-contrast')).toHaveAttribute('aria-checked', 'true');
    await expectAccessible(page);
  });

  test('shows the yaku naming choice as the thing it changes', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByTestId('yaku-sample')).toContainText('riichi');
    await page.getByTestId('yaku-kanji').click();
    await expect(page.getByTestId('yaku-sample')).toContainText('立直');
    await page.getByTestId('yaku-english').click();
    await expect(page.getByTestId('yaku-sample')).toContainText('Ready hand');
  });

  test('has an honest voice slider', async ({ page }) => {
    await page.goto('/settings');
    // Ships silent, so the voice channel has nothing behind it and says so rather than offering a
    // volume control for silence.
    await expect(page.getByTestId('volume-voice')).toBeDisabled();
    await expect(page.getByTestId('voice-note')).toBeVisible();
    await expect(page.getByTestId('volume-sfx')).toBeEnabled();
  });

  test('keeps the bot settings, and Fast bots applies to the next game', async ({ page }) => {
    await page.goto('/settings');
    await page.getByTestId('bot-level-hard').click();
    await page.getByTestId('fast-bots').check();
    await page.reload();
    await expect(page.getByTestId('bot-level-hard')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('fast-bots')).toBeChecked();
  });

  test('switches the interface to Japanese and back', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.getByTestId('locale-ja').click();
    // The locale is installed before bootstrap, so this reloads — and the reloaded app is the one
    // that has to be in Japanese.
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(page.getByRole('heading', { name: '設定' })).toBeVisible();
    await expect(page.getByTestId('locale-ja')).toHaveAttribute('aria-checked', 'true');
    // [M6.7, A11Y-09] A screen reader hears each group's name in the interface's language: the
    // name comes from the translated label (aria-labelledby), not from an English aria-label.
    for (const name of ['牌のデザイン', '打牌方法', 'アニメーション', '言語']) {
      await expect(page.getByRole('radiogroup', { name, exact: true })).toBeVisible();
    }
    await evidence(page, 'M6.7', 'settings-ja-names');

    await page.getByTestId('locale-en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  });

  test('resets everything back to the defaults', async ({ page }) => {
    await page.goto('/settings');
    await page.getByTestId('tileset-high-contrast').click();
    await page.getByTestId('yaku-kanji').click();
    await page.getByTestId('discard-one-click').click();

    await page.getByTestId('reset-settings').click();
    await expect(page.getByTestId('tileset-traditional')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('yaku-romaji')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('discard-select-confirm')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});
