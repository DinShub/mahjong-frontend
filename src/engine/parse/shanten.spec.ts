import { describe, expect, it } from 'vitest';

import { prng } from '../rng.js';
import { parseHand } from '../notation.js';
import { countsOfKinds, countsTotal, toCounts } from './counts.js';
import type { TileCounts } from './counts.js';
import {
  SHANTEN_CACHE_LIMIT,
  chiitoiShanten,
  kokushiShanten,
  shanten,
  shantenBreakdown,
  shantenCacheSize,
  standardShanten,
} from './shanten.js';
import { isComplete, waits } from './waits.js';

// ---------------------------------------------------------------------------
// Brute-force reference
// ---------------------------------------------------------------------------

/**
 * `shanten = 13 − max|h ∩ W|` over every 4-sets-and-a-pair target `W`.
 *
 * That is the *definition* of shanten — how many tiles you must exchange — computed without any of
 * the block-counting the implementation does, so a shared bug between the two is very unlikely.
 *
 * Two deliberate choices. Enumerating every `W` over all 34 kinds is far too many, so the
 * cross-check runs over a restricted alphabet: one full suit plus two honors. That is where every
 * ambiguity lives — overlapping runs, run-versus-triplet choices, honors that can only be triplets.
 * And `W` is **not** capped at four copies per kind, because shanten is a shape question: a hand
 * holding four 2z and waiting on a fifth is karaten, which counts as tenpai (see `waits()`).
 */
const ALPHABET = [0, 1, 2, 3, 4, 5, 6, 7, 8, 27, 28];

function completeHandsOver(alphabet: readonly number[]): TileCounts[] {
  const setKinds: number[][] = [];
  for (const kind of alphabet) setKinds.push([kind, kind, kind]);
  for (const kind of alphabet) {
    if (kind >= 27 || kind % 9 > 6) continue;
    if (alphabet.includes(kind + 1) && alphabet.includes(kind + 2)) {
      setKinds.push([kind, kind + 1, kind + 2]);
    }
  }

  const out: TileCounts[] = [];
  const counts = new Uint8Array(34);

  const addPair = (): void => {
    for (const kind of alphabet) {
      counts[kind]! += 2;
      out.push(Uint8Array.from(counts));
      counts[kind]! -= 2;
    }
  };

  // Non-decreasing set indices, so each multiset of four sets is generated exactly once.
  const chooseSets = (start: number, left: number): void => {
    if (left === 0) {
      addPair();
      return;
    }
    for (let s = start; s < setKinds.length; s++) {
      const set = setKinds[s]!;
      for (const k of set) counts[k]!++;
      chooseSets(s, left - 1);
      for (const k of set) counts[k]!--;
    }
  };

  chooseSets(0, 4);
  return out;
}

const COMPLETE_HANDS = completeHandsOver(ALPHABET);

function referenceStandardShanten(hand: TileCounts): number {
  let bestOverlap = 0;
  for (const win of COMPLETE_HANDS) {
    let overlap = 0;
    for (const kind of ALPHABET) {
      const a = hand[kind]!;
      const b = win[kind]!;
      overlap += a < b ? a : b;
    }
    if (overlap > bestOverlap) bestOverlap = overlap;
  }
  return 13 - bestOverlap;
}

function randomHand(rng: ReturnType<typeof prng>, size: number): TileCounts {
  const counts = new Uint8Array(34);
  let placed = 0;
  while (placed < size) {
    const kind = ALPHABET[rng.nextBelow(ALPHABET.length)]!;
    if (counts[kind]! >= 4) continue;
    counts[kind]!++;
    placed++;
  }
  return counts;
}

// ---------------------------------------------------------------------------

function handCounts(notation: string): TileCounts {
  const parsed = parseHand(notation);
  const tiles =
    parsed.winningTile === null ? parsed.concealed : [...parsed.concealed, parsed.winningTile];
  return toCounts(tiles);
}

