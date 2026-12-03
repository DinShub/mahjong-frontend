import { mkdirSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { expectAccessible } from './support/app';

/**
 * Drills (M3, `SPEC.md` §7.1–7.2): every drill type end to end, the acceptance criteria AC-D1 to
 * AC-D8 and the hub's AC-H1 / AC-H2, against the running app on desktop, Pixel 7 and 360 px.
 *
 * Nothing is mocked. Problems are made by the coach worker from seeded self-play, so a test names
 * a seed and always gets the same problem; answers are given through the screen, and what a test
 * checks is what the screen shows. `EVIDENCE_DIR` set saves a screenshot per step for the sprint's
 * evidence folder; unset, nothing is written.
 */

const EVIDENCE = process.env['EVIDENCE_DIR'];

async function evidence(page: Page, task: string, name: string): Promise<void> {
  if (EVIDENCE === undefined || EVIDENCE === '') return;
  const dir = `${EVIDENCE}/${task}`;
  mkdirSync(dir, { recursive: true });
  // JPEG at CSS pixels: evidence is for reading, not for diffing, and a sprint's worth of
  // full-page PNGs at device pixels ran to 29 MB in the specs repo (S05 review). The visual
  // baselines stay PNG.
  await page.screenshot({
    path: `${dir}/${name}-${test.info().project.name}.jpg`,
    type: 'jpeg',
    quality: 70,
    scale: 'css',
    fullPage: true,
  });
}

/** A measured result, on the run's output and attached to the report. */
function report(task: string, result: unknown): void {
  const body = JSON.stringify(result);
  process.stdout.write(`[${task}] ${test.info().project.name} ${body}\n`);
  void test.info().attach(task, { body, contentType: 'application/json' });
}

function sessionUrl(query: Record<string, string>): string {
  return `/drills/play?${new URLSearchParams(query).toString()}`;
}

function generated(type: string, seed: string, extra: Record<string, string> = {}): string {
  return sessionUrl({
    source: 'generated',
    type,
    difficulty: 'normal',
    length: '1',
    seed,
    ...extra,
  });
}

const problem = (page: Page): Locator => page.getByTestId('drill-problem');
const result = (page: Page): Locator => page.getByTestId('drill-result');

/** The hand's tiles that can be tapped now. */
function handTiles(page: Page): Locator {
  return page.locator('[data-testid="board-hand"] [role="button"]');
}

/** Every tile of the learner's hand, drawn tile included, as faces. */
async function handFaces(page: Page): Promise<string[]> {
  return page
    .locator('[data-testid="board-hand"] mj-tile')
    .evaluateAll((tiles) => tiles.map((t) => t.getAttribute('data-tile') ?? ''));
}

/** A plain face's name for a red five (`0p` → `5p`), as efficiency rows name them. */
function plain(tile: string): string {
  return tile.startsWith('0') ? `5${tile[1]!}` : tile;
}

async function openSession(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
}

/**
 * The hand's first `n` tiles of different faces. A defense pick is a face — tapping a second copy
 * of a picked face takes the pick back — so picks are made on distinct faces.
 */
async function distinctTiles(page: Page, n: number): Promise<Locator[]> {
  const tiles = await handTiles(page).all();
  const seen = new Set<string>();
  const out: Locator[] = [];
  for (const tile of tiles) {
    const face = (await tile.getAttribute('data-tile'))!;
    if (seen.has(face)) continue;
    seen.add(face);
    out.push(tile);
    if (out.length === n) break;
  }
  return out;
}

/** Answer whatever drill is on screen, wrongly where the test can be sure it is wrong. */
async function answerAny(page: Page): Promise<void> {
  const type = await problem(page).getAttribute('data-type');
  switch (type) {
    case 'efficiency':
      await handTiles(page).first().click();
      break;
    case 'waits':
      // A generated waits problem is always tenpai, so *Not tenpai* is always wrong.
      await page.getByTestId('not-tenpai').click();
      await page.getByTestId('check-waits').click();
      break;
    case 'scoring': {
      const fields = page.locator('[data-testid^="pay-"]');
      for (let i = 0; i < (await fields.count()); i++) await fields.nth(i).fill('1');
      await page.getByTestId('check-score').click();
      break;
    }
    case 'defense':
      for (const tile of await distinctTiles(page, 3)) await tile.click();
      await page.getByTestId('check-defense').click();
      break;
    default:
      throw new Error(`no drill on screen (${String(type)})`);
  }
  await expect(result(page)).toBeVisible();
}

interface EffRow {
  tile: string;
  shanten: number;
  ukeire: number;
  accepts: { tile: string; left: number }[];
}

/** The efficiency table as the screen shows it: each discard's shanten, count and kinds. */
async function effTable(page: Page): Promise<EffRow[]> {
  return page.locator('[data-testid^="eff-row-"]').evaluateAll((rows) =>
    rows.map((row) => {
      const text = row.querySelector('td.shanten')?.textContent ?? '';
      const counted = /(\d+)-shanten/.exec(text);
      const shanten = text.includes('tenpai') ? 0 : counted !== null ? Number(counted[1]) : -1;
      return {
        tile: row.getAttribute('data-testid')!.slice('eff-row-'.length),
        shanten,
        ukeire: Number(row.querySelector('[data-testid="eff-ukeire"]')?.textContent?.trim()),
        accepts: [...row.querySelectorAll('ul.accepts li:not(.none)')].map((li) => ({
          tile: li.querySelector('mj-tile')?.getAttribute('data-tile') ?? '',
          left: Number(li.querySelector('span')?.textContent?.replace('×', '')),
        })),
      };
    }),
  );
}

/**
 * §6.1, from the table: the top count among the discards that keep the fewest shanten is the
 * mark. The same count is *best*; within 85 % of it or 2 tiles *good*; from 60 % *inaccuracy*;
 * anything less, or a discard that goes back a shanten, a *mistake*.
 */
function expectedEfficiencyGrade(table: EffRow[], tile: string): string {
  const fewest = Math.min(...table.map((row) => row.shanten));
  const top = Math.max(...table.filter((row) => row.shanten === fewest).map((row) => row.ukeire));
  const row = table.find((r) => r.tile === tile)!;
  if (row.shanten > fewest) return 'mistake';
  if (row.ukeire === top) return 'best';
  if (row.ukeire >= 0.85 * top || top - row.ukeire <= 2) return 'good';
  if (row.ukeire >= 0.6 * top) return 'inaccuracy';
  return 'mistake';
}

/** Wait until the answer on screen is stored: the attempt, and any card it made. */
async function saved(page: Page): Promise<void> {
  await expect(result(page)).toHaveAttribute('data-saved', 'true');
}

// ---------------------------------------------------------------------------------------------
// AC-D1, AC-D2, AC-D7: each type, started, answered and graded
// ---------------------------------------------------------------------------------------------

test.describe('each drill end to end (AC-D1)', () => {
  test('efficiency: tap a discard; the coach, and every discard counted (AC-D2)', async ({
    page,
  }) => {
    await openSession(page, generated('efficiency', 'e2e-eff'));
    await expect(page.getByTestId('drill-prompt')).toHaveText('Which tile do you discard?');
    await expect(page.getByTestId('position-board')).toBeVisible();
    await expectAccessible(page);
    await evidence(page, 'M3.5', 'efficiency-question');

    const faces = await handFaces(page);
    expect(faces).toHaveLength(14);
    const distinct = new Set(faces.map(plain));
    const problemId = await problem(page).getAttribute('data-problem-id');

    const chosen = await handTiles(page).nth(2).getAttribute('data-tile');
    await handTiles(page).nth(2).click();
    await expect(result(page)).toBeVisible();
    await expect(page.getByTestId('drill-result-heading')).toBeFocused();

    // Every distinct discard, once, with shanten, tiles that help and the kinds accepted.
    const rows = page.locator('[data-testid^="eff-row-"]');
    await expect(rows).toHaveCount(distinct.size);
    const tiles = await rows.evaluateAll((r) =>
      r.map((row) => row.getAttribute('data-testid')!.slice('eff-row-'.length)),
    );
    expect(new Set(tiles)).toEqual(distinct);
    for (const row of await rows.all()) {
      await expect(row.locator('td').nth(0)).toHaveText(/tenpai|shanten|win/);
      await expect(row.getByTestId('eff-ukeire')).toHaveText(/^\d+$/);
    }

    // The learner's choice and the best are marked, in words as well as colour.
    const yours = page.locator('[data-testid^="eff-row-"][data-yours="true"]');
    await expect(yours).toHaveCount(1);
    await expect(yours).toHaveAttribute('data-testid', `eff-row-${plain(chosen!)}`);
    await expect(yours.getByTestId('eff-mark')).toContainText('yours');
    const best = page.locator('[data-testid^="eff-row-"][data-best="true"]');
    expect(await best.count()).toBeGreaterThan(0);
    await expect(best.first().getByTestId('eff-mark')).toContainText('best');

    // The kinds accepted: listed whenever a discard has tiles that help, and adding up to them.
    const table = await effTable(page);
    for (const row of table) {
      expect(
        row.accepts.reduce((sum, a) => sum + a.left, 0),
        `${row.tile} adds up`,
      ).toBe(row.ukeire);
      if (row.ukeire > 0) expect(row.accepts.length, `${row.tile} lists kinds`).toBeGreaterThan(0);
    }

    // The grade follows §6.1, worked out here from the numbers on the screen.
    const grade = await page.getByTestId('coach-bubble').getAttribute('data-grade');
    expect(grade).toBe(expectedEfficiencyGrade(table, plain(chosen!)));
    if (grade !== 'best') await expect(page.getByTestId('this-one')).toBeVisible();
    await expect(page.getByTestId('drill-live')).toHaveText(/^(Right|Not quite)\./);
    await expectAccessible(page);
    await evidence(page, 'M3.5', 'efficiency-feedback');
    // The problem's own page opens beside the session, which carries on here.
    await expect(page.getByTestId('problem-link')).toHaveAttribute('target', '_blank');

    await page.getByTestId('drill-next').click();
    await expect(page.getByTestId('drill-summary')).toBeVisible();
    await expect(page.getByTestId('drill-score')).toContainText('of 1 right');

    // Every grade this hand can give, each answered on the same problem, opened again by its ID:
    // the app's grade is §6.1's at each boundary the hand has, not only at "best".
    const byGrade = new Map<string, string>();
    for (const row of table) {
      const expected = expectedEfficiencyGrade(table, row.tile);
      if (!byGrade.has(expected)) byGrade.set(expected, row.tile);
    }
    const graded: Record<string, string> = {};
    for (const [expected, tile] of byGrade) {
      await openSession(page, sessionUrl({ problem: problemId! }));
      const faces = await handTiles(page).evaluateAll((ts) =>
        ts.map((t) => t.getAttribute('data-tile') ?? ''),
      );
      await handTiles(page)
        .nth(faces.findIndex((face) => plain(face) === tile))
        .click();
      await expect(result(page)).toBeVisible();
      graded[tile] = (await page.getByTestId('coach-bubble').getAttribute('data-grade'))!;
      expect(graded[tile], `discarding ${tile}`).toBe(expected);
    }
    report('AC-D2', { rows: distinct.size, chosen, grade, graded });
  });

  test('waits: the 34-kind picker and Not tenpai; the waits, found and missed', async ({
    page,
  }) => {
    await openSession(page, generated('waits', 'e2e-waits'));
    await expect(page.getByTestId('drill-prompt')).toHaveText('What does this hand wait on?');
    expect(await handFaces(page)).toHaveLength(13);
    await expect(page.locator('[data-testid^="wait-"][aria-pressed]')).toHaveCount(34);
    await expect(page.getByTestId('check-waits')).toBeDisabled();

    // Not tenpai and the tiles exclude each other.
    await page.getByTestId('wait-3m').click();
    await expect(page.getByTestId('wait-3m')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('not-tenpai').click();
    await expect(page.getByTestId('wait-3m')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('not-tenpai')).toHaveAttribute('aria-pressed', 'true');
    await expectAccessible(page);
    await evidence(page, 'M3.6', 'waits-question');

    await page.getByTestId('check-waits').click();
    await expect(result(page)).toHaveAttribute('data-correct', 'false');
    await expect(page.getByTestId('coach-bubble')).toHaveAttribute('data-grade', 'wrong');
    const rows = page.locator('[data-testid^="wait-row-"]');
    expect(await rows.count()).toBeGreaterThanOrEqual(2);
    await expect(rows.first()).toContainText('Missed');
    await expect(page.getByTestId('drill-live')).toContainText('Not quite.');
    await expectAccessible(page);
    await evidence(page, 'M3.6', 'waits-feedback');
  });

  test('waits: the right faces are graded right', async ({ page }) => {
    // Answer wrong once to read the waits off the table, then answer the same problem right.
    await openSession(page, generated('waits', 'e2e-waits'));
    await page.getByTestId('not-tenpai').click();
    await page.getByTestId('check-waits').click();
    await expect(page.getByTestId('waits-table')).toBeVisible();
    const waits = await page
      .locator('[data-testid^="wait-row-"]')
      .evaluateAll((r) =>
        r.map((row) => row.getAttribute('data-testid')!.slice('wait-row-'.length)),
      );
    const id = await problem(page).getAttribute('data-problem-id');

    await openSession(page, sessionUrl({ problem: id! }));
    for (const tile of waits) await page.getByTestId(`wait-${tile}`).click();
    await page.getByTestId('check-waits').click();
    await expect(result(page)).toHaveAttribute('data-correct', 'true');
    await expect(page.locator('[data-testid^="wait-row-"]').first()).toContainText('You found it');
    await expect(page.getByTestId('drill-live')).toContainText('Right.');
  });

  test('scoring: yaku, han, fu and payment; each part graded on its own', async ({ page }) => {
    await openSession(page, generated('scoring', 'e2e-score'));
    await expect(page.getByTestId('drill-prompt')).toHaveText('What is this hand worth?');
    await expect(page.getByTestId('board-win')).toBeVisible();

    // The payment is what is graded, so it is the one field the form insists on.
    await page.getByTestId('check-score').click();
    await expect(page.getByTestId('score-error')).toBeVisible();
    await expect(result(page)).toHaveCount(0);

    // One payment for a ron or the dealer's tsumo; the dealer's share and the others' otherwise.
    const tsumo = (await page.getByTestId('board-win').textContent())!.includes('tsumo');
    const dealer = (await page.getByTestId('board-seat-you').locator('.who').innerText()).includes(
      'dealer',
    );
    const fields = page.locator('[data-testid^="pay-"]');
    await expect(fields).toHaveCount(tsumo && !dealer ? 2 : 1);
    await page.locator('[data-testid^="yaku-"]').first().check();
    await page.getByTestId('score-han-input').fill('2');
    await page.getByTestId('score-fu-input').selectOption('30');
    for (let i = 0; i < (await fields.count()); i++) await fields.nth(i).fill('1000');
    // Typing a payment clears the complaint about it.
    await expect(page.getByTestId('score-error')).toHaveCount(0);
    await expectAccessible(page);
    await evidence(page, 'M3.7', 'scoring-question');
    await page.getByTestId('check-score').click();

    await expect(page.getByTestId('scoring-breakdown')).toBeVisible();
    for (const part of ['yaku', 'han', 'fu', 'points']) {
      await expect(page.getByTestId(`part-${part}`)).toHaveAttribute(
        'data-mark',
        /^(right|wrong|not counted)$/,
      );
    }
    const points = await page.getByTestId('part-points').getAttribute('data-mark');
    await expect(result(page)).toHaveAttribute('data-correct', String(points === 'right'));
    await expect(page.getByTestId('score-pay')).toContainText('in all');
    // Yaku are named in words, never by their ids (`yakuhai_chun`).
    await expect(page.getByTestId('coach-in-numbers')).not.toContainText('_');
    await expectAccessible(page);
    await evidence(page, 'M3.7', 'scoring-feedback');
  });

  test('defense: three ordered picks; the tier map with reasons, marked heuristic (AC-D7)', async ({
    page,
  }) => {
    await openSession(page, generated('defense', 'e2e-def'));
    await expect(page.getByTestId('board-riichi').first()).toBeVisible();
    await expect(page.getByTestId('check-defense')).toBeDisabled();

    const faces = await handFaces(page);
    const [a, b, c, d] = await distinctTiles(page, 4);
    await a!.click();
    await b!.click();
    // A second tap takes a pick back.
    await b!.click();
    await expect(page.getByTestId('pick-order-2')).toHaveCount(0);
    await c!.click();
    await d!.click();
    for (const n of [1, 2, 3]) await expect(page.getByTestId(`pick-order-${n}`)).toBeVisible();
    await expect(page.getByTestId('defense-picked')).toContainText('3 of 3');
    await expectAccessible(page);
    await evidence(page, 'M3.8', 'defense-question');

    await page.getByTestId('check-defense').click();
    const map = page.getByTestId('defense-map');
    await expect(map).toBeVisible();
    await expect(page.getByTestId('defense-basis')).toHaveText('heuristic');
    await expect(page.getByTestId('coach-basis')).toHaveText('heuristic');

    // Every tile in the hand has a row, with its tier and at least one reason.
    const rows = page.locator('[data-testid^="tier-row-"]');
    await expect(rows).toHaveCount(new Set(faces).size);
    for (const row of await rows.all()) {
      await expect(row.getByTestId('tier-name')).toHaveText(/^T[0-4] /);
      expect(await row.getByTestId('tier-reasons').locator('li').count()).toBeGreaterThan(0);
    }
    for (const n of [1, 2, 3]) await expect(page.getByTestId(`defense-pick-${n}`)).toBeVisible();
    await expectAccessible(page);
    await evidence(page, 'M3.8', 'defense-feedback');
  });
});

// ---------------------------------------------------------------------------------------------
// AC-D3: the same ID, the same position
// ---------------------------------------------------------------------------------------------

/** Everything the board shows, as text: hand, ponds, melds, dora, round, scores. */
async function boardText(page: Page): Promise<string> {
  const faces = await handFaces(page);
  const ponds = await page
    .locator('mj-position-board mj-pond mj-tile, mj-position-board mj-melds mj-tile')
    .evaluateAll((tiles) => tiles.map((t) => t.getAttribute('data-tile')).join(' '));
  const facts = await page.getByTestId('board-facts').innerText();
  return `${faces.join(' ')} | ${ponds} | ${facts}`;
}

test('opening the same problem ID twice gives the same position (AC-D3)', async ({
  page,
  browser,
}) => {
  await openSession(page, generated('defense', 'e2e-d3'));
  const original = await boardText(page);
  const id = await problem(page).getAttribute('data-problem-id');
  expect(id).toMatch(/^e2e-d3-\d+:\d+:[0-3]:defense$/);

  await openSession(page, sessionUrl({ problem: id! }));
  const first = await boardText(page);

  // A fresh browser context: nothing cached, a new worker.
  const context = await browser.newContext();
  const other = await context.newPage();
  await openSession(other, sessionUrl({ problem: id! }));
  const second = await boardText(other);
  await context.close();

  expect(first).toBe(original);
  expect(second).toBe(original);

  // A reload of a generated session is the same session.
  await openSession(page, generated('waits', 'e2e-d3'));
  const before = await boardText(page);
  await page.reload();
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  expect(await boardText(page)).toBe(before);
  report('AC-D3', { id, sameAfterTwoOpens: true });
});

// ---------------------------------------------------------------------------------------------
// AC-D4: the first problem within 1.5 s at 4× CPU throttling, on the phone
// ---------------------------------------------------------------------------------------------

/**
 * The slowest of 200 session seeds per type, for a normal first problem, from the S05 sweep in
 * Node (`docs/evidence/S05/M3.13/first-problem-sweep.txt`). The test times the worst cases it
 * knows, not lucky ones.
 */
const SLOWEST_SEEDS = {
  mixed: '0042212fdcfb',
  efficiency: '0092795ba8dd',
  waits: '0086bb3da0ba',
  scoring: '005e8f27bac9',
  defense: '00adaae49349',
} as const;

/** `GENERATE_MEASURE` in `drill.service.ts`: a generated run, from the ask to the answer. */
const GENERATE_MEASURE = 'mj:drill-generate';

/**
 * Milliseconds from `since` (the page's own clock; `0` is the navigation's start) to the first
 * tile of the hand, looked for on every animation frame — no test-runner polling in the number.
 */
async function firstTileAt(page: Page, since: string): Promise<number> {
  const handle = await page.waitForFunction(
    (sinceExpr) => {
      if (document.querySelector('[data-testid="board-hand"] mj-tile') === null) return 0;
      const from =
        sinceExpr === '0' ? 0 : (window as unknown as Record<string, number>)[sinceExpr]!;
      return Math.max(1, performance.now() - from);
    },
    since,
    { polling: 'raf', timeout: 30_000 },
  );
  return (await handle.jsonValue()) as number;
}

/** The first problem's run, as the page timed it: the worker's boot and its self-play. */
async function firstRunMs(page: Page): Promise<number> {
  return page.evaluate((name) => {
    const runs = performance.getEntriesByName(name, 'measure') as PerformanceMeasure[];
    const first = runs.find((run) => (run.detail as { count?: number } | null)?.count === 1);
    return first?.duration ?? Number.NaN;
  }, GENERATE_MEASURE);
}

/**
 * CDP's 4× throttle slows the page's main thread, and Chromium refuses it for a worker ("Operation
 * is only supported for pages, not workers"). So each case is timed with the page throttled, and
 * the worker's run is charged again: `onScreen + 3 × run` is what the screen would take if the
 * worker were 4× slower too. The run is timed from the page, so the charge also counts the
 * throttled page's share of it a second time, and errs on the slow side.
 *
 * Both numbers come from the page's User Timing and clock, so this runs on a production build and
 * against the live site as well as on `ng serve`.
 *
 * **Where the 1.5 s is held.** AC-D4 is about the app as it ships, so the criterion's own bound is
 * asserted on a production build (a local one, `E2E_BASE_URL`, and the deployed site). A
 * development build is unminified and runs Angular's dev-mode checks; there the same test is a
 * tripwire at 2 s.
 *
 * **On CI it is a tripwire at 7.5 s**, set from CI's own measurement. A 4-vCPU runner sharing its
 * CPUs with the other test worker, throttled 4×, is several times slower than the phone AC-D4
 * describes: this test's rows ran about 3× this desktop's there (worst 4.96 s, the slowest waits
 * seed; every other path under 2.4 s; run 47195358912). 7.5 s still fails the tail S05 fixed: its
 * worker time was up to 5.6× today's (880 ms against 156 ms in Node), an estimated 18 s for that
 * row. The rows are attached for reading.
 */
test('the first problem is on screen within 1.5 s at 4x CPU throttling (AC-D4)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-chrome', 'AC-D4 names the phone project');
  test.setTimeout(180_000);
  const cdp = await page.context().newCDPSession(page);
  const rows: { path: string; onScreen: number; run: number; bound: number }[] = [];

  // The learner's path: the setup screen as it opens, then Start, timed from the click.
  await page.goto('/drills');
  // The development build exposes the coach to the e2e suite; a production build does not.
  const production = !(await page.evaluate(() => '__mjCoach' in window));
  const limit = production ? 1_500 : process.env['CI'] ? 7_500 : 2_000;
  await expect(page.getByTestId('drill-start')).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener(
      'click',
      () => {
        (window as unknown as Record<string, number>)['mjClickAt'] = performance.now();
      },
      { capture: true, once: true },
    );
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.getByTestId('drill-start').click();
  let onScreen = await firstTileAt(page, 'mjClickAt');
  await evidence(page, 'M3.13', 'first-problem-throttled');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  let run = await firstRunMs(page);
  rows.push({ path: 'setup → Start', onScreen, run, bound: onScreen + 3 * run });

  // A link opened cold, each type at its slowest known seed: the app booted at 4×, its worker
  // started, and the first problem made with no head start from the setup screen.
  for (const [type, seed] of Object.entries(SLOWEST_SEEDS)) {
    await page.goto('/privacy');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(generated(type, seed, { length: '10' }), { waitUntil: 'commit' });
    onScreen = await firstTileAt(page, '0');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    run = await firstRunMs(page);
    rows.push({ path: `cold link, ${type} ${seed}`, onScreen, run, bound: onScreen + 3 * run });
  }

  const rounded = rows.map((row) => ({
    path: row.path,
    onScreen: Math.round(row.onScreen),
    run: Math.round(row.run),
    bound: Math.round(row.bound),
  }));
  report('AC-D4', { build: production ? 'production' : 'development', limit, rows: rounded });
  for (const row of rows) {
    expect(row.run, `${row.path}: the run was timed`).toBeGreaterThan(0);
    expect(row.bound, row.path).toBeLessThan(limit);
  }
});

