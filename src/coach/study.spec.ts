import { describe, expect, it } from 'vitest';

import type { DrillType } from './drill.js';
import { analyzeEfficiency, gradeEfficiency } from './efficiency.js';
import {
  MIN_ANSWERS,
  RECENT_MISTAKES,
  difficultyFor,
  gameAnswer,
  studyStats,
  studyStatsForPrompt,
  whatNext,
} from './study.js';
import type { StudyAttempt, StudyDecision } from './study.js';
import { position, viewOf } from './testkit.js';
import type { Verdict } from './verdict.js';

/** M5.7 and AC-P2: the numbers behind *What next*, and the rule that picks a drill from them. */

const spec = { hand: '34m46p89s11122z55z', drawn: '5z' as const };
const pos = position(spec);
const analysis = analyzeEfficiency(viewOf(spec));
const wrong = gradeEfficiency(analysis, '3m');
// 4p, 6p, 8s and 9s all keep the most tiles here (coach-bubble.component.spec.ts).
const right = gradeEfficiency(analysis, '9s');
const NONE: Record<DrillType, number> = { efficiency: 0, waits: 0, scoring: 0, defense: 0 };

function attempts(
  drillType: DrillType,
  correct: number,
  incorrect: number,
  from = 0,
): StudyAttempt[] {
  return Array.from({ length: correct + incorrect }, (_, i) => ({
    drillType,
    correct: i < correct,
    at: from + i,
    position: pos,
    verdict: i < correct ? right : wrong,
  }));
}

describe('studyStats', () => {
  it('counts accuracy per skill over the last 50 and the last 200 answers', () => {
    // 200 old right answers, then 50 new wrong ones.
    const stats = studyStats({
      attempts: [...attempts('waits', 200, 0, 0), ...attempts('waits', 0, 50, 1000)],
      decisions: [],
      due: NONE,
    });
    const waits = stats.skills.find((s) => s.skill === 'waits');
    expect(waits?.last50).toEqual({ answered: 50, correct: 0, accuracy: 0 });
    expect(waits?.last200).toEqual({ answered: 200, correct: 150, accuracy: 0.75 });
    expect(stats.skills.find((s) => s.skill === 'scoring')?.last50.accuracy).toBeNull();
  });

  it('counts game decisions as answers, but not ungraded ones or notes', () => {
    const note = { ...wrong, grade: 'note' } as unknown as Verdict;
    expect(gameAnswer({ at: 1, verdicts: [], position: null })).toBeNull();
    expect(gameAnswer({ at: 1, verdicts: [note], position: null })).toBeNull();
    expect(gameAnswer({ at: 1, verdicts: [wrong], position: null })).toEqual({
      correct: false,
      at: 1,
    });

    const decisions: StudyDecision[] = [
      { at: 1, verdicts: [right], position: null },
      { at: 2, verdicts: [wrong], position: pos },
      { at: 3, verdicts: [], position: null },
    ];
    const stats = studyStats({ attempts: [], decisions, due: NONE });
    expect(stats.skills.find((s) => s.skill === 'game')?.last50).toEqual({
      answered: 2,
      correct: 1,
      accuracy: 0.5,
    });
    expect(stats.mistakesByKind).toEqual({ efficiency: 1 });
  });

  it('keeps the newest mistakes, drills and games together, at most RECENT_MISTAKES', () => {
    const stats = studyStats({
      attempts: attempts('efficiency', 0, 30, 0),
      decisions: [{ at: 500, verdicts: [wrong], position: pos }],
      due: NONE,
    });
    expect(stats.recentMistakes).toHaveLength(RECENT_MISTAKES);
    expect(stats.recentMistakes[0]).toMatchObject({ at: 500, source: 'game' });
    expect(stats.recentMistakes[1]).toMatchObject({ at: 29, source: 'drill' });
  });

  it('gives the prompt plain numbers and dates, no timestamps', () => {
    const stats = studyStats({
      attempts: attempts('efficiency', 0, 1, Date.UTC(2026, 11, 4)),
      decisions: [],
      due: NONE,
    });
    const forPrompt = studyStatsForPrompt(stats) as { recentMistakes: { at: string }[] };
    expect(forPrompt.recentMistakes[0]?.at).toBe('2026-12-04');
  });
});

describe('whatNext (the rule, AC-P2)', () => {
  it('with nothing answered, suggests the first drill type, easy, new problems', () => {
    const item = whatNext(studyStats({ attempts: [], decisions: [], due: NONE }));
    expect(item).toMatchObject({
      drillType: 'efficiency',
      source: 'generated',
      difficulty: 'easy',
    });
    expect(item.reason).toMatch(/not tried/);
  });

  it('with too few answers to judge, suggests the least-tried type', () => {
    const item = whatNext(
      studyStats({
        attempts: [
          ...attempts('efficiency', MIN_ANSWERS - 1, 0),
          ...attempts('waits', 1, 0),
          ...attempts('scoring', 2, 0),
          ...attempts('defense', 2, 0),
        ],
        decisions: [],
        due: NONE,
      }),
    );
    expect(item.drillType).toBe('waits');
  });

  it('picks the weakest measured skill, at a difficulty that follows its accuracy', () => {
    const item = whatNext(
      studyStats({
        attempts: [...attempts('efficiency', 9, 1), ...attempts('scoring', 3, 7)],
        decisions: [],
        due: NONE,
      }),
    );
    expect(item).toMatchObject({ drillType: 'scoring', difficulty: 'easy', source: 'generated' });
    expect(item.reason).toMatch(/Scoring is your weakest skill: 3 of 10 right \(30%\)/);
  });

  it('draws on My mistakes when that type has cards due', () => {
    const item = whatNext(
      studyStats({ attempts: attempts('waits', 6, 4), decisions: [], due: { ...NONE, waits: 3 } }),
    );
    expect(item).toMatchObject({ drillType: 'waits', source: 'mistakes', difficulty: 'normal' });
    expect(item.reason).toMatch(/3 of your waits cards are due/);
  });

  it('a weak game score points at the drill for the faults games make most', () => {
    const decisions: StudyDecision[] = Array.from({ length: 6 }, (_, i) => ({
      at: i,
      verdicts: [wrong],
      position: null,
    }));
    const item = whatNext(studyStats({ attempts: attempts('waits', 10, 0), decisions, due: NONE }));
    expect(item.drillType).toBe('efficiency');
    expect(item.reason).toMatch(/game decisions are your weakest/);
  });

  it('difficulty: easy under 50%, normal under 80%, hard above', () => {
    expect(difficultyFor(null)).toBe('easy');
    expect(difficultyFor(0.49)).toBe('easy');
    expect(difficultyFor(0.5)).toBe('normal');
    expect(difficultyFor(0.79)).toBe('normal');
    expect(difficultyFor(0.8)).toBe('hard');
  });
});
