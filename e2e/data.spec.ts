import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { progressFixture } from '../src/app/features/progress/progress.fixture';

import {
  consoleErrors,
  evidence,
  expectAccessible,
  playToEnd,
  readStore,
  seedDatabase,
  startCoached,
  storeCounts,
} from './support/app';
import { TEST_KEY } from './support/claude';

/**
 * Settings → Your data in the running app (TASKS M6.2; `SPEC.md` A20, §5.4): the real download,
 * the real file picker, the confirmations, and the browser's own IndexedDB.
 *
 * - **AC-S1** export, reset, then import gives back the same games, attempts, cards and settings,
 *   and no Claude key;
 * - **AC-S2** an invalid or foreign file changes nothing and says why.
 */

test.describe.configure({ timeout: 180_000 });

const FIXTURE_COUNTS = { games: 0, decisions: 12, attempts: 277, srsCards: 8, curatedProgress: 0 };

/**
 * Practice in the database, a few settings changed, and a key remembered. With `game`, also a
 * one-hand game played to the end in this browser (its decisions and the card its slip made) and a
 * curated result: every store AC-S1 names holds something.
 */
async function setUp(page: Page, game = false): Promise<Record<string, number>> {
  if (game) {
    // e2e-24: the scripted player's first decision is a slip, so the game makes a card too.
    await startCoached(page, 'e2e-24', 'silent');
    await playToEnd(page);
  }
  await page.goto('/progress');
  await expect(page.getByTestId('boxes')).toBeVisible();
  const fixture = progressFixture(Date.now());
  await seedDatabase(page, {
    attempts: fixture.attempts,
    decisions: fixture.decisions,
    srsCards: fixture.cards,
    ...(game
      ? {
          curatedProgress: [
            {
              setId: 'fu-counting',
              itemId: 'pinfu-tsumo',
              best: { correct: true, at: Date.now() },
            },
          ],
        }
      : {}),
  });
  const counts = await storeCounts(page);
  if (game) {
    expect(counts['games']).toBe(1);
    expect(counts['curatedProgress']).toBe(1);
    expect(counts['decisions']).toBeGreaterThan(FIXTURE_COUNTS.decisions);
    expect(counts['srsCards']).toBeGreaterThan(FIXTURE_COUNTS.srsCards);
  } else {
    expect(counts).toEqual(FIXTURE_COUNTS);
  }

  await page.goto('/settings');
  await page.getByTestId('tileset-high-contrast').click();
  await page.getByTestId('bot-level-hard').click();
  await page.getByTestId('claude-remember').check();
  await page.getByTestId('claude-key').fill(TEST_KEY);
  await page.getByTestId('claude-key-save').click();
  await expect(page.getByTestId('claude-key-status')).toContainText('remembered on this device');
  return counts;
}

/** "N games, N drill answers, N review cards and N curated results", as the app words it. */
function holds(counts: Record<string, number>): string {
  const n = (count: number | undefined, one: string, many: string) =>
    `${String(count)} ${count === 1 ? one : many}`;
  return `${n(counts['games'], 'game', 'games')}, ${n(counts['attempts'], 'drill answer', 'drill answers')}, ${n(counts['srsCards'], 'review card', 'review cards')} and ${n(counts['curatedProgress'], 'curated result', 'curated results')}`;
}

async function exportFile(page: Page, counts: Record<string, number>): Promise<string> {
  const download = page.waitForEvent('download');
  await page.getByTestId('data-export').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^mahjong-trainer-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByTestId('data-result')).toContainText(`Exported ${holds(counts)}`);
  return file.path();
}

async function pick(page: Page, name: string, contents: string): Promise<void> {
  await page.getByTestId('data-import-file').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(contents),
  });
}

const checked = (page: Page, id: string) =>
  expect(page.getByTestId(id)).toHaveAttribute('aria-checked', 'true');

