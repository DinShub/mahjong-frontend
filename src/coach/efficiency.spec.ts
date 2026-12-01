/**
 * M2.3 — the efficiency analyzer and its grades (`SPEC.md` §6.1), on hand-checked positions.
 *
 * No fixture has dora indicators or ponds unless it says so, so every ukeire below is
 * 4 − (copies in the learner's own hand) per accepted face, summed.
 */

import { describe, expect, it } from 'vitest';

import { kindToStr, tileStrToKind } from '@contracts/tiles.js';

import { cloneCounts, countsTotal, shanten } from '@engine/index.js';

import { EFFICIENCY_GRADING } from './constants.js';
import { acceptsOf, analyzeEfficiency, efficiencyGrade, gradeEfficiency } from './efficiency.js';
import type { EfficiencyAnalysis } from './efficiency.js';
import { countTiles, learnerHand } from './hand.js';
import { parseTiles } from './notation.js';
import { selfPlayAsync } from './selfplay.js';
import { viewOf } from './testkit.js';
import { unseenCounts } from './unseen.js';
import type { EfficiencyRow } from './verdict.js';

function row(analysis: EfficiencyAnalysis, tile: string): EfficiencyRow {
  const found = analysis.rows.find((r) => r.tile === tile);
  if (found === undefined) throw new Error(`no row for ${tile}`);
  return found;
}

