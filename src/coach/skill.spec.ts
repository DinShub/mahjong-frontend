/** M3.11 — home's skill snapshot: accuracy per drill type over the last 50 answers of that type. */

import { describe, expect, it } from 'vitest';

import { SNAPSHOT_WINDOW, skillSnapshot } from './skill.js';
import type { AnsweredDrill } from './skill.js';

describe('skillSnapshot', () => {
  it('is a line per type with nothing answered when there is nothing', () => {
    expect(skillSnapshot([])).toEqual([
      { type: 'efficiency', answered: 0, correct: 0, accuracy: null },
      { type: 'waits', answered: 0, correct: 0, accuracy: null },
      { type: 'scoring', answered: 0, correct: 0, accuracy: null },
      { type: 'defense', answered: 0, correct: 0, accuracy: null },
    ]);
  });

  it('counts only the most recent 50 of each type', () => {
    expect(SNAPSHOT_WINDOW).toBe(50);
    // 60 waits answers: the oldest 10 wrong, the newest 50 right. 3 scoring: 2 of 3.
    const attempts: AnsweredDrill[] = [
      ...Array.from({ length: 60 }, (_unused, i) => ({
        drillType: 'waits' as const,
        correct: i >= 10,
        at: i,
      })),
      { drillType: 'scoring', correct: true, at: 1 },
      { drillType: 'scoring', correct: false, at: 2 },
      { drillType: 'scoring', correct: true, at: 3 },
    ];
    const [efficiency, waits, scoring] = skillSnapshot(attempts);
    expect(efficiency).toMatchObject({ answered: 0, accuracy: null });
    expect(waits).toMatchObject({ answered: 50, correct: 50, accuracy: 1 });
    expect(scoring).toMatchObject({ answered: 3, correct: 2 });
    expect(scoring!.accuracy).toBeCloseTo(2 / 3);
    expect(skillSnapshot(attempts, 200)[1]).toMatchObject({ answered: 60, correct: 50 });
  });
});
