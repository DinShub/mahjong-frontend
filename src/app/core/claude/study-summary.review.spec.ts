import { describe, expect, it } from 'vitest';

import { studyStats } from '@coach/study.js';

import { normalizeSummary } from './study-summary';

/**
 * S07 regression review (docs/review/S07/regression.md): what `normalizeSummary` lets through to
 * the Progress page, where every focus item becomes a *Start drill* button.
 */

const NONE = { efficiency: 0, waits: 0, scoring: 0, defense: 0 } as const;
const stats = studyStats({ attempts: [], decisions: [], due: { ...NONE } });

describe('normalizeSummary, S07 regression review', () => {
  it('R9: a blank summary or reason (whitespace only) is not a study plan', () => {
    // zod checks min(1) before the trim, so "  " passes and is then trimmed to "": the page shows
    // "From Claude, using your numbers below." over an empty paragraph, and an item with no reason.
    const reply = JSON.stringify({
      summary: '   ',
      focus: [{ drillType: 'waits', source: 'generated', difficulty: 'easy', reason: ' \n ' }],
    });
    expect(normalizeSummary(reply, stats)).toBeNull();
  });

  it('R9: the My mistakes → new problems repair does not leave two identical Start drill buttons', () => {
    // Claude offers efficiency from My mistakes and efficiency as new problems, both normal: two
    // different sessions. With no efficiency card due the first is repaired into the second.
    const reply = JSON.stringify({
      summary: 'Efficiency is where the points go.',
      focus: [
        { drillType: 'efficiency', source: 'mistakes', difficulty: 'normal', reason: 'Old slips.' },
        {
          drillType: 'efficiency',
          source: 'generated',
          difficulty: 'normal',
          reason: 'Fresh ones.',
        },
      ],
    });
    const summary = normalizeSummary(reply, stats);
    const presets = (summary?.focus ?? []).map((f) => `${f.drillType}/${f.source}/${f.difficulty}`);
    expect(new Set(presets).size).toBe(presets.length);
  });
});
