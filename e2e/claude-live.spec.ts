import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { Page, Request } from '@playwright/test';

import { evidence } from './support/app';

/**
 * **The real API** (TASKS M5.12; AC-C1 to AC-C4). Nothing here is mocked: the app, the SDK and
 * `api.anthropic.com` itself.
 *
 * **Opt-in.** It runs only with `CLAUDE_LIVE=1`, so neither CI nor the everyday suite spends a
 * learner's money or needs a key:
 *
 *     CLAUDE_LIVE=1 npx playwright test claude-live --project=chromium
 *
 * - **AC-C4** (an invalid key) needs no key of anyone's: it sends a made-up one.
 * - **AC-C1 to AC-C3** need a real key, read from `frontend/.claude-key.local` (gitignored). The
 *   key is put in the tab's `sessionStorage` before the app boots — never typed, so it is never on
 *   screen or in a video — and never printed, logged or attached. Without the file these skip, and
 *   the close-out lists them UNVERIFIED.
 *
 * Every request to Anthropic is recorded with its status, which is also what M5.3 needs: a 200 on
 * Opus and Sonnet with the fallback beta and `fallbacks: "default"` means the browser request
 * accepts them.
 */

const LIVE = process.env['CLAUDE_LIVE'] === '1';
/** Beside `package.json`, wherever the run was started from. */
const KEY_FILE = fileURLToPath(new URL('../.claude-key.local', import.meta.url));
const INVALID_KEY = 'sk-ant-api03-this-key-is-not-real-000000000000000000000000';

// One run, no retries, and nothing recorded that could hold the key: a trace keeps every request
// header (`authorization: Bearer …`) and the init script's argument, and a retry would make one.
test.describe.configure({ mode: 'serial', timeout: 240_000, retries: 0 });
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(!LIVE, 'the real-API run is opt-in: CLAUDE_LIVE=1');
// Desktop only: three projects would spend the key three times for the same answers.
test.skip(
  ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
  'the real-API run is desktop chromium only',
);

function realKey(): string | null {
  if (!existsSync(KEY_FILE)) return null;
  const key = readFileSync(KEY_FILE, 'utf8').trim();
  return key === '' ? null : key;
}

async function putKey(page: Page, key: string): Promise<void> {
  await page.addInitScript((value) => sessionStorage.setItem('mj.claude.key', value), key);
}

interface Call {
  method: string;
  path: string;
  model: unknown;
  beta: string | undefined;
  fallbacks: unknown;
  status: number | null;
}

/** Each request to Anthropic: what it asked for and how it was answered. No headers' values. */
function recordCalls(page: Page): Call[] {
  const calls: Call[] = [];
  page.on('requestfinished', (request: Request) => {
    void (async () => {
      if (!request.url().startsWith('https://api.anthropic.com/') || request.method() === 'OPTIONS')
        return;
      const body = request.postDataJSON() as Record<string, unknown> | null;
      calls.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        model: body?.['model'],
        beta: request.headers()['anthropic-beta'],
        fallbacks: body?.['fallbacks'],
        status: (await request.response())?.status() ?? null,
      });
    })();
  });
  return calls;
}

function report(name: string, value: unknown): void {
  const body = JSON.stringify(value);
  process.stdout.write(`[M5.12 ${name}] ${body}\n`);
  void test.info().attach(name, { body, contentType: 'application/json' });
}

async function openEfficiencyDrill(page: Page, seed: string): Promise<void> {
  await page.goto(
    `/drills/play?source=generated&type=efficiency&difficulty=normal&length=2&seed=${seed}`,
  );
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await expect(page.getByTestId('drill-result')).toBeVisible();
}