describe('standard shanten', () => {
  it('rates a complete hand −1 and a tenpai hand 0', () => {
    expect(standardShanten(handCounts('123m456m789m123p1z'))).toBe(0);
    expect(standardShanten(handCounts('123m456m789m123p1z +1z'))).toBe(-1);
    expect(standardShanten(handCounts('123m456m789m12p1z2z'))).toBe(1);
  });

  it('counts melds as completed sets', () => {
    // Three melds plus 234p and a pair: complete.
    const parsed = parseHand('234p55z [123m] [456m] [789m] +5z');
    const counts = toCounts([...parsed.concealed, parsed.winningTile!]);
    expect(standardShanten(counts, parsed.melds.length)).toBe(-1);
  });

  it('applies the no-pair correction at five blocks', () => {
    // Three sets plus 12p and 45s: five blocks, none of them a pair, so one has to be broken.
    // Without the correction this reads as 0.
    expect(standardShanten(handCounts('123m456m789m12p45s'))).toBe(1);
    // The same shape with a pair instead of the second run is genuinely tenpai.
    expect(standardShanten(handCounts('123m456m789m12p44s'))).toBe(0);
  });

  it('rates a hand of unrelated tiles 8', () => {
    expect(standardShanten(handCounts('147m258p369s1234z'))).toBe(8);
  });

  it('matches the brute-force reference on random 13-tile hands', () => {
    const rng = prng('shanten-13');
    for (let n = 0; n < 400; n++) {
      const hand = randomHand(rng, 13);
      expect({ n, value: standardShanten(hand) }).toEqual({
        n,
        value: referenceStandardShanten(hand),
      });
    }
  });

  it('matches the brute-force reference on random 14-tile hands', () => {
    const rng = prng('shanten-14');
    for (let n = 0; n < 400; n++) {
      const hand = randomHand(rng, 14);
      expect({ n, value: standardShanten(hand) }).toEqual({
        n,
        value: referenceStandardShanten(hand),
      });
    }
  });
});

describe('chiitoitsu shanten', () => {
  it('rates seven pairs −1', () => {
    expect(chiitoiShanten(handCounts('1133m5577p99s11z2z +2z'))).toBe(-1);
  });

  it('corrects for hands that cannot reach seven distinct kinds', () => {
    // Three quads and a floater: three pairs, four kinds. Without the correction this reads 3,
    // but three fresh kinds must arrive before the pairs can ever be seven.
    expect(chiitoiShanten(handCounts('1111m2222m3333m4m'))).toBe(6 - 3 + 3);
  });

  it('does not count four of a kind as two pairs', () => {
    // 1111m 22m 33m 44m 55m 6m — five pairs across six kinds, not six pairs.
    expect(chiitoiShanten(handCounts('1111m2233445m5m6m'))).toBe(6 - 5 + 1);
  });

  it('is unavailable to an open hand', () => {
    const parsed = parseHand('1133m5577p99s1z [222z]');
    expect(chiitoiShanten(toCounts(parsed.concealed), parsed.melds.length)).toBeGreaterThan(50);
  });
});

describe('kokushi shanten', () => {
  it('rates the thirteen-wait −1 after the pair arrives', () => {
    expect(kokushiShanten(handCounts('19m19p19s1234567z +1m'))).toBe(-1);
  });

  it('rates the thirteen-sided wait 0', () => {
    expect(kokushiShanten(handCounts('19m19p19s1234567z'))).toBe(0);
  });

  it('credits a yaochuu pair', () => {
    expect(kokushiShanten(handCounts('119m19p19s123456z'))).toBe(13 - 12 - 1);
  });

  it('ignores simples entirely', () => {
    expect(kokushiShanten(handCounts('19m19p19s1234555z'))).toBe(13 - 11 - 1);
  });
});