// ---------------------------------------------------------------------------------------------
// AC-D5, AC-H2: a wrong answer is a card, due a day later
// ---------------------------------------------------------------------------------------------

const T0 = new Date('2026-12-03T09:00:00Z').getTime();
const DAY = 86_400_000;

test('a wrong answer makes a card; a day later it is due, on home and in My mistakes (AC-D5, AC-H2)', async ({
  page,
}) => {
  await page.clock.setFixedTime(T0);

  // Two wrong answers: two cards. The feedback shows the right waits; keep them for the review.
  const waitsOf = new Map<string, string[]>();
  for (const seed of ['e2e-srs-a', 'e2e-srs-b']) {
    await openSession(page, generated('waits', seed));
    await answerAny(page);
    await expect(result(page)).toHaveAttribute('data-correct', 'false');
    await saved(page);
    waitsOf.set(seed, await shownWaits(page));
  }

  // Not due yet: the hub says nothing is, and the review is empty.
  await page.goto('/');
  await expect(page.getByTestId('due-empty')).toBeVisible();
  await openMistakes(page);
  await expect(page.getByTestId('drill-empty')).toContainText('Nothing is due');

  // A day later.
  await page.clock.setFixedTime(T0 + DAY + 60_000);
  await page.goto('/');
  await expect(page.getByTestId('due-count')).toHaveText('2');
  await expectAccessible(page);
  await evidence(page, 'M3.10', 'home-two-due');

  // The button starts a session of exactly those cards.
  await page.getByTestId('review-due').click();
  await expect(problem(page)).toBeVisible();
  await expect(page.getByTestId('drill-title')).toHaveText('My mistakes');
  await expect(page.getByTestId('drill-progress')).toHaveText('Problem 1 of 2');
  await expect(problem(page)).toHaveAttribute('data-problem-id', /^e2e-srs-a-\d+:\d+:[0-3]:waits$/);
  await evidence(page, 'M3.10', 'my-mistakes-due');

  // Right this time: the card moves up a box and is no longer due.
  for (const tile of waitsOf.get('e2e-srs-a')!) await page.getByTestId(`wait-${tile}`).click();
  await page.getByTestId('check-waits').click();
  await expect(result(page)).toHaveAttribute('data-correct', 'true');
  await saved(page);
  await page.getByTestId('drill-next').click();
  await expect(problem(page)).toHaveAttribute('data-problem-id', /^e2e-srs-b-/);

  await page.goto('/');
  await expect(page.getByTestId('due-count')).toHaveText('1');
});

