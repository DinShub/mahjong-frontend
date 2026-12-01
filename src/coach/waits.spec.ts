/**
 * M2.4 — the waits analyzer (`SPEC.md` §6.2) on hand-checked shapes: nobetan, entotsu, a
 * one-suit nine-sided wait, both kokushi waits, a dead wait, karaten, an open hand, and a hand
 * that is not tenpai. Unseen counts are 4 − copies in the learner's hand unless a pond is named.
 */

import { describe, expect, it } from 'vitest';

import { analyzeWaits, gradeWaits, waitsAnswerOf } from './waits.js';
import { viewOf } from './testkit.js';

describe('analyzeWaits', () => {
  it('nobetan: 1234m waits on 1m and 4m, each as a tanki', () => {
    // 1234m 456p 789s 111z. +1m → 11m pair + 234m; +4m → 123m + 44m pair.
    const table = analyzeWaits(viewOf({ hand: '1234m456p789s111z' }));
    expect(table).toEqual({
      tenpai: true,
      waits: [
        {
          tile: '1m',
          left: 3,
          dead: false,
          decompositions: ['234m 456p 789s 111z 11m'],
          shapes: ['tanki'],
        },
        {
          tile: '4m',
          left: 3,
          dead: false,
          decompositions: ['123m 456p 789s 111z 44m'],
          shapes: ['tanki'],
        },
      ],
    });
  });

  it('entotsu: 33345m with a pair waits on 3m, 6m and the pair', () => {
    // 33345m 678p 789s 11z:
    //  +3m → 333m 345m + 11z (the 3m finishes the triplet or the run)
    //  +6m → 333m 456m + 11z (ryanmen)
    //  +1z → 33m pair, 345m, 111z (shanpon)
    // 3m has one copy left: three are in hand.
    const table = analyzeWaits(viewOf({ hand: '33345m678p789s11z' }));
    expect(table.waits.map((w) => [w.tile, w.left, w.shapes])).toEqual([
      ['3m', 1, ['ryanmen', 'shanpon']],
      ['6m', 4, ['ryanmen']],
      ['1z', 2, ['shanpon']],
    ]);
    expect(table.waits[0]!.decompositions).toEqual(['333m 345m 678p 789s 11z']);
    expect(table.waits[2]!.decompositions).toEqual(['345m 678p 789s 111z 33m']);
  });

  it('one suit: chuuren poutou waits on all nine', () => {
    // 1112345678999m: every 1–9m completes it. 1m and 9m have one copy left (three in hand), the
    // rest three each.
    const table = analyzeWaits(viewOf({ hand: '1112345678999m' }));
    expect(table.waits.map((w) => w.tile)).toEqual([
      '1m',
      '2m',
      '3m',
      '4m',
      '5m',
      '6m',
      '7m',
      '8m',
      '9m',
    ]);
    expect(table.waits.map((w) => w.left)).toEqual([1, 3, 3, 3, 3, 3, 3, 3, 1]);
  });

  it('kokushi, thirteen-sided: one of every terminal and honour, no pair', () => {
    const table = analyzeWaits(viewOf({ hand: '19m19p19s1234567z' }));
    expect(table.waits).toHaveLength(13);
    expect(table.waits.every((w) => w.left === 3 && w.shapes.join() === 'tanki')).toBe(true);
    expect(table.waits[0]!.decompositions).toEqual(['kokushi (pair 1m)']);
  });

  it('kokushi, single wait: the one face missing', () => {
    // 119m 19p 19s 123456z: the 1m pair is in, 7z is missing.
    const table = analyzeWaits(viewOf({ hand: '119m19p19s123456z' }));
    expect(waitsAnswerOf(table)).toEqual(['7z']);
    expect(table.waits[0]!.left).toBe(4);
  });

  it('a dead wait is still a wait, flagged dead', () => {
    // 13m kanchan on 2m; all four 2m sit in South's and West's ponds.
    const table = analyzeWaits(
      viewOf({ hand: '13m456p789s11122z', seats: { 1: { pond: '2m 2m' }, 2: { pond: '2m 2m' } } }),
    );
    expect(table.waits).toEqual([
      expect.objectContaining({ tile: '2m', left: 0, dead: true, shapes: ['kanchan'] }),
    ]);
  });

  it('karaten: a tanki on a face the hand holds four of is tenpai, and dead', () => {
    // 1111m 234p 567s 789s: the engine (as Tenhou) calls this tenpai on 1m, a fifth copy.
    const table = analyzeWaits(viewOf({ hand: '1111m234p567s789s' }));
    expect(table.tenpai).toBe(true);
    expect(table.waits).toEqual([expect.objectContaining({ tile: '1m', left: 0, dead: true })]);
  });

  it('an open hand: the meld appears in every decomposition', () => {
    const table = analyzeWaits(
      viewOf({ hand: '1234m456p789s', seats: { 0: { melds: '[pon:5*55z@1]' } } }),
    );
    expect(table.waits.map((w) => w.tile)).toEqual(['1m', '4m']);
    expect(table.waits[0]!.decompositions).toEqual(['[555z] 234m 456p 789s 11m']);
  });

  it('not tenpai: no tile completes the hand', () => {
    expect(analyzeWaits(viewOf({ hand: '1357m2468p13579s' }))).toEqual({
      tenpai: false,
      waits: [],
    });
  });

  it('refuses a hand holding a fourteenth tile', () => {
    expect(() => analyzeWaits(viewOf({ hand: '1234m456p789s111z', drawn: '5z' }))).toThrow(
      /between turns/,
    );
  });
});

describe('gradeWaits', () => {
  const nobetan = analyzeWaits(viewOf({ hand: '1234m456p789s111z' }));

  it('right only for exactly the winning faces, in any order, red fives as their face', () => {
    expect(gradeWaits(nobetan, ['4m', '1m']).grade).toBe('correct');
    const missed = gradeWaits(nobetan, ['4m']);
    expect(missed.grade).toBe('wrong');
    expect(missed.better).toEqual(['1m', '4m']);
    expect(missed.reasons).toContain('missed 1m');
    const extra = gradeWaits(nobetan, ['1m', '4m', '7m']);
    expect(extra.grade).toBe('wrong');
    expect(extra.reasons).toContain('7m does not complete the hand');
  });

  it('not tenpai is an answer, right or wrong like any other', () => {
    const none = analyzeWaits(viewOf({ hand: '1357m2468p13579s' }));
    expect(gradeWaits(none, 'not-tenpai').grade).toBe('correct');
    expect(gradeWaits(none, ['1m']).grade).toBe('wrong');
    expect(gradeWaits(nobetan, 'not-tenpai').reasons).toContain('the hand is tenpai on 1m, 4m');
  });
});
