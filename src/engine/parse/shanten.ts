/**
 * Shanten — how many tile exchanges away from tenpai a hand is.
 *
 * Spec: `docs/04-game-engine.md` §1.2.
 *
 * Three independent values; the hand's shanten is the minimum. `-1` means the hand is already
 * complete, `0` means tenpai.
 *
 * All three take `counts` (the concealed tiles only) plus `meldCount`. Melds already count as
 * completed sets; chiitoitsu and kokushi are unavailable once a hand is open.
 */

import { TILE_KIND_COUNT, YAOCHUU_KINDS } from '@contracts/tiles.js';

import { distinctKinds } from './counts.js';
import type { TileCounts } from './counts.js';

/** Larger than any reachable shanten, used where a form does not apply at all. */
export const SHANTEN_UNREACHABLE = 99;

/**
 * What one group of tiles — a suit, or the honours — can make: `[sets, twoTileBlocks, hasPair]`,
 * only the options no other option beats in all three. Blocks can always be given up (their tiles
 * left as floaters), so these few options stand for every split of the group.
 */
type GroupOptions = readonly (readonly [number, number, number])[];

/** How many groups each cache holds before it starts again. A bound, not an eviction policy. */
export const SHANTEN_CACHE_LIMIT = 1 << 14;

const suitCache = new Map<number, GroupOptions>();
const honourCache = new Map<number, GroupOptions>();

/** Every split of one group into sets, two-tile blocks and floaters, reduced to its best options. */
function splitGroup(work: number[], runs: boolean): GroupOptions {
  const found = new Set<number>();
  const n = work.length;
  const walk = (from: number, sets: number, twoTile: number, pair: number): void => {
    let i = from;
    while (i < n && work[i] === 0) i++;
    if (i >= n) {
      found.add((Math.min(sets, 4) << 4) | (Math.min(twoTile, 7) << 1) | pair);
      return;
    }
    if (work[i]! >= 3) {
      work[i]! -= 3;
      walk(i, sets + 1, twoTile, pair);
      work[i]! += 3;
    }
    if (runs && i <= n - 3 && work[i + 1]! > 0 && work[i + 2]! > 0) {
      work[i]!--;
      work[i + 1]!--;
      work[i + 2]!--;
      walk(i, sets + 1, twoTile, pair);
      work[i]!++;
      work[i + 1]!++;
      work[i + 2]!++;
    }
    if (work[i]! >= 2) {
      work[i]! -= 2;
      walk(i, sets, twoTile + 1, 1);
      work[i]! += 2;
    }
    if (runs && i <= n - 2 && work[i + 1]! > 0) {
      // ryanmen or penchan
      work[i]!--;
      work[i + 1]!--;
      walk(i, sets, twoTile + 1, pair);
      work[i]!++;
      work[i + 1]!++;
    }
    if (runs && i <= n - 3 && work[i + 2]! > 0) {
      // kanchan
      work[i]!--;
      work[i + 2]!--;
      walk(i, sets, twoTile + 1, pair);
      work[i]!++;
      work[i + 2]!++;
    }
    // Every remaining copy of `i` is a floater.
    const held = work[i]!;
    work[i] = 0;
    walk(i + 1, sets, twoTile, pair);
    work[i] = held;
  };
  walk(0, 0, 0, 0);

  const all = [...found].map((code) => [code >> 4, (code >> 1) & 7, code & 1] as const);
  return all.filter(
    (a) =>
      !all.some(
        (b) =>
          b !== a &&
          b[0] >= a[0] &&
          b[1] >= a[1] &&
          b[2] >= a[2] &&
          (b[0] > a[0] || b[1] > a[1] || b[2] > a[2]),
      ),
  );
}

/** One group's options, by its counts, from the cache or worked out once. */
function groupOptions(
  counts: TileCounts,
  first: number,
  size: number,
  runs: boolean,
): GroupOptions {
  const cache = runs ? suitCache : honourCache;
  let key = 0;
  for (let k = first; k < first + size; k++) key = key * 8 + counts[k]!;
  let options = cache.get(key);
  if (options === undefined) {
    const work: number[] = [];
    for (let k = first; k < first + size; k++) work.push(counts[k]!);
    options = splitGroup(work, runs);
    if (cache.size >= SHANTEN_CACHE_LIMIT) cache.clear();
    cache.set(key, options);
  }
  return options;
}

