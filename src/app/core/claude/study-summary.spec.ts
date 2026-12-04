import { describe, expect, it } from 'vitest';

import { studyStats } from '@coach/study.js';

import {
  MAX_FOCUS,
  STUDY_SUMMARY_SCHEMA,
  normalizeSummary,
  studySummaryTurn,
} from './study-summary';

/** §8.4: Claude's study summary is structured output that maps to real presets, or nothing. */

const NONE = { efficiency: 0, waits: 0, scoring: 0, defense: 0 };
const stats = studyStats({ attempts: [], decisions: [], due: { ...NONE, defense: 2 } });

const item = (drillType: string, source = 'generated') => ({
  drillType,
  source,
  difficulty: 'normal',
  reason: ' Because. ',
});

describe('study summary', () => {
  it('the JSON schema is strict: every field required, nothing extra', () => {
    expect(STUDY_SUMMARY_SCHEMA.additionalProperties).toBe(false);
    expect(STUDY_SUMMARY_SCHEMA.properties.focus.items.additionalProperties).toBe(false);
    expect(STUDY_SUMMARY_SCHEMA.properties.focus.items.required).toEqual([
      'drillType',
      'source',
      'difficulty',
      'reason',
    ]);
  });

  it('reads a good reply, trimmed', () => {
    const text = JSON.stringify({ summary: ' Work on waits. ', focus: [item('waits')] });
    expect(normalizeSummary(text, stats)).toEqual({
      summary: 'Work on waits.',
      focus: [
        { drillType: 'waits', source: 'generated', difficulty: 'normal', reason: 'Because.' },
      ],
    });
  });

  it(`keeps at most ${String(MAX_FOCUS)} items`, () => {
    const text = JSON.stringify({
      summary: 's',
      focus: [item('waits'), item('scoring'), item('defense'), item('efficiency')],
    });
    expect(normalizeSummary(text, stats)?.focus).toHaveLength(3);
  });

  it('turns a My mistakes item with no cards due into new problems, so it never opens empty', () => {
    const text = JSON.stringify({
      summary: 's',
      focus: [item('waits', 'mistakes'), item('defense', 'mistakes')],
    });
    expect(normalizeSummary(text, stats)?.focus.map((f) => f.source)).toEqual([
      'generated',
      'mistakes',
    ]);
  });

  it('refuses anything else: not JSON, unknown drill types, no focus, extra shapes', () => {
    expect(normalizeSummary('Here is a plan', stats)).toBeNull();
    expect(normalizeSummary(JSON.stringify({ summary: 's', focus: [] }), stats)).toBeNull();
    expect(
      normalizeSummary(JSON.stringify({ summary: 's', focus: [item('riichi')] }), stats),
    ).toBeNull();
    expect(
      normalizeSummary(
        JSON.stringify({ summary: 's', focus: [{ ...item('waits'), difficulty: 'expert' }] }),
        stats,
      ),
    ).toBeNull();
  });

  it('the request carries the stats and asks for one to three presets', () => {
    const turn = studySummaryTurn(stats);
    expect(turn).toMatch(/^<stats>\n\{/);
    expect(turn).toContain('"cardsDue"');
    expect(turn).toMatch(/one to three drill presets/);
  });
});
