/**
 * M2.8 — every verdict kind renders a template explanation with its own numbers (`SPEC.md` §6.6).
 * The verdicts come from the same fixtures as the analyzer specs, so a number here is one the
 * analyzer actually produced.
 */

import { describe, expect, it } from 'vitest';

import type { Action } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';

import { analyzeDecision } from './decisions.js';
import { analyzeDefense, gradeDefense } from './defense.js';
import { analyzeEfficiency, gradeEfficiency } from './efficiency.js';
import { analyzeScoring, gradeScoring } from './scoring.js';
import { explain, formatKinds } from './templates.js';
import { viewOf } from './testkit.js';
import type { WinSpec } from './position.js';
import type { PositionSpec } from './testkit.js';
import type { Verdict, VerdictKind } from './verdict.js';
import { analyzeWaits, gradeWaits } from './waits.js';

function discards(spec: PositionSpec, riichi: TileStr[] = []): Action[] {
  const view = viewOf(spec);
  const me = view.players[view.mySeat!]!;
  const tiles = [...new Set([...me.hand!, ...(me.drawn === null ? [] : [me.drawn])])];
  return [
    ...tiles.map((tile): Action => ({ type: 'discard', tile })),
    ...riichi.map((tile): Action => ({ type: 'discard', tile, riichi: true })),
  ];
}

const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

describe('formatKinds', () => {
  it('compresses runs within a suit and lists honours one by one', () => {
    expect(formatKinds(['2m', '3m', '4m', '5m', '3s', '4s', '5s', '6s'])).toBe('2-5m, 3-6s');
    expect(formatKinds(['1m', '4m', '5m', '0p', '1z', '2z'])).toBe('1m, 4-5m, 5p, 1z, 2z');
    expect(formatKinds([])).toBe('');
  });
});

