import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import type { ConsoleMessage, Page } from '@playwright/test';

import {
  consoleErrors,
  evidence,
  expectAccessible,
  openReview,
  playToEnd,
  startCoached,
} from './support/app';
import { TEST_KEY, fakeClaude, indexedDbDump, withKey } from './support/claude';

/**
 * The Claude coach in the running app (TASKS M5.1, M5.5–M5.7, M5.9; AC-C1 to AC-C5), with
 * `api.anthropic.com` answered by `support/claude.ts`.
 *
 * Everything on the page is real: the settings screen, the key store, the SDK built in the
 * browser, a cross-origin request under the page's CSP. Only Anthropic's answer is canned, so
 * **what passes here is MOCKED** as far as the API goes: it proves what leaves the browser and how
 * each reply is shown. The real API is `claude-live.spec.ts`.
 */

test.describe.configure({ timeout: 180_000 });

const drillUrl = (type: string, seed: string): string =>
  `/drills/play?${new URLSearchParams({ source: 'generated', type, difficulty: 'normal', length: '2', seed }).toString()}`;

async function answerEfficiency(page: Page): Promise<void> {
  await page.goto(drillUrl('efficiency', 'claude-e2e'));
  await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
  await expect(page.getByTestId('drill-result')).toBeVisible();
}

/**
 * The page does not scroll sideways. [S07] At 360 px on Linux the panel's question field held the
 * card at its full width, the page overflowed, and every click on the panel missed (CI run
 * 47347316835). Windows' narrower metrics hid it locally, so the check is here, where CI runs it.
 */
async function expectNoSideScroll(page: Page, where: string): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.scrollingElement?.scrollWidth ?? 0,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `sideways scroll on ${where}`).toBeLessThanOrEqual(client);
}

/** Every console message, of every type, for the key check. */
function allConsole(page: Page): string[] {
  const out: string[] = [];
  page.on('console', (message: ConsoleMessage) => out.push(message.text()));
  return out;
}