/** The tricky-waits nobetan: a legal waits position, as an SRS card carries it. */
const NOBETAN = {
  v: 1,
  round: 0,
  kyoku: 1,
  honba: 0,
  riichiSticks: 0,
  dealer: 0,
  seat: 1,
  hand: '1234m567p234678s',
  drawn: null,
  doraIndicators: ['3z'],
  wallRemaining: 61,
  seats: [
    { melds: '', pond: '1z 9p 7z', riichi: false, ippatsu: false, score: 25000 },
    { melds: '', pond: '2z 1p', riichi: false, ippatsu: false, score: 25000 },
    { melds: '', pond: '4z 9s', riichi: false, ippatsu: false, score: 25000 },
    { melds: '', pond: '6z 8p', riichi: false, ippatsu: false, score: 25000 },
  ],
};

/** Put `n` due waits cards straight into the app's IndexedDB, as a long absence would leave them. */
async function seedDueCards(page: Page, n: number): Promise<void> {
  await page.evaluate(
    async ({ n, position }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('mahjong-trainer');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
      });
      const tx = db.transaction('srsCards', 'readwrite');
      const store = tx.objectStore('srsCards');
      const now = Date.now();
      for (let i = 0; i < n; i++) {
        const problemId = `rev-${String(i)}-0:40:1:waits`;
        store.put({
          id: `drill:${problemId}`,
          drillType: 'waits',
          position,
          origin: { kind: 'drill', problemId, source: 'generated' },
          box: 1,
          dueAt: now - 60_000 - i,
          createdAt: now - 2 * 86_400_000,
          mastered: false,
          history: [],
        });
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('write failed'));
      });
      db.close();
    },
    { n, position: NOBETAN },
  );
}