describe('analyzeEfficiency', () => {
  it('tenpai: only the floating honour keeps tenpai, on a ryanmen', () => {
    // 23m 456p 789s 111z 55z + 6z. Cutting 6z leaves 23m waiting 1m/4m with 111z and 55z complete:
    // tenpai, 4 + 4 = 8 tiles. Every other cut breaks a set, the pair or the ryanmen: 1-shanten.
    const analysis = analyzeEfficiency(viewOf({ hand: '23m456p789s11155z', drawn: '6z' }));
    expect(analysis.minShanten).toBe(0);
    expect(analysis.bestTiles).toEqual(['6z']);
    expect(row(analysis, '6z')).toEqual({
      tile: '6z',
      shanten: 0,
      ukeire: 8,
      accepts: [
        { tile: '1m', left: 4 },
        { tile: '4m', left: 4 },
      ],
    });
    expect(analysis.rows.filter((r) => r.tile !== '6z').every((r) => r.shanten === 1)).toBe(true);
    expect(gradeEfficiency(analysis, '6z').grade).toBe('best');
    expect(gradeEfficiency(analysis, '1z').grade).toBe('mistake');
  });

  it('1-shanten with one block too many: break the kanchan or penchan, never the ryanmen', () => {
    // 34m 46p 89s 111z 22z 555z: two sets, a pair and three taatsu, one too many.
    //  - cut 4p or 6p (the kanchan): keeps 34m (2m, 5m) and 89s (7s) → 4 + 4 + 4 = 12.
    //  - cut 8s or 9s (the penchan): keeps 34m and 46p (5p) → 12.
    //  - cut 3m or 4m (the ryanmen): keeps 46p and 89s → 5p, 7s → 8.
    //  - cut an honour: breaks a set or the pair → 2-shanten.
    const analysis = analyzeEfficiency(viewOf({ hand: '34m46p89s11122z55z', drawn: '5z' }));
    expect(analysis.minShanten).toBe(1);
    expect(analysis.bestTiles).toEqual(['4p', '6p', '8s', '9s']);
    expect(row(analysis, '4p')).toEqual({
      tile: '4p',
      shanten: 1,
      ukeire: 12,
      accepts: [
        { tile: '2m', left: 4 },
        { tile: '5m', left: 4 },
        { tile: '7s', left: 4 },
      ],
    });
    expect(row(analysis, '9s')).toMatchObject({ shanten: 1, ukeire: 12 });
    expect(row(analysis, '3m')).toMatchObject({ shanten: 1, ukeire: 8 });
    expect(row(analysis, '1z').shanten).toBe(2);
    // 8 of 12: under 0.85 × 12 and 4 short, but at least 0.6 × 12.
    expect(gradeEfficiency(analysis, '3m').grade).toBe('inaccuracy');
    expect(gradeEfficiency(analysis, '5z').grade).toBe('mistake');
  });

  it('the same hand with two 5m in a pond: the ryanmen cut is now within the gap', () => {
    // Two 5m visible: the kanchan and penchan cuts each keep 2m (4) + 5m (2) + one more face (4)
    // = 10; the ryanmen cut keeps 5p and 7s = 8. 10 − 8 = 2 ≤ goodGap: good.
    const analysis = analyzeEfficiency(
      viewOf({ hand: '34m46p89s11122z55z', drawn: '5z', seats: { 1: { pond: '5m 5m' } } }),
    );
    expect(row(analysis, '4p').ukeire).toBe(10);
    expect(row(analysis, '8s').ukeire).toBe(10);
    expect(gradeEfficiency(analysis, '3m').grade).toBe('good');
  });

  it('chiitoitsu: six pairs and two singles, and the visible copies decide', () => {
    // 11m 33m 55p 77p 99s 22z + 4z 6z. Cutting either single is chiitoitsu tenpai on the other.
    // One 6z is in South's pond, so the 6z wait has 2 left and the 4z wait has 3: cut 6z, wait on
    // 4z. Cutting 4z (2 tiles) is one tile short of best: good, by the gap rule (best − u ≤ 2).
    const analysis = analyzeEfficiency(
      viewOf({ hand: '1133m5577p99s224z', drawn: '6z', seats: { 1: { pond: '6z' } } }),
    );
    expect(analysis.minShanten).toBe(0);
    expect(analysis.bestTiles).toEqual(['6z']);
    expect(row(analysis, '6z').accepts).toEqual([{ tile: '4z', left: 3 }]);
    expect(row(analysis, '4z').accepts).toEqual([{ tile: '6z', left: 2 }]);
    expect(gradeEfficiency(analysis, '4z').grade).toBe('good');
    // Breaking a pair drops to 5 pairs: 1-shanten.
    expect(row(analysis, '1m').shanten).toBe(1);
    expect(gradeEfficiency(analysis, '1m').grade).toBe('mistake');
  });

  it('kokushi: cut the one tile that is not a terminal or honour for a 13-sided wait', () => {
    // 19m 19p 19s 1234567z + 5m. Cutting 5m is tenpai on all 13 yaochuu faces, 3 of each unseen.
    const analysis = analyzeEfficiency(viewOf({ hand: '19m19p19s1234567z', drawn: '5m' }));
    expect(analysis.bestTiles).toEqual(['5m']);
    const best = row(analysis, '5m');
    expect(best.shanten).toBe(0);
    expect(best.accepts).toHaveLength(13);
    expect(best.ukeire).toBe(39);
    expect(row(analysis, '1z').shanten).toBe(1);
  });

  it('an open hand: the pon is a set, and the numbers match the closed hand', () => {
    // Pon of 5z, then 34m 46p 89s 111z 22z held (11 tiles, about to discard): the same two sets,
    // pair and three taatsu as the closed hand above, so the same 12 / 8 split.
    const analysis = analyzeEfficiency(
      viewOf({ hand: '34m46p89s11122z', seats: { 0: { melds: '[pon:5*55z@1]' } } }),
    );
    expect(analysis.bestTiles).toEqual(['4p', '6p', '8s', '9s']);
    expect(row(analysis, '6p')).toMatchObject({ shanten: 1, ukeire: 12 });
    expect(row(analysis, '4m')).toMatchObject({ shanten: 1, ukeire: 8 });
    expect(gradeEfficiency(analysis, '4m').grade).toBe('inaccuracy');
  });

  it('narrows to the offered discards', () => {
    const analysis = analyzeEfficiency(viewOf({ hand: '23m456p789s11155z', drawn: '6z' }), [
      '2m',
      '3m',
    ]);
    expect(analysis.rows.map((r) => r.tile)).toEqual(['2m', '3m']);
  });

  it('refuses a hand that is not about to discard', () => {
    expect(() => analyzeEfficiency(viewOf({ hand: '23m456p789s11155z' }))).toThrow(
      /about to discard/,
    );
  });

  it('chiitoitsu with fewer than seven faces: any face not held is an accept (S04 review)', () => {
    // 11 22 33 44 55 666z + 1m. Cutting 1m leaves six pairs (666z counts once) over six faces:
    // chiitoitsu 1-shanten, and *any* face the hand does not hold makes the seventh pair's
    // single — 27 number faces and 7z. Each has 4 unseen except 1m, which is still in hand: 3.
    const analysis = analyzeEfficiency(viewOf({ hand: '1122334455666z', drawn: '1m' }));
    const cut = row(analysis, '1m');
    expect(cut.shanten).toBe(1);
    expect(cut.accepts).toHaveLength(28);
    expect(cut.ukeire).toBe(26 * 4 + 3 + 4);
  });

  it('names the better discard as the learner holds it: a red five they hold only red', () => {
    // 23m 789p 789s 111z 55z + the red 0p: cutting the 0p keeps tenpai on 1m/4m.
    const analysis = analyzeEfficiency(viewOf({ hand: '23m789p789s11155z', drawn: '0p' }));
    expect(gradeEfficiency(analysis, '2m').better).toEqual(['0p']);
  });
});

