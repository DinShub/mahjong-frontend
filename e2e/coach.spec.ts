import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { AGAINST_A_BUILD } from './support/app';

/**
 * The coach worker, from the running app (M2.9, M2.12).
 *
 * No screen uses the coach yet, so these reach it through `window.__mjCoach`, which only a
 * development build installs (`exposeCoachForTests`). Everything behind it is real: the worker
 * chunk Angular bundled, a module worker started by the page, and every message through the
 * structured clone.
 */

interface CoachProbe {
  call(method: string, params: unknown): Promise<unknown>;
}

async function coach(page: Page, method: string, params: unknown): Promise<unknown> {
  await page.waitForFunction(() => '__mjCoach' in window);
  return page.evaluate(
    ([m, p]) => (window as unknown as { __mjCoach: CoachProbe }).__mjCoach.call(m, p),
    [method, params] as const,
  );
}

/** A measured result, on the run's output and attached to the test report as evidence. */
function report(task: string, result: unknown): void {
  const body = JSON.stringify(result);
  process.stdout.write(`[${task}] ${body}\n`);
  void test.info().attach(task, { body, contentType: 'application/json' });
}

/** 34m 46p 89s 111z 22z 555z, about to discard — the efficiency fixture with a 12 / 8 split. */
const position = {
  v: 1,
  round: 0,
  kyoku: 1,
  honba: 0,
  riichiSticks: 0,
  dealer: 0,
  seat: 0,
  hand: '34m46p89s11122z55z',
  drawn: '5z',
  doraIndicators: [],
  wallRemaining: 50,
  seats: [0, 1, 2, 3].map(() => ({
    melds: '',
    pond: '',
    riichi: false,
    ippatsu: false,
    score: 25000,
  })),
};

test.describe('coach worker', () => {
  test.skip(AGAINST_A_BUILD, 'needs the development build’s __mjCoach hook');
  test('a decision goes to the worker and its verdict comes back', async ({ page }) => {
    await page.goto('/');
    expect(await coach(page, 'ping', {})).toEqual({ version: 4 });

    const view = await coach(page, 'view', { position });
    const tiles = ['3m', '4m', '4p', '6p', '8s', '9s', '1z', '2z', '5z'];
    const verdicts = (await coach(page, 'decision', {
      decision: {
        view,
        options: tiles.map((tile) => ({ type: 'discard', tile })),
        chosen: { type: 'discard', tile: '3m' },
      },
    })) as { kind: string; grade: string; better: string[] }[];
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatchObject({
      kind: 'efficiency',
      basis: 'exact',
      grade: 'inaccuracy',
      better: ['4p', '6p', '8s', '9s'],
    });

    const text = await coach(page, 'explain', { verdict: verdicts[0] });
    expect(text).toContain('You gave up 4 tiles (33%)');
    report('M2.9', { grade: verdicts[0]!.grade, better: verdicts[0]!.better, text });
  });

  test('an analyzer error comes back as a rejection, and the worker keeps serving', async ({
    page,
  }) => {
    await page.goto('/');
    const view = await coach(page, 'view', {
      position: { ...position, drawn: null, hand: '1234m456p789s111z' },
    });
    const error = await page.evaluate(async (v) => {
      try {
        await (window as unknown as { __mjCoach: CoachProbe }).__mjCoach.call('analyzeEfficiency', {
          view: v,
        });
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    }, view);
    expect(error).toMatch(/Efficiency needs a hand about to discard/);
    expect(await coach(page, 'ping', {})).toEqual({ version: 4 });
  });

  /**
   * §9: an efficiency verdict for one hand in under 20 ms, on desktop, in the worker.
   *
   * The gate is every verdict, and is checked on demand on a quiet desktop:
   * `COACH_BENCH_STRICT=1 COACH_BENCH_HANDS=1000 npx playwright test e2e/coach.spec.ts
   * --project=chromium`. In an ordinary run four Playwright workers share the CPU, so one GC pause
   * can put a single verdict over the line without the coach being any slower; there the check is
   * the 99th percentile (the 95th on a CI runner, which is not a desktop at all). Both still catch an
   * analyzer that got slower across the board.
   */
  test('efficiency verdicts of self-play hands come back within 20 ms in the worker', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'The §9 budget is for desktop.');
    test.setTimeout(600_000);
    const hands = Number(process.env['COACH_BENCH_HANDS'] ?? 20);
    await page.goto('/');
    const result = (await coach(page, 'benchmark', { seed: 'e2e-bench', hands })) as {
      hands: number;
      efficiency: { count: number; meanMs: number; p95Ms: number; p99Ms: number; maxMs: number };
    };
    report('M2.12', result);
    expect(result.hands).toBe(hands);
    expect(result.efficiency.count).toBeGreaterThan(500);
    if (process.env['COACH_BENCH_STRICT']) expect(result.efficiency.maxMs).toBeLessThan(20);
    else if (process.env['CI']) expect(result.efficiency.p95Ms).toBeLessThan(20);
    else expect(result.efficiency.p99Ms).toBeLessThan(20);
  });
});