describe('explain', () => {
  const oneShanten: PositionSpec = { hand: '34m46p89s11122z55z', drawn: '5z' };
  const efficiency = analyzeEfficiency(viewOf(oneShanten));

  it('efficiency, short of best: the best cut, its tiles, the learner’s, and what was lost', () => {
    expect(explain(gradeEfficiency(efficiency, '3m'))).toBe(
      'Cutting 4p keeps 1-shanten with 12 tiles accepted (2m, 5m, 7s). 6p, 8s and 9s accept as many. ' +
        'You cut 3m: also 1-shanten, but 8 tiles. You gave up 4 tiles (33%). ' +
        'This grades tile acceptance only, not hand value or wait quality.',
    );
  });

  it('efficiency, best, with ties named', () => {
    expect(explain(gradeEfficiency(efficiency, '8s'))).toBe(
      'Cutting 8s keeps 1-shanten with 12 tiles accepted (2m, 5m, 5p). No discard accepts more. ' +
        '4p, 6p and 9s are just as good. This grades tile acceptance only, not hand value or wait quality.',
    );
  });

  it('efficiency, a cut that goes back a step', () => {
    expect(explain(gradeEfficiency(efficiency, '1z'))).toContain(
      'You cut 1z, which goes back to 2-shanten',
    );
  });

  it('waits: every wait with what is left, its shapes and decompositions, then the answer', () => {
    const table = analyzeWaits(viewOf({ hand: '33345m678p789s11z' }));
    const text = explain(gradeWaits(table, ['6m']));
    expect(text).toContain(
      'The hand is tenpai on 3m (1 left; ryanmen/shanpon), 6m (4 left; ryanmen) and 1z (2 left; shanpon).',
    );
    expect(text).toContain('1z: 345m 678p 789s 111z 33m.');
    expect(text).toContain('You picked 6m. That is not right: missed 3m, 1z.');
  });

  it('scoring: yaku, han and fu with the fu sum, the payment, and the grade', () => {
    const win: WinSpec = { tile: '2m', tsumo: false, riichi: 'riichi', uraIndicators: ['3z'] };
    const spec: PositionSpec = { hand: '13m456789p23488s', seat: 1, dora: ['1z'], win };
    const table = analyzeScoring(viewOf(spec), win);
    expect(explain(gradeScoring(table, { payments: { ron: 1000 } }))).toBe(
      'riichi 1: 1 han 40 fu. Fu: base 20 + menzen ron 10 + kanchan wait 2 = 32, rounded to 40. ' +
        'As a non-dealer ron it pays 1300 from the discarder, before honba and riichi sticks. ' +
        'Your answer is not right: points: 1300, not 1000.',
    );
  });

  it('defense: the tier and reason of the cut, and of the safest tiles', () => {
    const table = analyzeDefense(
      viewOf({ hand: '239m567p456s5577z', drawn: '2s', seats: westRiichi }),
    );
    expect(explain(gradeDefense(table, '6p'))).toBe(
      'You cut 6p: T4 high (not suji vs West). 9m and 2s were T0 safe ' +
        "(genbutsu vs West: in West's pond). When you are folding, the safest tier is the cut. " +
        'Defense tiers are a heuristic: they rank likely danger, not certainty.',
    );
  });

  it('yakuless call: says whether passing kept the hand closed, and never claims it is certain', () => {
    const call: PositionSpec = { hand: '123m11789p5568s2z', seat: 1, seats: { 0: { pond: '5s' } } };
    const pon: Action = { type: 'pon', tiles: ['5s', '5s'] };
    const [closed] = analyzeDecision({
      view: viewOf(call),
      options: [pon, { type: 'pass' }],
      chosen: pon,
    });
    expect(explain(closed!)).toContain('Passing kept the hand closed');
    // Already open (South pon'd East's 9s): passing kept it as it was, not closed.
    const open: PositionSpec = {
      hand: '123m11789p55s',
      seat: 1,
      seats: {
        0: { pond: '9s>1 5s' },
        1: { pond: '2z', melds: '[pon:9*99s@0]' },
        2: { pond: '1z' },
        3: { pond: '3z' },
      },
    };
    const [opened] = analyzeDecision({
      view: viewOf(open),
      options: [pon, { type: 'pass' }],
      chosen: pon,
    });
    expect(opened?.kind).toBe('yakuless-call');
    expect(explain(opened!)).toContain('Passing left the hand as it was');
    expect(explain(opened!)).not.toContain('closed');
  });

  /** One verdict of each game-decision kind, from the decision fixtures. */
  function decisionVerdicts(): Verdict[] {
    const out: Verdict[] = [];
    const dama: PositionSpec = { hand: '123m789p1145679s', drawn: '2z' };
    out.push(
      ...analyzeDecision({
        view: viewOf(dama),
        options: discards(dama, ['2z']),
        chosen: { type: 'discard', tile: '2z' },
      }),
    );
    const note: PositionSpec = { hand: '234m567p2245668s', drawn: '1z' };
    out.push(
      ...analyzeDecision({
        view: viewOf(note),
        options: discards(note, ['1z']),
        chosen: { type: 'discard', tile: '1z' },
      }),
    );
    const win: PositionSpec = { hand: '23499m567p23456s', drawn: '1s', seat: 1 };
    out.push(
      ...analyzeDecision({
        view: viewOf(win),
        options: [{ type: 'tsumo' }, ...discards(win)],
        chosen: { type: 'discard', tile: '1s' },
      }),
    );
    const call: PositionSpec = { hand: '123m11789p5568s2z', seat: 1, seats: { 0: { pond: '5s' } } };
    const pon: Action = { type: 'pon', tiles: ['5s', '5s'] };
    out.push(
      ...analyzeDecision({ view: viewOf(call), options: [pon, { type: 'pass' }], chosen: pon }),
    );
    const push: PositionSpec = {
      hand: '2348m567p22456s3z',
      drawn: '4z',
      seats: {
        0: { pond: '9s 9p' },
        1: { pond: '1z 2z' },
        2: { pond: '3z 7zr', riichi: true },
        3: { pond: '6z 5z' },
      },
    };
    out.push(
      ...analyzeDecision({
        view: viewOf(push),
        options: discards(push),
        chosen: { type: 'discard', tile: '4z' },
      }),
    );
    return out;
  }

  it('renders every game-decision kind with its numbers', () => {
    const texts = new Map<VerdictKind, string>();
    for (const verdict of decisionVerdicts()) texts.set(verdict.kind, explain(verdict));
    expect([...texts.keys()].sort()).toEqual([
      'dominated-discard',
      'efficiency',
      'missed-win',
      'riichi-note',
      'yakuless-call',
      'yakuless-dama',
    ]);
    expect(texts.get('yakuless-dama')).toContain(
      'After cutting 2z you were tenpai on 8s (4 left) with no yaku.',
    );
    expect(texts.get('riichi-note')).toContain('tenpai on 7s (4 left) with tanyao');
    expect(texts.get('missed-win')).toContain(
      'Tsumo on 1s was available, and you chose cut 1s instead.',
    );
    expect(texts.get('yakuless-call')).toContain(
      'After pon with 5s 5s the hand is 123m11789p68s2z',
    );
    expect(texts.get('dominated-discard')).toMatch(
      /You cut 4z: \d+ tiles accepted, T2 low\. 3z \(\d+ tiles, T0 safe\)/,
    );
  });

  it('never leaves a placeholder or an undefined in any text', () => {
    for (const verdict of decisionVerdicts()) {
      expect(explain(verdict)).not.toMatch(/undefined|NaN|\[object|\$\{/);
    }
  });
});
