import { expect, test } from '@playwright/test';
import type { Request } from '@playwright/test';

import { answerPrompts, awaitPrompt, startGame } from './support/app';

/**
 * A session talks to no host but the site (`SPEC.md` AC-C6, A23; TASKS D.3).
 *
 * The interface font is the case this was written for: M PLUS Rounded 1c is self-hosted, and a
 * stray Google Fonts `<link>` — the prototype had one — would put a third party in every session.
 * So a whole session is recorded, every request is checked against the page's own origin, and the
 * font files are checked to have come from the site and to have actually been used.
 */
test('a session without a key requests nothing from any host but the site, fonts included', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? 'http://localhost').origin;
  const requests: Request[] = [];
  page.on('request', (request) => requests.push(request));

  await page.goto('/');
  await expect(page.getByTestId('play-game')).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.goto('/no-such-page');
  await expect(page.getByTestId('not-found')).toBeVisible();
  await startGame(page, 'e2e-1');
  await answerPrompts(page, 3);
  await awaitPrompt(page);
  await page.evaluate(() => document.fonts.ready);

  const foreign = requests
    .map((request) => request.url())
    .filter((url) => !url.startsWith('data:') && !url.startsWith('blob:'))
    .filter((url) => new URL(url).origin !== origin);
  expect(foreign, 'requests to another host').toEqual([]);

  const fonts = requests.filter((request) => request.resourceType() === 'font');
  const files = [...new Set(fonts.map((request) => new URL(request.url()).pathname))].sort();
  expect(files.length, 'no font was requested at all').toBeGreaterThan(0);
  for (const file of files)
    expect(file).toMatch(/^\/fonts\/mplus-rounded-1c-(500|700|800)\.woff2$/);
  // The body weight is preloaded, so it is always among them.
  expect(files).toContain('/fonts/mplus-rounded-1c-500.woff2');

  for (const request of fonts) {
    const response = await request.response();
    expect(response?.status(), request.url()).toBeLessThan(400);
  }
});
