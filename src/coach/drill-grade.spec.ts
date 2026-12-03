/**
 * M3.5–M3.8 — grading a drill answer. The analyzers are tested on their own (M2); these check
 * what counts as a right answer for each type, and the defense drill's three ordered picks.
 */

import { describe, expect, it } from 'vitest';

import type { DrillQuestion } from './drill.js';
import {
  gradeDefensePicks,
  gradeDrill,
  modelAnswer,
  questionProblems,
  questionView,
} from './drill-grade.js';
import { analyzeDefense } from './defense.js';
import { position } from './testkit.js';
import type { PositionSpec } from './testkit.js';

/** 34m 46p 89s 111z 22z 555z + 5z — the efficiency fixture with a 12 / 8 split. */
const efficiency: DrillQuestion = {
  type: 'efficiency',
  position: position({ hand: '34m46p89s11122z55z', drawn: '5z' }),
};

const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

/** 9m and 2s are genbutsu (T0), 1p is suji (T1), 7z with 2 seen is T2, the rest higher. */
const defense: DrillQuestion = {
  type: 'defense',
  position: position({ hand: '239m167p456s5577z', drawn: '2s', seats: westRiichi }),
};

describe('gradeDrill', () => {
  it('efficiency: best and good are right; an inaccuracy or mistake is wrong', () => {
    const best = gradeDrill(efficiency, { type: 'efficiency', tile: '8s' });
    expect(best).toMatchObject({ type: 'efficiency', correct: true });
    expect(best.verdict).toMatchObject({ kind: 'efficiency', grade: 'best' });

    const wrong = gradeDrill(efficiency, { type: 'efficiency', tile: '1z' });
    expect(wrong.correct).toBe(false);
    expect(wrong.verdict.grade).toBe('mistake');
  });

  it('waits: exactly the faces, or not tenpai', () => {
    const question: DrillQuestion = {
      type: 'waits',
      position: position({ hand: '1234m567p234678s' }),
    };
    expect(gradeDrill(question, { type: 'waits', answer: ['1m', '4m'] }).correct).toBe(true);
    expect(gradeDrill(question, { type: 'waits', answer: ['1m'] }).correct).toBe(false);
    expect(gradeDrill(question, { type: 'waits', answer: 'not-tenpai' }).correct).toBe(false);
  });

  it('scoring: right when the points are, whatever the other parts', () => {
    const question: DrillQuestion = {
      type: 'scoring',
      position: position({
        hand: '23499m567p23456s',
        seat: 1,
        dora: ['1z'],
        win: { tile: '1s', tsumo: true, riichi: 'none', uraIndicators: [] },
      }),
    };
    const right = gradeDrill(question, {
      type: 'scoring',
      answer: { han: 3, payments: { dealer: 700, nonDealer: 400 } },
    });
    expect(right.correct).toBe(true);
    expect(right.verdict).toMatchObject({ kind: 'scoring', parts: { han: false, points: true } });
    const wrong = gradeDrill(question, {
      type: 'scoring',
      answer: { payments: { dealer: 1000, nonDealer: 500 } },
    });
    expect(wrong.correct).toBe(false);
  });

  it('scoring without a win is refused', () => {
    const question: DrillQuestion = {
      type: 'scoring',
      position: position({ hand: '1234m567p234678s' }),
    };
    expect(() =>
      gradeDrill(question, { type: 'scoring', answer: { payments: { ron: 1000 } } }),
    ).toThrow(/needs its win/);
    expect(() => modelAnswer(question)).toThrow(/needs its win/);
  });

  it('refuses an answer of another type', () => {
    expect(() => gradeDrill(efficiency, { type: 'waits', answer: 'not-tenpai' })).toThrow(
      /cannot take a waits answer/,
    );
  });

  it('defense: three picks, each from the safest tier left; the coach speaks to the first slip', () => {
    const right = gradeDrill(defense, { type: 'defense', picks: ['9m', '2s', '1p'] });
    expect(right.correct).toBe(true);
    expect(right.picks!.map((p) => p.grade)).toEqual(['best', 'best', 'best']);
    expect(right.verdict).toBe(right.picks![0]);

    // 1p first is a slip (T1 while T0 tiles were left); the rest are then judged on what is left.
    const slip = gradeDrill(defense, { type: 'defense', picks: ['1p', '9m', '2s'] });
    expect(slip.correct).toBe(false);
    expect(slip.picks!.map((p) => p.grade)).toEqual(['mistake', 'best', 'best']);
    expect(slip.verdict).toBe(slip.picks![0]);
    expect(slip.verdict.better).toEqual(['9m', '2s']);
    // Every pick's card shows the whole map, not what was left of it.
    const full = analyzeDefense(questionView(defense));
    for (const pick of slip.picks!) expect(pick.table.rows).toHaveLength(full.rows.length);
  });
});

describe('gradeDefensePicks', () => {
  const table = analyzeDefense(questionView(defense));

  it('wants exactly three different tiles from the hand', () => {
    expect(() => gradeDefensePicks(table, ['9m', '2s'])).toThrow(/3 picks/);
    expect(() => gradeDefensePicks(table, ['9m', '9m', '2s'])).toThrow(/not a tile left/);
    expect(() => gradeDefensePicks(table, ['9m', '2s', '1m'])).toThrow(/not a tile left/);
  });
});

describe('modelAnswer and questionProblems', () => {
  it('the engine’s own answer is always right', () => {
    for (const question of [efficiency, defense]) {
      expect(gradeDrill(question, modelAnswer(question)).correct).toBe(true);
      expect(questionProblems(question)).toEqual([]);
    }
  });

  it('a question the analyzer cannot take is a problem, not a throw', () => {
    const notHolding: DrillQuestion = {
      type: 'efficiency',
      position: position({ hand: '1234m567p234678s' }),
    };
    expect(questionProblems(notHolding)).toEqual([
      expect.stringMatching(/Efficiency needs a hand about to discard/),
    ]);
  });
});
