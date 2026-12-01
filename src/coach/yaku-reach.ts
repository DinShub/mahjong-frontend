/**
 * Open-hand yaku the bot's intent tracker does not look for, for the coach's `yakuless-call`.
 *
 * The bot (`bots/baseline/yaku-intent.ts`) plans around yakuhai, tanyao, honitsu, chinitsu and
 * toitoi, which is enough to stop *it* calling into a dead hand. The coach grades the learner, who
 * may call for ittsuu, sanshoku or chanta, so before it calls a call yakuless it also asks whether
 * one of those is still in reach. "In reach" is generous on purpose, as the bot's own test is: the
 * tiles a plan still needs number no more than the hand's slack, and the melds already called do not
 * rule it out. Being too strict here flags good calls as mistakes; being too loose only misses a few
 * bad ones, and the verdict is badged heuristic either way.
 */

import { isHonorKind, isYaochuuKind, rankOfKind } from '@contracts/tiles.js';
import type { TileKind } from '@contracts/tiles.js';

import { cloneCounts } from '@engine/index.js';
import type { TileCounts } from '@engine/index.js';

import type { PlanMeld } from '@bots/baseline/yaku-intent.js';

export type ExtraPlan = 'ittsuu' | 'sanshoku' | 'chanta';

const SUIT_BASES = [0, 9, 18] as const;

function sameRun(meld: PlanMeld, start: TileKind): boolean {
  if (meld.type !== 'chi') return false;
  return Math.min(...meld.kinds) === start;
}

/**
 * Whether three runs, starting at `starts`, can still be completed: every chi already called is one
 * of them or the one set left over, and the tiles missing from the hand number no more than `slack`.
 */
function runsReachable(
  starts: readonly TileKind[],
  counts: TileCounts,
  melds: readonly PlanMeld[],
  slack: number,
): boolean {
  const uncovered = starts.filter((start) => !melds.some((meld) => sameRun(meld, start)));
  const covering = starts.length - uncovered.length;
  // Four sets in all: the runs, plus at most one other meld.
  if (melds.length - covering > 4 - starts.length) return false;
  const left = cloneCounts(counts);
  let missing = 0;
  for (const start of uncovered) {
    for (let k = start; k < start + 3; k++) {
      if (left[k]! > 0) left[k]!--;
      else missing++;
    }
  }
  return missing <= slack;
}

function ittsuuReachable(counts: TileCounts, melds: readonly PlanMeld[], slack: number): boolean {
  return SUIT_BASES.some((base) => runsReachable([base, base + 3, base + 6], counts, melds, slack));
}

function sanshokuReachable(counts: TileCounts, melds: readonly PlanMeld[], slack: number): boolean {
  for (let rank = 0; rank <= 6; rank++) {
    if (
      runsReachable(
        SUIT_BASES.map((base) => base + rank),
        counts,
        melds,
        slack,
      )
    )
      return true;
  }
  return false;
}

/**
 * Chanta (junchan included): every set and the pair hold a terminal or an honour. A called meld
 * without one rules it out; in hand, a 4, 5 or 6 can sit in no such set, so each one has to go.
 */
function chantaReachable(counts: TileCounts, melds: readonly PlanMeld[], slack: number): boolean {
  if (!melds.every((meld) => meld.kinds.some(isYaochuuKind))) return false;
  let middle = 0;
  for (let kind = 0; kind < counts.length; kind++) {
    if (isHonorKind(kind)) continue;
    const rank = rankOfKind(kind);
    if (rank >= 4 && rank <= 6) middle += counts[kind]!;
  }
  return middle <= slack;
}

/** The extra plans still in reach after a call. */
export function extraOpenPlans(
  counts: TileCounts,
  melds: readonly PlanMeld[],
  slack: number,
): ExtraPlan[] {
  const out: ExtraPlan[] = [];
  if (ittsuuReachable(counts, melds, slack)) out.push('ittsuu');
  if (sanshokuReachable(counts, melds, slack)) out.push('sanshoku');
  if (chantaReachable(counts, melds, slack)) out.push('chanta');
  return out;
}