test('with more than 200 cards due, Review takes the 200 that waited longest (AC-H2)', async ({
  page,
}) => {
  // The hub opens (and makes) the database; then a long absence's worth of cards is due.
  await page.goto('/');
  await expect(page.getByTestId('due-empty')).toBeVisible();
  await seedDueCards(page, 201);
  await page.reload();
  await expect(page.getByTestId('due-count')).toHaveText('201');
  await expect(page.getByTestId('review-due')).toHaveText('Review 200');

  await page.getByTestId('review-due').click();
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('drill-progress')).toHaveText('Problem 1 of 200');
  // Oldest due first: the card that has waited longest is the last one written.
  await expect(problem(page)).toHaveAttribute('data-problem-id', 'rev-200-0:40:1:waits');
});

async function openMistakes(page: Page): Promise<void> {
  await page.goto(sessionUrl({ source: 'mistakes', type: 'mixed', length: '10' }));
  await expect(
    page.locator('[data-testid="drill-problem"], [data-testid="drill-empty"]'),
  ).toBeVisible();
}

/** The waits the feedback table lists, by face. */
async function shownWaits(page: Page): Promise<string[]> {
  await expect(page.getByTestId('waits-table')).toBeVisible();
  return page
    .locator('[data-testid^="wait-row-"]')
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-testid')!.slice('wait-row-'.length)),
    );
}