describe('shanten properties', () => {
  it('is 0 exactly when the hand has waits', () => {
    const rng = prng('shanten-waits');
    for (let n = 0; n < 300; n++) {
      const hand = randomHand(rng, 13);
      const tenpai = shanten(hand, 0) === 0;
      expect({ n, tenpai }).toEqual({ n, tenpai: waits(hand, 0).length > 0 });
    }
  });

  it('changes by at most 1 when a tile is added', () => {
    const rng = prng('shanten-delta');
    for (let n = 0; n < 200; n++) {
      const hand = randomHand(rng, 13);
      const before = shanten(hand, 0);
      for (const kind of ALPHABET) {
        if (hand[kind]! >= 4) continue;
        hand[kind]!++;
        const after = shanten(hand, 0);
        hand[kind]!--;
        expect({ kind, ok: Math.abs(after - before) <= 1 }).toEqual({ kind, ok: true });
      }
    }
  });

  it('agrees with isComplete at −1', () => {
    const rng = prng('shanten-complete');
    for (let n = 0; n < 300; n++) {
      const hand = randomHand(rng, 14);
      expect({ n, complete: shanten(hand, 0) === -1 }).toEqual({
        n,
        complete: isComplete(hand, 0),
      });
    }
  });

  it('reports all three forms in a breakdown', () => {
    const counts = handCounts('19m19p19s1234567z');
    expect(shantenBreakdown(counts)).toEqual({
      standard: standardShanten(counts),
      chiitoi: chiitoiShanten(counts),
      kokushi: 0,
      value: 0,
    });
  });

  it('takes the minimum across the three forms', () => {
    // Seven pairs is chiitoi-tenpai but far from a standard hand.
    const counts = handCounts('1133m5577p99s11z2z');
    expect(chiitoiShanten(counts)).toBe(0);
    expect(standardShanten(counts)).toBeGreaterThan(0);
    expect(shanten(counts)).toBe(0);
  });

  it('leaves the caller’s counts untouched', () => {
    const counts = countsOfKinds([0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 27, 27]);
    const before = Uint8Array.from(counts);
    standardShanten(counts);
    shanten(counts);
    waits(counts);
    expect(Array.from(counts)).toEqual(Array.from(before));
    expect(countsTotal(counts)).toBe(13);
  });
});

// ---------------------------------------------------------------------------
// [S05] Shanten one suit at a time
// ---------------------------------------------------------------------------

/**
 * The standard search as it was before S05: every block split of the whole hand, nothing cut,
 * nothing remembered. The per-suit computation must give the same number on every hand, open or
 * closed, over all 34 kinds.
 */
function wholeHandStandardShanten(counts: TileCounts, meldCount = 0): number {
  const work = Uint8Array.from(counts);
  let best = 99;
  const search = (from: number, sets: number, twoTile: number, pairs: number): void => {
    let i = from;
    while (i < 34 && work[i] === 0) i++;
    if (i >= 34 || sets + twoTile >= 5) {
      let value = 8 - 2 * sets - twoTile;
      if (sets + twoTile === 5 && pairs === 0) value += 1;
      if (value < best) best = value;
      return;
    }
    const suited = i < 27;
    const rank = i % 9;
    if (work[i]! >= 3 && sets < 4) {
      work[i]! -= 3;
      search(i, sets + 1, twoTile, pairs);
      work[i]! += 3;
    }
    if (suited && rank <= 6 && work[i + 1]! > 0 && work[i + 2]! > 0 && sets < 4) {
      work[i]!--;
      work[i + 1]!--;
      work[i + 2]!--;
      search(i, sets + 1, twoTile, pairs);
      work[i]!++;
      work[i + 1]!++;
      work[i + 2]!++;
    }
    if (work[i]! >= 2) {
      work[i]! -= 2;
      search(i, sets, twoTile + 1, pairs + 1);
      work[i]! += 2;
    }
    if (suited && rank <= 7 && work[i + 1]! > 0) {
      work[i]!--;
      work[i + 1]!--;
      search(i, sets, twoTile + 1, pairs);
      work[i]!++;
      work[i + 1]!++;
    }
    if (suited && rank <= 6 && work[i + 2]! > 0) {
      work[i]!--;
      work[i + 2]!--;
      search(i, sets, twoTile + 1, pairs);
      work[i]!++;
      work[i + 2]!++;
    }
    const held = work[i]!;
    work[i] = 0;
    search(i + 1, sets, twoTile, pairs);
    work[i] = held;
  };
  search(0, meldCount, 0, 0);
  return best;
}

