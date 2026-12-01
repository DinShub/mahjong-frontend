/**
 * The PR-sized coach analysis run: `scripts/coach-soak.ts` at 1,000 hands is the M2.12 run; this
 * plays enough hands on every PR for each check to fire, and fails on any throw or disagreement.
 *
 * Three short runs rather than one long one, so no single test comes near vitest's 60 s limit on a
 * slow CI runner under coverage; the last test checks that, between them, every check ran.
 */

import { afterAll, describe, expect, it } from 'vitest';

import { runAnalysis } from './analysis-run.js';
import type { AnalysisRunResult } from './analysis-run.js';

describe('coach analysis run', () => {
  const runs: AnalysisRunResult[] = [];
  const total = (pick: (run: AnalysisRunResult) => number): number =>
    runs.reduce((sum, run) => sum + pick(run), 0);

  it.each(['coach-pr-a', 'coach-pr-b', 'coach-pr-c'])(
    'analyses every decision of 4 self-play hands (%s): nothing thrown, nothing disagreeing',
    async (seed) => {
      const result = await runAnalysis({ hands: 4, seed });
      runs.push(result);
      expect(result.failures).toEqual([]);
      expect(result.hands).toBe(4);
      expect(result.positionRoundTrips).toBe(result.decisions);
    },
  );

  it('between them, every check ran', () => {
    expect(runs).toHaveLength(3);
    expect(total((run) => run.verdicts.efficiency ?? 0)).toBeGreaterThan(100);
    expect(total((run) => run.waitsChecked)).toBeGreaterThan(50);
    expect(total((run) => run.winsScored)).toBeGreaterThan(0);
  });

  afterAll(() => {
    runs.length = 0;
  });
});