// ---------------------------------------------------------------------------------------------
// AC-D8: keyboard only, and the live region
// ---------------------------------------------------------------------------------------------

/** Press Tab until `target` has focus; fails after `max` presses. */
async function tabTo(page: Page, target: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('never reached the target by Tab');
}

test('a drill can be played with the keyboard alone; the result is announced (AC-D8)', async ({
  page,
}) => {
  // Setup by keyboard: the radio groups take arrow keys, Start is a link.
  await page.goto('/drills');
  await tabTo(page, page.getByTestId('type-mixed'));
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('type-efficiency')).toBeChecked();
  await tabTo(page, page.getByTestId('length-10'));
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('length-5')).toBeChecked();
  await tabTo(page, page.getByTestId('drill-start'));
  await page.keyboard.press('Enter');
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/type=efficiency/);
  await expect(page).toHaveURL(/length=5/);

  // Efficiency: Tab to a tile, Enter.
  await tabTo(page, handTiles(page).first());
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('drill-result-heading')).toBeFocused();
  await expect(page.getByTestId('drill-live')).toHaveText(/^(Right|Not quite)\. \S/);
  report('AC-D8', { live: await page.getByTestId('drill-live').innerText() });

  // Next, by keyboard: focus goes back to the new problem's heading.
  await tabTo(page, page.getByTestId('drill-next'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('drill-prompt')).toBeFocused();
  await expect(page.getByTestId('drill-live')).toHaveText('');

  // Waits by keyboard: Space toggles, Enter checks.
  await openSession(page, generated('waits', 'e2e-kbd'));
  await tabTo(page, page.getByTestId('not-tenpai'));
  await page.keyboard.press('Space');
  await expect(page.getByTestId('not-tenpai')).toHaveAttribute('aria-pressed', 'true');
  await tabTo(page, page.getByTestId('check-waits'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('drill-result-heading')).toBeFocused();
  await expect(page.getByTestId('drill-live')).toContainText('Not quite.');

  // Defense by keyboard: three tiles, then Check.
  await openSession(page, generated('defense', 'e2e-kbd'));
  for (const tile of await distinctTiles(page, 3)) {
    await tabTo(page, tile);
    await page.keyboard.press('Enter');
  }
  await tabTo(page, page.getByTestId('check-defense'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('drill-result-heading')).toBeFocused();
  await expect(page.getByTestId('drill-live')).toHaveText(/^(Right|Not quite)\./);

  // Scoring by keyboard: type the payment, Enter submits the form.
  await openSession(page, generated('scoring', 'e2e-kbd'));
  const first = page.locator('[data-testid^="pay-"]').first();
  await tabTo(page, first);
  const fields = page.locator('[data-testid^="pay-"]');
  for (let i = 0; i < (await fields.count()); i++) {
    await tabTo(page, fields.nth(i));
    await page.keyboard.type('1000');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('drill-result-heading')).toBeFocused();
  await expect(page.getByTestId('drill-live')).toHaveText(/^(Right|Not quite)\./);
});

// ---------------------------------------------------------------------------------------------
// AC-H1: the hub on a first visit
// ---------------------------------------------------------------------------------------------

test('a first visit shows the hub with zero states, and every button works (AC-H1)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto('/');
  await expect(page.getByTestId('due-empty')).toBeVisible();
  await expect(page.getByTestId('recent-empty')).toBeVisible();
  await expect(page.getByTestId('skill-empty')).toBeVisible();
  await expect(page.getByTestId('review-due')).toHaveCount(0);
  await expectAccessible(page);
  await evidence(page, 'M3.11', 'home-first-visit');

  for (const type of ['efficiency', 'waits', 'scoring', 'defense']) {
    await page.goto('/');
    await page.getByTestId(`drill-${type}`).click();
    await expect(problem(page)).toBeVisible({ timeout: 30_000 });
    await expect(problem(page)).toHaveAttribute('data-type', type);
    // The session got its seed, in the URL, so the same link is the same session.
    await expect(page).toHaveURL(/seed=[0-9a-f]{12}/);
  }

  await page.goto('/');
  await page.getByTestId('drill-options').click();
  await expect(page.getByTestId('drill-setup')).toBeVisible();

  // Once something is answered, the snapshot shows it.
  await openSession(page, generated('waits', 'e2e-h1'));
  await answerAny(page);
  await saved(page);
  await page.goto('/');
  await expect(page.getByTestId('skill-waits')).toContainText('0%');
  await expect(page.getByTestId('skill-waits')).toContainText('0 of 1');
  await expect(page.getByTestId('skill-efficiency')).toContainText('no answers yet');
  await evidence(page, 'M3.11', 'home-after-one-answer');

  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Setup, curated sets, back navigation, and the ways a session can fail
// ---------------------------------------------------------------------------------------------

test('setup: the choices make the URL, and back returns to setup (M3.4)', async ({ page }) => {
  await page.goto('/drills');
  await expectAccessible(page);
  await evidence(page, 'M3.4', 'setup');
  await page.getByTestId('type-scoring').check();
  await page.getByTestId('difficulty-hard').check();
  await page.getByTestId('length-20').check();
  await expect(page.getByTestId('drill-start')).toHaveAttribute('href', /length=20/);
  const href = await page.getByTestId('drill-start').getAttribute('href');
  expect(href).toMatch(/source=generated/);
  expect(href).toMatch(/type=scoring/);
  expect(href).toMatch(/difficulty=hard/);
  expect(href).toMatch(/length=20/);
  expect(href).toMatch(/seed=[0-9a-f]{12}/);

  await page.getByTestId('source-mistakes').check();
  await expect(page.getByTestId('difficulty-hard')).toHaveCount(0);
  await expect(page.getByTestId('mistakes-empty')).toBeVisible();
  await page.getByTestId('source-curated').check();
  await expect(page.getByTestId('set-tricky-waits')).toBeChecked();
  await expect(page.locator('[data-testid^="set-progress-"]')).toHaveCount(3);
  await expectAccessible(page);

  await page.getByTestId('drill-start').click();
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('drill-title')).toHaveText('Tricky waits');
  await page.goBack();
  await expect(page.getByTestId('drill-setup')).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId('drill-title')).toHaveText('Tricky waits');
  await page.getByTestId('back').click();
  await expect(page).toHaveURL(/\/drills$/);
});