/** A random hand from the first `kinds` kinds, at most `cap` of each. */
function randomOver(
  rng: ReturnType<typeof prng>,
  size: number,
  kinds: number,
  cap = 4,
): TileCounts {
  const counts = new Uint8Array(34);
  let placed = 0;
  while (placed < size) {
    const kind = rng.nextBelow(kinds);
    if (counts[kind]! >= cap) continue;
    counts[kind]!++;
    placed++;
  }
  return counts;
}

describe('standard shanten one suit at a time (S05)', () => {
  it('matches the whole-hand search on random hands, closed and open', () => {
    const rng = prng('shanten-per-suit');
    for (let melds = 0; melds <= 4; melds++) {
      for (const extra of [1, 2]) {
        const size = 12 - 3 * melds + extra;
        for (let n = 0; n < 400; n++) {
          // A third from one suit, where block splits are the most tangled.
          const hand = randomOver(rng, size, n % 3 === 0 ? 9 : 34);
          expect({ melds, size, n, value: standardShanten(hand, melds) }).toEqual({
            melds,
            size,
            n,
            value: wholeHandStandardShanten(hand, melds),
          });
        }
      }
    }
  });

  it('matches it with a fifth copy (what waits() asks of a karaten hand) and on odd sizes', () => {
    const rng = prng('shanten-odd');
    for (let n = 0; n < 600; n++) {
      const hand = randomOver(rng, 1 + (n % 17), n % 2 === 0 ? 9 : 34, 5);
      const melds = n % 5;
      expect(standardShanten(hand, melds)).toBe(wholeHandStandardShanten(hand, melds));
    }
  });

  it('matches it on the hard shapes', () => {
    for (const notation of [
      '1112345678999m',
      '11123456789999m',
      '2223334445556m',
      '1122334455667m',
      '147m258p369s1234z',
      '123m456m789m12p45s',
      '11112222333344z',
    ]) {
      const counts = handCounts(notation);
      expect(standardShanten(counts)).toBe(wholeHandStandardShanten(counts));
    }
  });

  it('gives the same answer from a warm cache, and for an equal hand in another array', () => {
    const rng = prng('shanten-cache');
    for (let n = 0; n < 200; n++) {
      const hand = randomOver(rng, 13, 34);
      const melds = n % 2;
      const first = shanten(hand, melds);
      expect(shanten(hand, melds)).toBe(first);
      expect(shanten(Uint8Array.from(hand), melds)).toBe(first);
    }
  });

  it('keeps its cache within its bound, and still answers right after it empties', () => {
    // Every man-suit shape of up to eight tiles: more shapes than the cache holds.
    const counts = new Uint8Array(34);
    let asked = 0;
    const walk = (rank: number, left: number): void => {
      if (rank === 9) {
        standardShanten(counts);
        asked++;
        expect(shantenCacheSize()).toBeLessThanOrEqual(2 * SHANTEN_CACHE_LIMIT);
        return;
      }
      for (let n = 0; n <= Math.min(4, left); n++) {
        counts[rank] = n;
        walk(rank + 1, left - n);
      }
      counts[rank] = 0;
    };
    walk(0, 8);
    expect(asked).toBeGreaterThan(SHANTEN_CACHE_LIMIT);
    // Every shape asked is distinct, so a cache that never emptied would hold them all.
    expect(shantenCacheSize()).toBeLessThan(asked);
    for (const notation of ['123m456m789m123p1z', '1112345678999m', '147m258p369s1234z']) {
      const hand = handCounts(notation);
      expect(standardShanten(hand)).toBe(wholeHandStandardShanten(hand));
    }
  });
});
