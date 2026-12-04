import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { answerPrompts, awaitPrompt, startGame } from './support/app';
import { fakeClaude, withKey } from './support/claude';

/**
 * The content security policy (`SPEC.md` §9, OPS-03; TASKS M5.8), with no violation on any route.
 *
 * Every `securitypolicyviolation` event the document fires is collected from before the app's
 * first script, and so is every console line the browser writes for a blocked load ("Refused to
 * …"). Run against the development server by default, and against a production build or the live
 * site with `E2E_BASE_URL` — the build is what deploys, and it differs from the dev server in
 * exactly the places a CSP cares about (inlined CSS, hashed chunks, no Vite client).
 */

declare global {
  interface Window {
    __csp: string[];
  }
}

async function watchCsp(page: Page): Promise<string[]> {
  const refused: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to/i.test(text)) refused.push(text);
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(
        `${event.violatedDirective} ${event.blockedURI} (${event.sourceFile}:${String(event.lineNumber)})`,
      );
    });
  });
  return refused;
}

async function violations(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__csp ?? []);
}

test('the policy is in the page, as SPEC.md §9 writes it', async ({ page }) => {
  await page.goto('/');
  const policy = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("script-src 'self';");
  expect(policy).not.toMatch(/script-src[^;]*unsafe-(inline|eval)/);
  expect(policy).toContain("connect-src 'self' https://api.anthropic.com;");
  expect(policy).toContain("object-src 'none'");
});

test('no route breaks the policy: no violation event and no "Refused to" message', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const refused = await watchCsp(page);
  const seen: string[] = [];

  const visit = async (path: string, ready: string): Promise<void> => {
    await page.goto(path);
    await expect(page.getByTestId(ready).first()).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    seen.push(...(await violations(page)).map((v) => `${path}: ${v}`));
  };

  await visit('/', 'play-game');
  await visit('/drills', 'drill-setup');
  await visit(
    '/drills/play?source=generated&type=defense&difficulty=normal&length=1&seed=csp',
    'drill-problem',
  );
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await visit('/games', 'games');
  await visit('/progress', 'what-next');
  await visit('/settings', 'claude-settings');
  await visit('/privacy', 'placeholder');
  await visit('/no-such-page', 'not-found');
  await startGame(page, 'e2e-1');
  await answerPrompts(page, 2);
  await awaitPrompt(page);
  seen.push(...(await violations(page)).map((v) => `/play: ${v}`));

  expect(seen).toEqual([]);
  expect(refused).toEqual([]);
});

test('a Claude request is allowed by connect-src, and nothing else is', async ({ page }) => {
  const refused = await watchCsp(page);
  await withKey(page);
  await fakeClaude(page, [{ text: 'Allowed.' }]);
  await page.goto(
    '/drills/play?source=generated&type=efficiency&difficulty=normal&length=1&seed=csp',
  );
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await page.getByTestId('claude-explain').click();
  await expect(page.getByTestId('claude-answer')).toHaveText('Allowed.');

  // And a request anywhere else is blocked by the page itself, before it leaves.
  const blocked = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/');
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
  const seen = await violations(page);
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatch(/^connect-src https:\/\/example\.com/);
  expect(refused.filter((line) => !line.includes('example.com'))).toEqual([]);
});