test('a curated set: its title, its items in order, its note after the answer (M3.9)', async ({
  page,
}) => {
  await openSession(page, sessionUrl({ source: 'curated', set: 'suji-and-kabe' }));
  await expect(page.getByTestId('drill-title')).toHaveText('Suji and kabe');
  await expect(page.getByTestId('drill-progress')).toHaveText('Problem 1 of 6');
  await expect(page.getByTestId('curated-title')).toHaveText('Suji of the riichi tile');
  await expect(page.getByTestId('curated-note')).toHaveCount(0);
  await answerAny(page);
  await expect(page.getByTestId('curated-note')).toBeVisible();
  await saved(page);
  await evidence(page, 'M3.9', 'curated-feedback');

  await page.goto('/drills');
  await page.getByTestId('source-curated').check();
  await expect(page.getByTestId('set-progress-suji-and-kabe')).toContainText('6 problems');
});

test('a session that cannot start says why, with a way out', async ({ page }) => {
  for (const [url, text] of [
    [sessionUrl({ type: 'push-fold' }), 'There is no drill called'],
    [sessionUrl({ difficulty: 'expert' }), 'is not a difficulty'],
    [sessionUrl({ length: '500' }), '1 to 20'],
    [sessionUrl({ source: 'curated', set: 'no-such-set' }), 'no curated set called'],
    [sessionUrl({ problem: 'not-a-problem' }), 'is not a problem this app can rebuild'],
    [sessionUrl({ problem: 'e2e-0:0:0:efficiency' }), 'is not a problem this app can rebuild'],
  ] as const) {
    await page.goto(url);
    await expect(page.getByTestId('drill-error')).toContainText(text, { timeout: 30_000 });
  }
  await expectAccessible(page);
  await evidence(page, 'M3.4', 'session-error');
  await page.getByRole('link', { name: 'Choose a drill' }).click();
  await expect(page.getByTestId('drill-setup')).toBeVisible();

  // Nothing due: an empty review, not an error.
  await openMistakes(page);
  await expect(page.getByTestId('drill-empty')).toContainText('Nothing is due');
  await expectAccessible(page);
});