describe('accept candidates', () => {
  /** Every face that lowers shanten, found the slow way: all 34. */
  function bruteAccepts(counts: Uint8Array, meldCount: number): string[] {
    const current = shanten(counts, meldCount);
    const out: string[] = [];
    for (let kind = 0; kind < 34; kind++) {
      if (counts[kind]! >= 4) continue;
      counts[kind]!++;
      if (shanten(counts, meldCount) < current) out.push(kindToStr(kind));
      counts[kind]!--;
    }
    return out;
  }

  it('find exactly what a scan of all 34 faces finds, over 400 self-play discards', async () => {
    let checked = 0;
    for (let game = 0; checked < 400; game++) {
      await selfPlayAsync({
        seed: `accepts-${String(game)}`,
        onDecision: ({ view, chosen }) => {
          if (chosen.type !== 'discard' || checked >= 400) return;
          const hand = learnerHand(view);
          if (hand.tiles.length !== 14 - 3 * hand.meldCount) return;
          const work = cloneCounts(hand.counts);
          work[tileStrToKind(chosen.tile)]!--;
          const unseen = unseenCounts(view);
          expect(acceptsOf(work, hand.meldCount, unseen).map((a) => a.tile)).toEqual(
            bruteAccepts(work, hand.meldCount),
          );
          checked++;
        },
      });
    }
    expect(checked).toBe(400);
  });

  it('and on the hands the bots’ filter gets wrong: closed, fewer than seven faces', () => {
    for (const hand of ['1122334455666z', '1111222233334m', '1112223334445z']) {
      const counts = countTiles(parseTiles(hand));
      expect(countsTotal(counts)).toBe(13);
      const all = new Uint8Array(34).fill(4);
      expect(acceptsOf(counts, 0, all).map((a) => a.tile)).toEqual(bruteAccepts(counts, 0));
    }
  });
});

describe('efficiencyGrade at the constants’ boundaries', () => {
  /** An analysis whose best is `best` tiles at 1-shanten, to grade one row against. */
  function graded(best: number, u: number, shanten = 1): string {
    const top: EfficiencyRow = { tile: '1m', shanten: 1, ukeire: best, accepts: [] };
    const mine: EfficiencyRow = { tile: '2m', shanten, ukeire: u, accepts: [] };
    const analysis: EfficiencyAnalysis = {
      rows: [top, mine],
      minShanten: 1,
      bestUkeire: best,
      bestTiles: ['1m'],
    };
    return efficiencyGrade(analysis, mine);
  }

  it('best when equal to the top ukeire', () => {
    expect(graded(20, 20)).toBe('best');
  });

  it(`good at ${String(EFFICIENCY_GRADING.goodRatio)} × best, or within ${String(EFFICIENCY_GRADING.goodGap)} tiles`, () => {
    expect(graded(20, 17)).toBe('good'); // 17 = 0.85 × 20
    expect(graded(20, 16)).toBe('inaccuracy'); // 16 < 17 and the gap is 4
    expect(graded(8, 6)).toBe('good'); // 6 < 6.8, but the gap is 2
  });

  it(`inaccuracy down to ${String(EFFICIENCY_GRADING.inaccuracyRatio)} × best, mistake below`, () => {
    expect(graded(20, 12)).toBe('inaccuracy'); // 12 = 0.6 × 20
    expect(graded(20, 11)).toBe('mistake');
  });

  it('mistake for any discard that raises shanten, whatever its ukeire', () => {
    expect(graded(20, 40, 2)).toBe('mistake');
  });
});