/** The best discards, read off the efficiency table the result shows (§6.1). */
async function bestTiles(page: Page): Promise<string[]> {
  const rows = await page.locator('[data-testid^="eff-row-"]').evaluateAll((list) =>
    list.map((row) => {
      const text = row.querySelector('td.shanten')?.textContent ?? '';
      const counted = /(\d+)-shanten/.exec(text);
      return {
        tile: row.getAttribute('data-testid')!.slice('eff-row-'.length),
        shanten: text.includes('tenpai') ? 0 : counted !== null ? Number(counted[1]) : 99,
        ukeire: Number(row.querySelector('[data-testid="eff-ukeire"]')?.textContent?.trim()),
      };
    }),
  );
  const fewest = Math.min(...rows.map((r) => r.shanten));
  const top = Math.max(...rows.filter((r) => r.shanten === fewest).map((r) => r.ukeire));
  return rows.filter((r) => r.shanten === fewest && r.ukeire === top).map((r) => r.tile);
}

const SUITS: Record<string, string> = {
  m: '(man|characters?|crak)',
  p: '(pin|circles?|dots?)',
  s: '(sou|bamboo|bams?)',
};
const HONOURS = [
  '',
  'east',
  'south',
  'west',
  'north',
  '(haku|white)',
  '(hatsu|green)',
  '(chun|red dragon)',
];

/** The ways a reply may name a tile: its notation, or the number and suit in words. */
function tilePattern(tile: string): RegExp {
  const n = tile[0]!;
  const suit = tile[1]!;
  if (suit === 'z') return new RegExp(`\\b${tile}\\b|\\b${HONOURS[Number(n)]!}\\b`, 'i');
  const number = n === '0' ? '5' : n;
  return new RegExp(`\\b${number}${suit}\\b|\\b${number}[- ]?${SUITS[suit]!}\\b`, 'i');
}

test.describe('AC-C4: an invalid key, against the real API', () => {
  test('Test key and Explain both show the 401 message; the template stays', async ({ page }) => {
    const calls = recordCalls(page);
    await page.goto('/settings');
    await page.getByTestId('claude-key').fill(INVALID_KEY);
    await page.getByTestId('claude-key-save').click();
    await page.getByTestId('claude-test-key').click();
    await expect(page.getByTestId('claude-test-result')).toHaveText('Claude rejected this key.', {
      timeout: 30_000,
    });
    await evidence(page, 'M5.12', 'ac-c4-test-key-401');

    await openEfficiencyDrill(page, 'live-c4');
    await page.getByTestId('claude-explain').click();
    const error = page.getByTestId('claude-error');
    await expect(error).toContainText('Claude rejected this key.', { timeout: 30_000 });
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('claude-settings-link')).toBeVisible();
    await expect(page.getByTestId('drill-result').getByTestId('coach-in-numbers')).toBeVisible();
    await evidence(page, 'M5.12', 'ac-c4-explain-401');

    report('ac-c4-calls', calls);
    expect(calls.map((c) => [c.method, c.status])).toEqual([
      ['GET', 401],
      ['POST', 401],
    ]);
  });
});