test('a curated set run again: the same set from the start, and back still leads out', async ({
  page,
}) => {
  await page.goto('/drills');
  await page.getByTestId('source-curated').check();
  await page.getByTestId('set-tricky-waits').check();
  await page.getByTestId('drill-start').click();
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('drill-progress')).toHaveText('Problem 1 of 7');
  for (let i = 0; i < 7; i++) {
    await page.getByTestId('not-tenpai').click();
    await page.getByTestId('check-waits').click();
    await saved(page);
    await page.getByTestId('drill-next').click();
  }
  await expect(page.getByTestId('drill-summary')).toBeVisible();

  await page.getByTestId('drill-again').click();
  await expect(page.getByTestId('drill-summary')).toHaveCount(0);
  await expect(page.getByTestId('drill-progress')).toHaveText('Problem 1 of 7');
  await expect(problem(page)).toBeVisible();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('drill-setup')).toBeVisible();
});

test('a mixed session takes the four types in turn, to a summary', async ({ page }) => {
  await page.goto('/drills');
  await openSession(
    page,
    sessionUrl({
      source: 'generated',
      type: 'mixed',
      difficulty: 'normal',
      length: '5',
      seed: 'e2e-mix',
    }),
  );
  const seen: string[] = [];
  for (let i = 0; i < 5; i++) {
    await expect(page.getByTestId('drill-progress')).toHaveText(`Problem ${String(i + 1)} of 5`);
    seen.push((await problem(page).getAttribute('data-type'))!);
    await answerAny(page);
    await saved(page);
    await page.getByTestId('drill-next').click();
    if (i < 4) await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  }
  expect(seen).toEqual(['efficiency', 'waits', 'scoring', 'defense', 'efficiency']);
  await expect(page.getByTestId('drill-summary')).toBeVisible();
  await expect(page.getByTestId('drill-summary').getByRole('heading')).toBeFocused();
  await expect(page.getByTestId('drill-score')).toContainText('of 5 right');
  await expectAccessible(page);
  await evidence(page, 'M3.12', 'session-summary');
  await page.getByTestId('drill-again').click();
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  await expect(page).not.toHaveURL(/seed=e2e-mix/);
  // The new session took the finished one's place in history: back leads out of drills.
  await page.goBack();
  await expect(page).toHaveURL(/\/drills$/);
});

test('a seedless link from home gets its seed in place, so back returns home', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('drill-waits').click();
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/seed=[0-9a-f]{12}/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('home-due')).toBeVisible();
});
