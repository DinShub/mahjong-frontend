import { expect, test } from '@playwright/test';
import type { Request } from '@playwright/test';

import {
  answerPrompts,
  awaitPrompt,
  openReview,
  playToEnd,
  startCoached,
  startGame,
} from './support/app';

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
  const finished: Request[] = [];
  const failed: { url: string; error: string }[] = [];
  page.on('request', (request) => requests.push(request));
  page.on('requestfinished', (request) => finished.push(request));
  page.on('requestfailed', (request) =>
    failed.push({ url: request.url(), error: request.failure()?.errorText ?? '' }),
  );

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

  // Each font file was served, at least once, with a good status. Not every request is awaited: a
  // font still loading when the next `page.goto` lands is cancelled by the browser and never gets a
  // response, and awaiting it hung this test under load (S07). Cancelled is allowed; refused is not.
  const fontFailures = failed.filter(
    (f) => new URL(f.url).pathname.endsWith('.woff2') && f.error !== 'net::ERR_ABORTED',
  );
  expect(fontFailures, 'font requests that failed').toEqual([]);
  for (const file of files) {
    const served = finished.filter(
      (request) => request.resourceType() === 'font' && new URL(request.url()).pathname === file,
    );
    expect(served.length, `${file} never finished loading`).toBeGreaterThan(0);
    for (const request of served) {
      expect((await request.response())?.status(), request.url()).toBeLessThan(400);
    }
  }
});

/**
 * **[M5.10]** The whole no-key path — a drill answered, a game played and reviewed, Progress with
 * its *What next*, Settings, Privacy — sends nothing to any host but the site, and shows no Claude
 * button anywhere (`SPEC.md` §8.1, AC-C6). Settings has its Claude section, where a key is added;
 * nowhere else has a trace of Claude.
 */
test('a full session without a key: no foreign host, and no Claude UI outside Settings (M5.10)', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const origin = new URL(baseURL ?? 'http://localhost').origin;
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return;
    if (new URL(url).origin !== origin) foreign.push(url);
  });
  const claudeUi = page.locator(
    '[data-testid="claude-coach"], [data-testid="claude-explain"], [data-testid="study-claude"], [data-testid="study-ask"]',
  );
  const noClaude = async (where: string): Promise<void> => {
    expect(await claudeUi.count(), `Claude UI on ${where}`).toBe(0);
    expect(await page.getByText(/Ask Claude/).count(), `"Ask Claude" on ${where}`).toBe(0);
  };

  await page.goto('/');
  await expect(page.getByTestId('play-game')).toBeVisible();
  await noClaude('home');

  await page.goto(
    '/drills/play?source=generated&type=efficiency&difficulty=normal&length=1&seed=net',
  );
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await expect(page.getByTestId('drill-result')).toHaveAttribute('data-saved', 'true');
  await noClaude('a drill result');

  await startCoached(page, 'e2e-24', 'silent');
  await playToEnd(page);
  await openReview(page);
  await expect(page.getByTestId('review-card')).toBeVisible();
  await noClaude('review');

  await page.goto('/games');
  await expect(page.getByTestId('games')).toBeVisible();
  await noClaude('games');

  await page.goto('/progress');
  await expect(page.getByTestId('rule-start')).toBeVisible();
  await noClaude('progress');

  await page.goto('/privacy');
  await expect(page.getByTestId('placeholder')).toBeVisible();
  await noClaude('privacy');

  await page.goto('/settings');
  await expect(page.getByTestId('claude-settings')).toBeVisible();
  await expect(page.getByTestId('claude-key-status')).toContainText('No key is set');

  expect(foreign, 'requests to another host').toEqual([]);
});
