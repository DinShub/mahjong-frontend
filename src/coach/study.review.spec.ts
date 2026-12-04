import { describe, expect, it } from 'vitest';

import type { DrillType } from './drill.js';
import { analyzeEfficiency, gradeEfficiency } from './efficiency.js';
import { MIN_ANSWERS, chosenTier, studyStats, whatNext } from './study.js';
import type { StudyAttempt, StudyDecision } from './study.js';
import { position, viewOf } from './testkit.js';
import type { DefenseVerdict, Verdict } from './verdict.js';

/**
 * S07 regression review (docs/review/S07/regression.md): the rule behind *What next* and the
 * numbers it reads, at the edges the S07 spec does not reach.
 */

const spec = { hand: '34m46p89s11122z55z', drawn: '5z' as const };
const pos = position(spec);
const analysis = analyzeEfficiency(viewOf(spec));
const wrong = gradeEfficiency(analysis, '3m');
const right = gradeEfficiency(analysis, '9s');
const NONE: Record<DrillType, number> = { efficiency: 0, waits: 0, scoring: 0, defense: 0 };

/** A defense slip: the learner cut a T4 tile with a T0 one in hand. */
const defenseSlip: DefenseVerdict = {
  kind: 'defense',
  basis: 'heuristic',
  grade: 'mistake',
  chosen: '5m',
  better: ['1z'],
  table: {
    threats: [1],
    rows: [
      { tile: '1z', tier: 0, reasons: [], perThreat: [] },
      { tile: '5m', tier: 4, reasons: [], perThreat: [] },
    ],
  },
  reasons: ['1z is genbutsu'],
};

function attempts(
  drillType: DrillType,
  correct: number,
  incorrect: number,
  from = 0,
  wrongFirst = false,
): StudyAttempt[] {
  return Array.from({ length: correct + incorrect }, (_, i) => {
    const isRight = wrongFirst ? i >= incorrect : i < correct;
    return {
      drillType,
      correct: isRight,
      at: from + i,
      position: pos,
      verdict: isRight ? right : wrong,
    };
  });
}

function decisions(verdict: Verdict, n: number, from = 10_000): StudyDecision[] {
  return Array.from({ length: n }, (_, i) => ({
    at: from + i,
    verdicts: [verdict],
    position: null,
  }));
}

describe('whatNext, S07 regression review', () => {
  it('R3: a weak game score whose slips are all defense ones points at the defense drill, whatever the drills got wrong', () => {
    // §4.8: "a weak game score sent to the drill for the faults games make most". drillForGames
    // reads mistakesByKind, which counts drills and games together: twelve old efficiency drill
    // misses outvote the six defense slips the games actually made.
    const stats = studyStats({
      // 12 old misses, then 50 right: efficiency is 50 of 50 over the last 50.
      attempts: attempts('efficiency', 50, 12, 0, true),
      decisions: [...decisions(defenseSlip, 6), ...decisions(right, 1, 20_000)],
      due: NONE,
    });
    expect(stats.skills.find((s) => s.skill === 'efficiency')?.last50.accuracy).toBe(1);
    expect(stats.skills.find((s) => s.skill === 'game')?.last50.accuracy).toBeCloseTo(1 / 7);

    const item = whatNext(stats);
    expect(item.reason).toMatch(/game decisions are your weakest/);
    expect(item.drillType).toBe('defense');
    expect(item.reason).toMatch(/Most of the slips are defense ones/);
  });

  it('R3: a learner whose only measured skill is a perfect game record is not told about slips they never made', () => {
    // Games only, every decision right: game is the only skill with MIN_ANSWERS answers, so it is
    // "the weakest", and drillForGames (0 defense vs 0 efficiency) says the slips are efficiency.
    const item = whatNext(studyStats({ attempts: [], decisions: decisions(right, 8), due: NONE }));
    expect(item.reason).not.toMatch(/slips/);
  });

  it('guard: ties go to the usual order (efficiency before waits before … before game)', () => {
    const item = whatNext(
      studyStats({
        attempts: [...attempts('waits', 3, 2), ...attempts('efficiency', 3, 2, 100)],
        decisions: [],
        due: NONE,
      }),
    );
    expect(item.drillType).toBe('efficiency');
  });

  it('guard: MIN_ANSWERS is inclusive; one answer fewer is "not measured"', () => {
    const measured = whatNext(
      studyStats({ attempts: attempts('scoring', 0, MIN_ANSWERS), decisions: [], due: NONE }),
    );
    expect(measured.reason).toMatch(/Scoring is your weakest skill/);
    const notYet = whatNext(
      studyStats({ attempts: attempts('scoring', 0, MIN_ANSWERS - 1), decisions: [], due: NONE }),
    );
    expect(notYet.reason).not.toMatch(/weakest/);
  });

  it('guard: a game slip with no card (position null) counts as an answer and a fault, not as a recent mistake', () => {
    const stats = studyStats({ attempts: [], decisions: decisions(defenseSlip, 2), due: NONE });
    expect(stats.skills.find((s) => s.skill === 'game')?.last50).toEqual({
      answered: 2,
      correct: 0,
      accuracy: 0,
    });
    expect(stats.mistakesByKind).toEqual({ defense: 2 });
    expect(stats.mistakesByTier.T4).toBe(2);
    expect(stats.recentMistakes).toEqual([]);
  });

  it('guard: chosenTier finds a red five as its own row', () => {
    const red: DefenseVerdict = {
      ...defenseSlip,
      chosen: '0m',
      table: {
        threats: [1],
        rows: [
          { tile: '5m', tier: 1, reasons: [], perThreat: [] },
          { tile: '0m', tier: 3, reasons: [], perThreat: [] },
        ],
      },
    };
    expect(chosenTier(red)).toBe(3);
  });
});