test.describe('Settings → Claude coach (M5.1, AC-C5)', () => {
  test('the key: this tab by default, the device with Remember, nowhere after Forget', async ({
    page,
  }) => {
    const errors = consoleErrors(page);
    const fake = await fakeClaude(page);
    fake.modelsReply = { text: '', model: 'claude-opus-5-5' };
    await page.goto('/settings');
    const panel = page.getByTestId('claude-settings');
    await expect(panel).toContainText(
      'The key stays in this browser and goes only to Anthropic, with what you ask about',
    );
    await expect(panel).toContainText("Requests are billed to the key's owner.");
    await expect(page.getByTestId('claude-key-status')).toContainText('No key is set');
    await expect(page.getByTestId('claude-test-key')).toBeDisabled();
    await expect(page.getByTestId('claude-remember')).not.toBeChecked();
    // A19: Opus is the default, and the radiogroup offers the three models.
    await expect(page.getByTestId('claude-model-claude-opus-5-5')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(panel.getByRole('radio')).toHaveCount(3);
    await expect(page.getByTestId('claude-usage')).toContainText('No Claude requests yet');

    const field = page.getByTestId('claude-key');
    await expect(field).toHaveAttribute('type', 'password');
    await field.fill(TEST_KEY);
    await page.getByTestId('claude-key-save').click();
    await expect(page.getByTestId('claude-key-status')).toContainText('for this tab only');
    // The field is cleared, and the key is never shown back.
    await expect(field).toHaveValue('');

    const stores = () =>
      page.evaluate(() => ({
        session: sessionStorage.getItem('mj.claude.key'),
        local: localStorage.getItem('mj.claude.key'),
      }));
    expect(await stores()).toEqual({ session: TEST_KEY, local: null });

    await page.getByTestId('claude-remember').check();
    expect(await stores()).toEqual({ session: null, local: TEST_KEY });
    await expect(page.getByTestId('claude-key-status')).toContainText('remembered on this device');

    // Test key: one GET to the Models API for the selected model, with the key in its header.
    await page.getByTestId('claude-test-key').click();
    await expect(page.getByTestId('claude-test-result')).toHaveAttribute('data-ok', 'true');
    await expect(page.getByTestId('claude-test-result')).toContainText(
      'works with Claude Opus 5.5',
    );
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.method).toBe('GET');
    expect(new URL(fake.calls[0]!.url).pathname).toBe('/v1/models/claude-opus-5-5');
    // SDK 1.17 sends an API key as a bearer token (API version 2026-10-21), not as `x-api-key`.
    expect(fake.calls[0]?.headers['authorization']).toBe(`Bearer ${TEST_KEY}`);
    expect(fake.calls[0]?.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    await evidence(page, 'M5.1', 'settings-key-remembered');
    await expectAccessible(page);

    // A rejected key says so.
    fake.modelsReply = { status: 401, type: 'authentication_error', message: 'invalid x-api-key' };
    await page.getByTestId('claude-test-key').click();
    await expect(page.getByTestId('claude-test-result')).toHaveAttribute('data-ok', 'false');
    await expect(page.getByTestId('claude-test-result')).toContainText('Claude rejected this key.');

    await page.getByTestId('claude-remember').uncheck();
    expect(await stores()).toEqual({ session: TEST_KEY, local: null });

    await page.getByTestId('claude-forget-key').click();
    expect(await stores()).toEqual({ session: null, local: null });
    await expect(page.getByTestId('claude-key-status')).toContainText('No key is set');
    await page.reload();
    await expect(page.getByTestId('claude-key-status')).toContainText('No key is set');

    // The model is a setting; picking one is kept.
    await page.getByTestId('claude-model-claude-haiku-5-5').click();
    await page.reload();
    await expect(page.getByTestId('claude-model-claude-haiku-5-5')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(errors.filter((e) => !e.includes('401'))).toEqual([]);
  });
});

test.describe('Explain and Ask the coach (M5.5, M5.6, AC-C1, AC-C2)', () => {
  test('a drill result: Explain streams under the template; a follow-up carries the conversation', async ({
    page,
  }) => {
    const errors = consoleErrors(page);
    const logged = allConsole(page);
    await withKey(page);
    const fake = await fakeClaude(page, [
      { text: 'The tile you cut was one of your best connectors.\n\nKeep the 4p next time.' },
      { text: 'Because the 9s connects to nothing.' },
    ]);
    await answerEfficiency(page);

    const coach = page.getByTestId('claude-coach');
    await expect(coach).toBeVisible();
    // The template is on screen before Claude says a word, and stays (A10).
    const template = page.getByTestId('drill-result').getByTestId('coach-in-numbers');
    await expect(template).toBeVisible();
    await expectNoSideScroll(page, 'a drill result with the Claude panel');
    await page.getByTestId('claude-explain').click();
    await expect(page.getByTestId('claude-answer').first()).toHaveText(
      'The tile you cut was one of your best connectors.\n\nKeep the 4p next time.',
    );
    await expect(template).toBeVisible();
    await expect(page.getByTestId('claude-explain')).toHaveCount(0);

    await page.getByTestId('claude-question').fill('Why not the 9s?');
    await page.getByTestId('claude-ask').click();
    await expect(page.getByTestId('claude-answer').nth(1)).toHaveText(
      'Because the 9s connects to nothing.',
    );
    await evidence(page, 'M5.5', 'drill-explain-and-chat');
    await expectAccessible(page);

    // M5.9: what left the browser.
    expect(fake.calls).toHaveLength(2);
    const [first, second] = fake.calls;
    expect(new URL(first!.url).origin).toBe('https://api.anthropic.com');
    expect(new URL(first!.url).pathname).toBe('/v1/messages');
    expect(first!.headers['authorization']).toBe(`Bearer ${TEST_KEY}`);
    expect(first!.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(first!.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(first!.body).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      stream: true,
      output_config: { effort: 'medium' },
      fallbacks: 'default',
    });
    expect(first!.body).not.toHaveProperty('thinking');
    const system = first!.body?.['system'] as { text: string; cache_control: unknown }[];
    expect(system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    const turn = (first!.body?.['messages'] as { content: string }[])[0]!.content;
    expect(turn).toContain('<position>');
    expect(turn).toMatch(/<choice>The learner discarded \d[mpsz]\.<\/choice>/);
    expect(turn).toContain('<verdict>');
    const history = second!.body?.['messages'] as { role: string; content: string }[];
    expect(history.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);

    // The next problem is a new subject: a new, empty conversation.
    await page.getByTestId('drill-next').click();
    await expect(page.getByTestId('drill-problem')).toBeVisible();
    await page.locator('[data-testid="board-hand"] [role="button"]').first().click();
    await expect(page.getByTestId('claude-explain')).toBeVisible();
    await expect(page.getByTestId('claude-turn')).toHaveCount(0);

    expect(logged.filter((text) => text.includes(TEST_KEY))).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a review decision has the same panel, about the learner’s own view', async ({ page }) => {
    await withKey(page);
    const fake = await fakeClaude(page, [{ text: 'You broke a good shape there.' }]);
    await startCoached(page, 'e2e-24', 'silent');
    await playToEnd(page);
    await openReview(page);

    const card = page.getByTestId('review-card');
    await expect(card.getByTestId('coach-grade')).toContainText('Mistake');
    await expectNoSideScroll(page, 'a review card with the Claude panel');
    await card.getByTestId('claude-explain').click();
    await expect(card.getByTestId('claude-answer')).toHaveText('You broke a good shape there.');
    await expect(card.getByTestId('coach-say')).toBeVisible();
    const turn = (fake.calls[0]?.body?.['messages'] as { content: string }[])[0]!.content;
    expect(turn).toMatch(/^A decision from a game/);
    expect(turn).toMatch(/<choice>The learner chose: cut \d[mpsz]\.<\/choice>/);
    // Only the learner's own concealed tiles: the others are unknown even with Show all hands.
    expect(turn).toContain("other players' concealed tiles are unknown");
    await evidence(page, 'M5.5', 'review-explain');
  });
});

test.describe('failures (§8.5, AC-C4)', () => {
  const cases = [
    {
      name: '401',
      reply: { status: 401, type: 'authentication_error' },
      text: 'Claude rejected this key.',
      settings: true,
    },
    {
      name: '404 model',
      reply: { status: 404, type: 'not_found_error', message: 'model: claude-opus-5-5' },
      text: "This key can't use Claude Opus 5.5.",
      settings: true,
    },
    {
      name: '429 spend cap',
      reply: { status: 429, type: 'rate_limit_error' },
      text: "This key's monthly spending limit is reached.",
      settings: false,
    },
    {
      name: '400',
      reply: { status: 400, type: 'invalid_request_error', message: 'messages: bad' },
      text: 'Something went wrong building the request.',
      settings: false,
    },
    {
      name: 'offline',
      reply: { offline: true as const },
      text: "Can't reach Claude.",
      settings: false,
    },
    {
      name: 'refusal',
      reply: { text: 'I would rather not.', stopReason: 'refusal' },
      text: 'Claude declined to answer this one.',
      settings: false,
    },
  ];

  for (const c of cases) {
    test(`${c.name}: one sentence, role=alert, and the template stays`, async ({ page }) => {
      await withKey(page);
      await fakeClaude(page, [c.reply]);
      await answerEfficiency(page);
      await page.getByTestId('claude-explain').click();
      const error = page.getByTestId('claude-error');
      await expect(error).toBeVisible();
      await expect(error).toHaveAttribute('role', 'alert');
      await expect(error).toContainText(c.text);
      await expect(page.getByTestId('claude-settings-link')).toHaveCount(c.settings ? 1 : 0);
      if (c.name === '400') {
        await expect(page.getByTestId('claude-error-detail')).toContainText('messages: bad');
        await expect(page.getByTestId('claude-error-detail')).toContainText('req_e2e');
      }
      await expect(page.getByTestId('drill-result').getByTestId('coach-in-numbers')).toBeVisible();
      await expect(page.getByTestId('coach-say')).toBeVisible();
      // The page goes on: Next still works.
      await expect(page.getByTestId('drill-next')).toBeEnabled();
      if (c.name === '401') {
        await evidence(page, 'M5.12', 'failure-401');
        await page.getByTestId('claude-settings-link').click();
        await expect(page).toHaveURL(/\/settings$/);
        await page.goBack();
        await expect(page).toHaveURL(/\/drills\/play/);
      }
    });
  }
});

test.describe('What next (M5.7, AC-P2)', () => {
  test('without a key: the rule, as a button that starts a real session', async ({ page }) => {
    const errors = consoleErrors(page);
    await page.goto('/progress');
    await expect(page.getByTestId('rule-skill')).toHaveText('Efficiency drill');
    await expect(page.getByTestId('rule-reason')).toContainText('You have not tried');
    await expect(page.getByTestId('study-claude')).toHaveCount(0);
    await evidence(page, 'M5.7', 'what-next-rule');
    await expectAccessible(page);

    await page.getByTestId('rule-start').click();
    await expect(page).toHaveURL(/\/drills\/play\?.*type=efficiency/);
    await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(page.getByTestId('rule-start')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('with a key: Claude’s summary and presets, each a Start drill button', async ({ page }) => {
    await withKey(page);
    const plan = {
      summary: 'You are new here. Start with waits, then try some scoring.',
      focus: [
        { drillType: 'waits', source: 'generated', difficulty: 'easy', reason: 'Untried.' },
        // No cards are due: the app turns this into new problems rather than an empty session.
        { drillType: 'scoring', source: 'mistakes', difficulty: 'normal', reason: 'Also untried.' },
      ],
    };
    const fake = await fakeClaude(page, [{ text: JSON.stringify(plan) }]);
    await page.goto('/progress');
    await expect(page.getByTestId('rule-start')).toBeVisible();
    await page.getByTestId('study-ask').click();
    await expect(page.getByTestId('study-summary')).toHaveText(plan.summary);
    await expect(page.getByTestId('study-focus')).toHaveCount(2);
    await expect(page.getByTestId('study-focus').nth(1)).toContainText('new problems');
    await evidence(page, 'M5.7', 'what-next-claude');

    const body = fake.calls[0]!.body!;
    expect(body['output_config']).toMatchObject({
      effort: 'medium',
      format: { type: 'json_schema' },
    });
    expect((body['messages'] as { content: string }[])[0]!.content).toMatch(/^<stats>/);

    await page.getByTestId('study-start').nth(1).click();
    await expect(page).toHaveURL(/source=generated/);
    await expect(page).toHaveURL(/type=scoring/);
    await expect(page.getByTestId('drill-problem')).toBeVisible({ timeout: 30_000 });
  });

  test('with a key, a reply that is not a plan fails and the rule stays', async ({ page }) => {
    await withKey(page);
    await fakeClaude(page, [{ text: 'Here is my plan: practise more.' }]);
    await page.goto('/progress');
    await page.getByTestId('study-ask').click();
    await expect(page.getByTestId('study-error')).toContainText('not a study plan');
    await expect(page.getByTestId('rule-start')).toBeVisible();
  });
});

test('M5.9: the key is in no URL, console message, IndexedDB store or settings object', async ({
  page,
}) => {
  const logged = allConsole(page);
  const urls: string[] = [];
  /** Requests to anywhere but Anthropic that carry the key in a header or body. */
  const leaks: Promise<string | null>[] = [];
  page.on('request', (request) => {
    urls.push(request.url());
    if (request.url().startsWith('https://api.anthropic.com/')) return;
    leaks.push(
      request.allHeaders().then((headers) => {
        const sent = `${JSON.stringify(headers)} ${request.postData() ?? ''}`;
        return sent.includes(TEST_KEY) ? request.url() : null;
      }),
    );
  });
  page.on('framenavigated', (frame) => urls.push(frame.url()));
  const fake = await fakeClaude(page, [{ text: 'Fine.' }]);

  // Entered through the screen, with Remember on, the way a learner keeps it.
  await page.goto('/settings');
  await page.getByTestId('claude-remember').check();
  await page.getByTestId('claude-key').fill(TEST_KEY);
  await page.getByTestId('claude-key-save').click();
  // A model picked, so the settings object is written and can be searched.
  await page.getByTestId('claude-model-claude-opus-5-5').click();
  await answerEfficiency(page);
  await page.getByTestId('claude-explain').click();
  await expect(page.getByTestId('claude-answer')).toHaveText('Fine.');
  await expect(page.getByTestId('drill-result')).toHaveAttribute('data-saved', 'true');
  await page.goto('/progress');
  await expect(page.getByTestId('rule-start')).toBeVisible();

  expect(urls.length).toBeGreaterThan(5);
  expect(urls.filter((url) => url.includes(TEST_KEY) || url.includes('sk-ant'))).toEqual([]);
  expect(logged.filter((text) => text.includes(TEST_KEY))).toEqual([]);
  // The key went to Anthropic, in the header, and to no one else in any header or body.
  expect(fake.calls.map((call) => new URL(call.url).origin)).toEqual(['https://api.anthropic.com']);
  expect(fake.calls[0]?.headers['authorization']).toBe(`Bearer ${TEST_KEY}`);
  expect((await Promise.all(leaks)).filter((url) => url !== null)).toEqual([]);
  expect(leaks.length).toBeGreaterThan(5);

  const dump = await indexedDbDump(page);
  expect(dump.length).toBeGreaterThan(100);
  expect(dump).not.toContain(TEST_KEY);

  const settings = await page.evaluate(() => localStorage.getItem('mj.settings.v1') ?? '');
  expect(settings).toContain('claudeModel');
  expect(settings).not.toContain(TEST_KEY);
  // Its only home is the key slot itself.
  const local = await page.evaluate(() =>
    Object.keys(localStorage).filter((k) => (localStorage.getItem(k) ?? '').includes('sk-ant')),
  );
  expect(local).toEqual(['mj.claude.key']);
  const session = await page.evaluate(() =>
    Object.keys(sessionStorage).filter((k) => (sessionStorage.getItem(k) ?? '').includes('sk-ant')),
  );
  expect(session).toEqual([]);

  // [M6.2] The export file itself (AC-C5's first clause), downloaded through the screen, with the
  // key still remembered: the answer, its card and the settings are in it; the key is not.
  await page.goto('/settings');
  const download = page.waitForEvent('download');
  await page.getByTestId('data-export').click();
  const file = await (await download).path();
  const text = readFileSync(file, 'utf8');
  const exported = JSON.parse(text) as {
    format: string;
    settings: Record<string, unknown>;
    stores: { attempts: unknown[] };
  };
  expect(exported.format).toBe('mahjong-trainer-export');
  expect(exported.stores.attempts.length).toBeGreaterThan(0);
  expect(exported.settings['claudeModel']).toBe('claude-opus-5-5');
  expect(text).not.toContain(TEST_KEY);
  expect(text).not.toContain('sk-ant');
  expect(await page.evaluate(() => localStorage.getItem('mj.claude.key'))).toBe(TEST_KEY);
});