test('AC-S1: export, reset, then import gives back the same data and settings, and no key', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const before = await setUp(page, true);
  const decisionsBefore = await readStore(page, 'decisions');

  const path = await exportFile(page, before);
  const text = readFileSync(path, 'utf8');
  expect(text).not.toContain(TEST_KEY);
  // [L.11] Version 2: the played game's decisions are in the file without their verdicts (Import
  // grades them again); the fixture's, whose games are not in the file, keep theirs.
  const exported = JSON.parse(text) as {
    version: number;
    stores: { games: { id: string }[]; decisions: { gameId: string; verdicts?: unknown }[] };
  };
  expect(exported.version).toBe(2);
  const played = exported.stores.games[0]!.id;
  const ofTheGame = exported.stores.decisions.filter((d) => d.gameId === played);
  expect(ofTheGame.length).toBeGreaterThan(0);
  expect(ofTheGame.every((d) => d.verdicts === undefined)).toBe(true);
  expect(
    exported.stores.decisions.filter((d) => d.gameId !== played).every((d) => d.verdicts),
  ).toBe(true);

  // Reset: a confirmation first, focus on the safe answer; Escape and "Keep it all" change nothing.
  await page.getByTestId('data-reset').click();
  await expect(page.getByTestId('reset-confirm')).toBeVisible();
  await expect(page.getByTestId('reset-no')).toBeFocused();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('reset-confirm')).toHaveCount(0);
  await page.getByTestId('data-reset').click();
  await page.getByTestId('reset-no').click();
  expect(await storeCounts(page)).toEqual(before);

  await page.getByTestId('data-reset').click();
  await page.getByTestId('reset-yes').click();
  await expect(page.getByTestId('data-result')).toContainText('Everything is reset');
  expect(await storeCounts(page)).toEqual({
    games: 0,
    decisions: 0,
    attempts: 0,
    srsCards: 0,
    curatedProgress: 0,
  });
  await checked(page, 'tileset-traditional');
  await checked(page, 'bot-level-normal');
  await expect(page.getByTestId('claude-key-status')).toContainText('No key is set');
  expect(
    await page.evaluate(() => [
      localStorage.getItem('mj.claude.key'),
      sessionStorage.getItem('mj.claude.key'),
    ]),
  ).toEqual([null, null]);
  await page.goto('/progress');
  await expect(page.getByTestId('boxes-empty')).toBeVisible();
  // Reset takes the game too: Home offers no game to resume, Games is empty.
  await page.goto('/games');
  await expect(page.getByTestId('games-empty')).toBeVisible();
  await page.goto('/settings');

  // Import: the file is checked, then a confirmation says what it holds.
  await page.getByTestId('data-import-file').setInputFiles(path);
  await expect(page.getByTestId('import-confirm')).toBeVisible();
  await expect(page.getByTestId('import-summary')).toContainText(holds(before));
  await expect(page.getByTestId('import-no')).toBeFocused();
  await expectAccessible(page);
  await evidence(page, 'M6.2', 'import-confirm');
  await page.getByTestId('import-yes').click();
  await expect(page.getByTestId('data-result')).toContainText(`Imported ${holds(before)}`);
  // Focus lands on the result, not on the page: the button that opened the dialog was busy.
  await expect(page.getByTestId('data-result')).toBeFocused();

  expect(await storeCounts(page)).toEqual(before);
  // [L.11] Every decision is back exactly as it was stored in play: the coach worker graded the
  // game's decisions again, verdicts, tables and all.
  expect(await readStore(page, 'decisions')).toEqual(decisionsBefore);
  await checked(page, 'tileset-high-contrast');
  await checked(page, 'bot-level-hard');
  await expect(page.getByTestId('claude-key-status')).toContainText('No key is set');

  // The same numbers as before the round trip, on the real screens, after a reload.
  await page.goto('/progress');
  await expect(page.getByTestId('accuracy-efficiency').getByTestId('last200')).toHaveText(
    '58% 115 of 200',
    { useInnerText: false },
  );
  await expect(page.getByTestId('boxes-due')).toContainText(
    `3 cards are due now, of ${String(before['srsCards'])} in all.`,
  );
  await evidence(page, 'M6.2', 'progress-after-import');
  // The game came back whole: it is listed, and its review replays it.
  await page.goto('/games');
  await expect(page.getByTestId('game-row')).toHaveCount(1);
  await page
    .getByTestId('game-row')
    .getByRole('link', { name: /Review/ })
    .click();
  await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('timeline-item').first()).toBeVisible();
  expect(errors).toEqual([]);
});

/**
 * **[L.11]** A version 2 file's games are checked in turn, the decisions it left without verdicts
 * graded again in the coach worker, with the progress said, before the learner is asked. **[S09
 * review]** A decision its game's log no longer holds (a grade that outran a take-back) keeps its
 * verdicts in the file and comes back as it was; a decision without verdicts that its log does not
 * hold refuses the file, by name. Nothing is ever left out (A30).
 */