test.describe('AC-C1 to AC-C3: a real key', () => {
  test.skip(() => realKey() === null, 'no key in frontend/.claude-key.local');

  test('AC-C1, AC-C2: Explain streams and names the best move; a follow-up stays on the position', async ({
    page,
  }) => {
    const key = realKey()!;
    const calls = recordCalls(page);
    await putKey(page, key);
    await page.goto('/settings');
    await page.getByTestId('claude-test-key').click();
    await expect(page.getByTestId('claude-test-result')).toHaveAttribute('data-ok', 'true', {
      timeout: 30_000,
    });

    await openEfficiencyDrill(page, 'live-c1');
    const best = await bestTiles(page);
    expect(best.length).toBeGreaterThan(0);

    await page.getByTestId('claude-explain').click();
    // Streaming: part of the answer is on screen while Claude is still writing.
    await page.waitForFunction(
      () => {
        const turn = document.querySelector('[data-testid="claude-turn"][data-status="streaming"]');
        return (turn?.querySelector('[data-testid="claude-answer"]')?.textContent ?? '').length > 0;
      },
      undefined,
      { timeout: 90_000, polling: 'raf' },
    );
    const answer = page.getByTestId('claude-answer').first();
    await expect(page.getByTestId('claude-turn').first()).toHaveAttribute('data-status', 'done', {
      timeout: 120_000,
    });
    const explanation = (await answer.textContent()) ?? '';
    await expect(page.getByTestId('drill-result').getByTestId('coach-in-numbers')).toBeVisible();
    await evidence(page, 'M5.12', 'ac-c1-explain');
    report('ac-c1', { best, explanation });
    expect(
      best.some((tile) => tilePattern(tile).test(explanation)),
      `the explanation names a best discard (${best.join(', ')})`,
    ).toBe(true);

    const hand = await page
      .locator('[data-testid="board-hand"] mj-tile')
      .evaluateAll((tiles) => tiles.map((t) => t.getAttribute('data-tile') ?? ''));
    await page
      .getByTestId('claude-question')
      .fill('Which tiles would the best discard leave me waiting to draw?');
    await page.getByTestId('claude-ask').click();
    await expect(page.getByTestId('claude-turn').nth(1)).toHaveAttribute('data-status', 'done', {
      timeout: 120_000,
    });
    const followUp = (await page.getByTestId('claude-answer').nth(1).textContent()) ?? '';
    await evidence(page, 'M5.12', 'ac-c2-follow-up');
    report('ac-c2', { hand, followUp });
    // About the same position: it names tiles, and tiles of this hand's suits.
    const suits = new Set(hand.map((t) => t[1]));
    expect(
      [...suits].some((suit) => new RegExp(`\\b[0-9]${suit!}\\b`).test(followUp)) ||
        hand.some((tile) => tilePattern(tile).test(followUp)),
      'the follow-up talks about this hand',
    ).toBe(true);

    report('ac-c1-c2-calls', calls);
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.map((c) => c.status)).toEqual([200, 200]);
    // M5.3: the fallback beta and fallbacks accepted from a browser, on Opus.
    expect(posts[0]).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default' });
    expect(posts[0]?.beta).toContain('server-side-fallback-2026-07-01');
  });

  test('M5.3: Sonnet takes fallbacks too, and Haiku answers without them', async ({ page }) => {
    const calls = recordCalls(page);
    await putKey(page, realKey()!);
    for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5']) {
      await page.goto('/settings');
      await page.getByTestId(`claude-model-${model}`).click();
      await openEfficiencyDrill(page, `live-${model}`);
      await page.getByTestId('claude-explain').click();
      await expect(page.getByTestId('claude-turn').first()).toHaveAttribute('data-status', 'done', {
        timeout: 120_000,
      });
    }
    report('m5.3-calls', calls);
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toEqual([
      expect.objectContaining({ model: 'claude-sonnet-5-5', fallbacks: 'default', status: 200 }),
      expect.objectContaining({ model: 'claude-haiku-5-5', fallbacks: undefined, status: 200 }),
    ]);
    await page.goto('/settings');
    await expect(page.getByTestId('claude-usage')).toContainText('(estimate)');
    await evidence(page, 'M5.12', 'usage-line');
  });

  test('AC-C3: the study summary gives 1–3 focus items, and each starts a drill', async ({
    page,
  }) => {
    const calls = recordCalls(page);
    await putKey(page, realKey()!);
    // Something to summarise: two answered problems.
    await openEfficiencyDrill(page, 'live-c3');
    await expect(page.getByTestId('drill-result')).toHaveAttribute('data-saved', 'true');

    await page.goto('/progress');
    await page.getByTestId('study-ask').click();
    await expect(page.getByTestId('study-summary')).toBeVisible({ timeout: 120_000 });
    const items = page.getByTestId('study-focus');
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(3);
    await evidence(page, 'M5.12', 'ac-c3-summary');
    const summary = await page.getByTestId('study-summary').textContent();
    const links = await page
      .getByTestId('study-start')
      .evaluateAll((list) => list.map((a) => a.getAttribute('href') ?? ''));
    report('ac-c3', { summary, links });

    for (const link of links) {
      await page.goto(link);
      await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
    }
    report('ac-c3-calls', calls);
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.status)).toEqual([200]);
  });
});
