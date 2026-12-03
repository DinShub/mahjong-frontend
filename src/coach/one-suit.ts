/**
 * One-suit tenpai hands for hard waits drills (`SPEC.md` §7.2, `TASKS.md` M3.2).
 *
 * Self-play rarely deals a learner thirteen tiles of one suit, and those are the hands where the
 * waits are hardest to see (chinitsu shapes: `2223444`, `3456678`, nine gates). So a hard waits
 * session mixes in hands made directly: four sets and a pair in one suit, one tile taken out. A
 * hand is kept when it waits on at least three faces, none of them a face it already holds all
 * four of (a "wait" on a fifth copy is tenpai by the ruleset, but it is a curated lesson, not a
 * generated one).
 *
 * Everything comes from the seed, so `onesuit:seed:waits` rebuilds the hand (AC-D3).
 */

import { kindOfSuitRank } from '@contracts/tiles.js';
import type { Seat } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';

import { emptyCounts, prng, waits } from '@engine/index.js';
import type { Xoshiro256ss } from '@engine/index.js';

import { DRILL_BANDS } from './constants.js';
import { formatProblemId } from './drill.js';
import type { Problem } from './drill.js';
import { formatTiles } from './notation.js';
import { POSITION_VERSION } from './position.js';
import type { Position, PositionSeat } from './position.js';

const SUITS = ['m', 'p', 's'] as const;
type Suit = (typeof SUITS)[number];

/** Attempts before settling for a hand with fewer waits; in practice a few dozen are enough. */
const ATTEMPTS = 2_000;

/** Ranks 1…9 → copies; index 0 unused. */
type RankCounts = number[];

function completeHand(rng: Xoshiro256ss): RankCounts | null {
  const counts: RankCounts = new Array<number>(10).fill(0);
  for (let set = 0; set < 4; set++) {
    let placed = false;
    for (let tries = 0; tries < 30 && !placed; tries++) {
      if (rng.nextBelow(3) === 0) {
        const rank = 1 + rng.nextBelow(9);
        if (counts[rank]! <= 1) {
          counts[rank]! += 3;
          placed = true;
        }
      } else {
        const start = 1 + rng.nextBelow(7);
        if ([0, 1, 2].every((step) => counts[start + step]! < 4)) {
          for (const step of [0, 1, 2]) counts[start + step]!++;
          placed = true;
        }
      }
    }
    if (!placed) return null;
  }
  for (let tries = 0; tries < 30; tries++) {
    const rank = 1 + rng.nextBelow(9);
    if (counts[rank]! <= 2) {
      counts[rank]! += 2;
      return counts;
    }
  }
  return null;
}

/** Take one tile out, at random, weighted by copies. */
function dropOne(counts: RankCounts, rng: Xoshiro256ss): void {
  let pick = rng.nextBelow(14);
  for (let rank = 1; rank <= 9; rank++) {
    if (pick < counts[rank]!) {
      counts[rank]!--;
      return;
    }
    pick -= counts[rank]!;
  }
}

function waitRanks(counts: RankCounts, suit: Suit): number[] {
  const all = emptyCounts();
  for (let rank = 1; rank <= 9; rank++) all[kindOfSuitRank(suit, rank)] = counts[rank]!;
  const base = kindOfSuitRank(suit, 1);
  return waits(all, 0).map((kind) => kind - base + 1);
}

/** The thirteen tiles, as the ruleset's tiles: the fourth five of a suit is its red one. */
function tilesOf(counts: RankCounts, suit: Suit): TileStr[] {
  const tiles: TileStr[] = [];
  for (let rank = 1; rank <= 9; rank++) {
    for (let copy = 0; copy < counts[rank]!; copy++) {
      const red = rank === 5 && copy === 3;
      tiles.push(`${red ? 0 : rank}${suit}` as TileStr);
    }
  }
  return tiles;
}

/** A one-suit thirteen-tile tenpai hand for `seed`, and its waits by rank. */
export function oneSuitHand(seed: string): { suit: Suit; tiles: TileStr[]; waits: number[] } {
  const rng = prng(`onesuit:${seed}`);
  const suit = SUITS[rng.nextBelow(SUITS.length)]!;
  let fallback: { counts: RankCounts; waits: number[] } | null = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const counts = completeHand(rng);
    if (counts === null) continue;
    dropOne(counts, rng);
    const ranks = waitRanks(counts, suit);
    const live = ranks.every((rank) => counts[rank]! < 4);
    if (!live || ranks.length < 2) continue;
    if (ranks.length >= DRILL_BANDS.waits.hardWaits) {
      return { suit, tiles: tilesOf(counts, suit), waits: ranks };
    }
    fallback ??= { counts, waits: ranks };
  }
  if (fallback === null) throw new RangeError(`No one-suit tenpai hand for seed ${seed}`);
  return { suit, tiles: tilesOf(fallback.counts, suit), waits: fallback.waits };
}

const QUIET_SEAT: PositionSeat = {
  melds: '',
  pond: '',
  riichi: false,
  ippatsu: false,
  score: 25_000,
};

/**
 * The problem for `seed`: the hand at the start of a hand, nothing discarded yet, so every tile
 * the learner does not hold is still out there. The dora indicator is an honour, so it never
 * touches the suit being asked about.
 */
export function oneSuitProblem(seed: string): Problem {
  const hand = oneSuitHand(seed);
  const rng = prng(`onesuit:${seed}:table`);
  const seat = rng.nextBelow(4) as Seat;
  const indicator = `${String(1 + rng.nextBelow(7))}z` as TileStr;
  const position: Position = {
    v: POSITION_VERSION,
    round: 0,
    kyoku: 1,
    honba: 0,
    riichiSticks: 0,
    dealer: 0,
    seat,
    hand: formatTiles(hand.tiles),
    drawn: null,
    doraIndicators: [indicator],
    wallRemaining: 70,
    seats: [QUIET_SEAT, QUIET_SEAT, QUIET_SEAT, QUIET_SEAT].map((s) => ({
      ...s,
    })) as Position['seats'],
  };
  return {
    id: formatProblemId({ kind: 'one-suit', seed, type: 'waits' }),
    type: 'waits',
    difficulty: 'hard',
    position,
  };
}