test('[L.11] a version 2 file is checked game by game; a stale decision comes back whole, a bad one refuses the file', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const before = await setUp(page, true);
  interface Decision {
    id: string;
    gameId: string;
    actionIndex: number;
    verdicts?: unknown;
  }
  const game = (await readStore(page, 'games'))[0]!;
  const played = (await readStore(page, 'decisions')) as unknown as Decision[];
  // A grade written for a move the log no longer has (it outran a take-back), as play stores one.
  const stale = {
    ...played.find((d) => d.gameId === game.id)!,
    id: `${game.id}:99999`,
    actionIndex: 99_999,
  };
  await seedDatabase(page, { decisions: [stale] });
  const decisionsBefore = await readStore(page, 'decisions');
  expect(decisionsBefore).toHaveLength(before['decisions']! + 1);

  const path = await exportFile(page, before);
  const file = JSON.parse(readFileSync(path, 'utf8')) as {
    stores: { games: { id: string }[]; decisions: Decision[] };
  };
  const inFile = file.stores.decisions.filter((d) => d.gameId === game.id);
  expect(inFile.filter((d) => d.verdicts !== undefined).map((d) => d.id)).toEqual([stale.id]);
  const ofTheGame = inFile.filter((d) => d.id !== stale.id);
  // The one game twenty-one times over, each copy with its own decisions (none graded).
  const COPIES = 20;
  for (let n = 1; n <= COPIES; n++) {
    const id = `${game.id}-copy-${String(n)}`;
    file.stores.games.push({ ...file.stores.games[0]!, id });
    for (const d of ofTheGame) {
      file.stores.decisions.push({ ...d, gameId: id, id: `${id}:${String(d.actionIndex)}` });
    }
  }

  // One decision without verdicts moved to where its log has no move: refused, naming it.
  const bad = structuredClone(file);
  const at = bad.stores.decisions.findIndex((d) => d.gameId === `${game.id}-copy-3`);
  bad.stores.decisions[at]!.actionIndex = 99_998;
  await pick(page, 'one-bad-decision.json', JSON.stringify(bad));
  await expect(page.getByTestId('data-result')).toHaveText(
    `This export is damaged at stores.decisions[${String(at)}].verdicts: its game’s log has no such move at action 99998, so it cannot be graded again. Nothing was changed.`,
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('import-confirm')).toHaveCount(0);
  await evidence(page, 'L.11', 'import-refused-bad-decision');
  expect(await readStore(page, 'decisions')).toEqual(decisionsBefore);

  // Every progress line the page shows, however briefly.
  await page.evaluate(() => {
    const seen: string[] = [];
    (globalThis as { progressSeen?: string[] }).progressSeen = seen;
    new MutationObserver(() => {
      const line = document.querySelector('[data-testid="data-progress"]')?.textContent?.trim();
      if (line !== undefined && seen.at(-1) !== line) seen.push(line);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const started = Date.now();
  await pick(page, 'twenty-one-games.json', JSON.stringify(file));
  await expect(page.getByTestId('import-confirm')).toBeVisible({ timeout: 60_000 });
  const took = Date.now() - started;
  test.info().annotations.push({
    type: 'L.11 timing',
    description: `21 one-hand games checked and graded in ${String(took)} ms (${String(Math.round(took / 21))} ms a game)`,
  });

  // Lines are drawn when the page draws, so which ones are seen depends on timing: at least one,
  // each well-formed, the game number never going back.
  const seen = await page.evaluate(
    () => (globalThis as { progressSeen?: string[] }).progressSeen ?? [],
  );
  expect(seen.length).toBeGreaterThan(0);
  const numbers = seen.map((line) => {
    const match = /^Checking the file: game (\d+) of 21…$/.exec(line);
    expect(match, line).not.toBeNull();
    return Number(match![1]);
  });
  expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  await expect(page.getByTestId('data-progress')).toHaveCount(0);
  await expect(page.getByTestId('import-summary')).toContainText('21 games');
  await expectAccessible(page);
  await evidence(page, 'L.11', 'import-confirm-21-games');
  await page.getByTestId('import-yes').click();
  await expect(page.getByTestId('data-result')).toContainText('Imported 21 games');

  const counts = await storeCounts(page);
  expect(counts['games']).toBe(21);
  expect(counts['decisions']).toBe(decisionsBefore.length + COPIES * ofTheGame.length);
  const stored = await readStore(page, 'decisions');
  // Every decision that was here is back exactly as it was, the stale one with its verdicts…
  const byId = new Map(stored.map((d) => [d.id, d]));
  expect(decisionsBefore.map((d) => byId.get(d.id))).toEqual(decisionsBefore);
  // …and each copy's decisions carry the verdicts its original was given in play.
  const original = stored.filter(
    (d) => (d as unknown as Decision).gameId === game.id && d.id !== stale.id,
  );
  const copy = stored.filter((d) => (d as unknown as Decision).gameId === `${game.id}-copy-7`);
  const verdictsOf = (records: { id: string }[]) =>
    records
      .map((d) => d as unknown as Decision)
      .sort((a, b) => a.actionIndex - b.actionIndex)
      .map((d) => d.verdicts);
  expect(verdictsOf(copy)).toEqual(verdictsOf(original));
  expect(verdictsOf(original).every((v) => Array.isArray(v))).toBe(true);
  expect(errors).toEqual([]);
});

test('AC-S2: an invalid or foreign file changes nothing and says why', async ({ page }) => {
  const errors = consoleErrors(page);
  const counts = await setUp(page);
  const path = await exportFile(page, counts);
  const good = JSON.parse(readFileSync(path, 'utf8')) as {
    settings: Record<string, unknown>;
    stores: { srsCards: { box: unknown }[] };
  };

  const cases: [string, string, RegExp][] = [
    ['notes.txt', 'just some notes', /not a Mahjong Trainer export.*not JSON/],
    ['package.json', '{"name":"x","version":"1.0.0"}', /not a Mahjong Trainer export/],
    [
      'set.json',
      '{"format":"mahjong-trainer-set","id":"x","items":[]}',
      /It is a curated drill set/,
    ],
    ['future.json', JSON.stringify({ ...good, version: 99 }), /newer version of the app/],
    [
      'damaged.json',
      JSON.stringify({
        ...good,
        stores: { ...good.stores, srsCards: [{ ...good.stores.srsCards[0], box: 9 }] },
      }),
      /damaged at stores\.srsCards\[0\]\.box/,
    ],
    // [S08, A30] A setting this build cannot use: a tile set it does not draw broke the board.
    [
      'newer-tiles.json',
      JSON.stringify({ ...good, settings: { ...good.settings, tileSet: 'modern' } }),
      /cannot use: settings\.tileSet is "modern"/,
    ],
  ];
  for (const [name, contents, reason] of cases) {
    await pick(page, name, contents);
    await expect(page.getByTestId('data-result')).toHaveAttribute('data-ok', 'false');
    await expect(page.getByTestId('data-result')).toHaveText(reason);
    await expect(page.getByTestId('data-result')).toContainText('nothing was changed', {
      ignoreCase: true,
    });
    await expect(page.getByTestId('import-confirm')).toHaveCount(0);
  }
  await expectAccessible(page);
  await evidence(page, 'M6.2', 'import-refused');

  // A valid file, then "Keep what I have": nothing changes either.
  await pick(
    page,
    'empty.json',
    JSON.stringify({
      ...good,
      stores: { ...good.stores, attempts: [], srsCards: [], decisions: [] },
    }),
  );
  await expect(page.getByTestId('import-summary')).toContainText('0 drill answers');
  await page.getByTestId('import-no').click();

  expect(await storeCounts(page)).toEqual(FIXTURE_COUNTS);
  await expect(page.getByTestId('tileset-high-contrast')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('claude-key-status')).toContainText('remembered on this device');
  expect(errors).toEqual([]);
});

test('[S08, A30] another open tab reloads after a reset, and shows what is stored now', async ({
  page,
  context,
}) => {
  await setUp(page);
  // A second tab on the same browser, showing the high-contrast tiles the first one set.
  const other = await context.newPage();
  const errors = consoleErrors(other);
  await other.goto('/progress');
  await expect(other.getByTestId('boxes-due')).toContainText('of 8 in all');
  await other.evaluate(() => {
    (globalThis as { stale?: boolean }).stale = true;
  });

  // Armed before the reset: the other tab's next load is the reload the reset causes. (Polling it
  // instead raced the navigation on the live site, where the reload takes longer than locally.)
  const reloaded = other.waitForEvent('load');
  await page.getByTestId('data-reset').click();
  await page.getByTestId('reset-yes').click();
  await expect(page.getByTestId('data-result')).toContainText('Everything is reset');
  await expect(page.getByTestId('data-result')).toBeFocused();

  // The other tab reloaded by itself (its page state is gone) and shows the empty store.
  await reloaded;
  expect(await other.evaluate(() => (globalThis as { stale?: boolean }).stale ?? false)).toBe(
    false,
  );
  await expect(other.getByTestId('boxes-empty')).toBeVisible();
  // The signal is not left behind in storage.
  expect(await other.evaluate(() => localStorage.getItem('mj.data.replaced'))).toBeNull();
  expect(errors).toEqual([]);
});

test('[S08 review] an import that changes the language says how it went after the reload', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const counts = await setUp(page);
  const path = await exportFile(page, counts);
  const file = JSON.parse(readFileSync(path, 'utf8')) as { settings: Record<string, unknown> };
  await pick(
    page,
    'ja.json',
    JSON.stringify({ ...file, settings: { ...file.settings, locale: 'ja' } }),
  );
  await page.getByTestId('import-yes').click();

  // Translations are installed before the app starts, so the page reloads into Japanese, and the
  // result is still there to read, once, with focus where a screen reader will find it.
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByTestId('data-result')).toContainText(`Imported ${holds(counts)}`);
  await expect(page.getByTestId('data-result')).toBeFocused();
  expect(await page.evaluate(() => sessionStorage.getItem('mj.data.result'))).toBeNull();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByTestId('data-result')).toHaveCount(0);
  expect(errors.filter((line) => !/No translation found/.test(line))).toEqual([]);
});