/**
 * Standard 4-sets-and-a-pair shanten.
 *
 * ```
 * shanten = 8 − 2·sets − twoTileBlocks        (sets ≤ 4, sets + twoTileBlocks ≤ 5)
 * ```
 *
 * plus 1 when the five blocks contain no pair, since there is then no room left for one.
 *
 * **[S05] One suit at a time.** Blocks never cross a suit, so each suit (and the honours) is split
 * on its own, into the few `[sets, twoTileBlocks, hasPair]` options that nothing else in the group
 * beats, and remembered by its counts: the same suit shapes come up again and again. The hand's
 * value is the best way to take one option from each group, with the melds added to the sets, the
 * sets capped at four and the blocks at five, and a pair kept whenever there is one to keep. It is
 * what the search over the whole hand gave — `shanten.spec.ts` holds the two equal on random hands,
 * closed and open, over all 34 kinds — about eight times faster, which matters because bot
 * self-play, and so every generated drill (AC-D4), spends most of its time here.
 *
 * A split may break four identical tiles into two pairs. That is harmless: two pairs cost two
 * blocks and contribute two, exactly what the triplet they came from would have contributed for
 * one block, so the split is never strictly better and the minimum is unaffected.
 */
export function standardShanten(counts: TileCounts, meldCount = 0): number {
  const man = groupOptions(counts, 0, 9, true);
  const pin = groupOptions(counts, 9, 9, true);
  const sou = groupOptions(counts, 18, 9, true);
  const honours = groupOptions(counts, 27, 7, false);
  let best = SHANTEN_UNREACHABLE;
  for (const a of man) {
    for (const b of pin) {
      for (const c of sou) {
        for (const d of honours) {
          const sets = Math.min(meldCount + a[0] + b[0] + c[0] + d[0], 4);
          const twoTile = Math.min(a[1] + b[1] + c[1] + d[1], 5 - sets);
          const pair = (a[2] | b[2] | c[2] | d[2]) === 1 && twoTile >= 1;
          let value = 8 - 2 * sets - twoTile;
          if (sets + twoTile === 5 && !pair) value += 1;
          if (value < best) best = value;
        }
      }
    }
  }
  return best;
}

/** How many groups the caches hold now. For tests. */
export function shantenCacheSize(): number {
  return suitCache.size + honourCache.size;
}

/**
 * Chiitoitsu shanten: `6 − pairs + max(0, 7 − distinctKinds)`.
 *
 * The second term is the one everybody forgets: `1111m 2222m 3333m 44m` holds four pairs but only
 * four distinct kinds, so it can never reach seven pairs without three fresh kinds.
 */
export function chiitoiShanten(counts: TileCounts, meldCount = 0): number {
  if (meldCount > 0) return SHANTEN_UNREACHABLE;
  let pairs = 0;
  for (let k = 0; k < TILE_KIND_COUNT; k++) if (counts[k]! >= 2) pairs++;
  const distinct = distinctKinds(counts);
  return 6 - pairs + Math.max(0, 7 - distinct);
}

/** Kokushi musou shanten: `13 − distinctYaochuuKinds − (holdsAnyYaochuuPair ? 1 : 0)`. */
export function kokushiShanten(counts: TileCounts, meldCount = 0): number {
  if (meldCount > 0) return SHANTEN_UNREACHABLE;
  let distinct = 0;
  let hasPair = false;
  for (const kind of YAOCHUU_KINDS) {
    const n = counts[kind]!;
    if (n > 0) distinct++;
    if (n >= 2) hasPair = true;
  }
  return 13 - distinct - (hasPair ? 1 : 0);
}

export interface ShantenBreakdown {
  standard: number;
  chiitoi: number;
  kokushi: number;
  /** The minimum, i.e. the hand's actual shanten. */
  value: number;
}

/** All three forms plus their minimum. */
export function shantenBreakdown(counts: TileCounts, meldCount = 0): ShantenBreakdown {
  const standard = standardShanten(counts, meldCount);
  const chiitoi = chiitoiShanten(counts, meldCount);
  const kokushi = kokushiShanten(counts, meldCount);
  return { standard, chiitoi, kokushi, value: Math.min(standard, chiitoi, kokushi) };
}

/** The hand's shanten: `-1` complete, `0` tenpai. */
export function shanten(counts: TileCounts, meldCount = 0): number {
  return Math.min(
    standardShanten(counts, meldCount),
    chiitoiShanten(counts, meldCount),
    kokushiShanten(counts, meldCount),
  );
}
