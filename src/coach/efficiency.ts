/**
 * Discard efficiency: which discard leaves the most tiles that move the hand forward.
 *
 * Spec: `SPEC.md` §6.1, exact. For every distinct legal discard from the 14-tile hand: the
 * shanten that is left (the minimum of standard, chiitoitsu and kokushi — the engine's `shanten`),
 * and the **ukeire**: each kind that would lower that shanten, with how many copies the learner
 * has not seen (`unseen.ts`, A15). Best is lower shanten first, then more unseen ukeire. The grade
 * thresholds are in `constants.ts`.
 *
 * This grades tile acceptance only — not hand value, not wait quality — and the card says so.
 */

import {
  COPIES_PER_KIND,
  TILE_KIND_COUNT,
  isRedTileStr,
  kindToStr,
  tileStrToKind,
} from '@contracts/tiles.js';
import type { TileKind, TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { improvementCandidates } from '@bots/baseline/context.js';
import { cloneCounts, distinctKinds, shanten } from '@engine/index.js';
import type { TileCounts } from '@engine/index.js';

import { EFFICIENCY_GRADING } from './constants.js';
import { learnerHand, restingSize } from './hand.js';
import { unseenCounts } from './unseen.js';
import type { Accept, EfficiencyRow, EfficiencyVerdict } from './verdict.js';

export interface EfficiencyAnalysis {
  /** Best first. */
  rows: EfficiencyRow[];
  /** The lowest shanten any discard keeps. */
  minShanten: number;
  /** The top ukeire among discards that keep `minShanten`. */
  bestUkeire: number;
  /** Every discard that reaches both. */
  bestTiles: TileStr[];
}

/**
 * Faces worth testing as accepts. The bots' filter (held faces, their neighbours, and the terminals
 * and honours when kokushi is in play) is exact except in one place: a closed hand holding fewer
 * than seven distinct faces gets closer to seven pairs with **any** face it does not hold, which the
 * filter never offers. There, every face is tested. `efficiency.spec.ts` holds this equal to a scan
 * of all 34 faces over self-play hands.
 */
export function acceptCandidates(counts: TileCounts, meldCount: number): TileKind[] {
  if (meldCount === 0 && distinctKinds(counts) < 7) {
    return Array.from({ length: TILE_KIND_COUNT }, (_unused, kind) => kind);
  }
  return improvementCandidates(counts, meldCount);
}

/**
 * Kinds that lower the shanten of a 13-tile hand, with the unseen copies of each.
 *
 * Kinds the hand already holds four of are skipped: there is no fifth to draw. A kind that would
 * help but whose every copy is visible stays in the list with `left: 0` — it is not ukeire in the
 * count, but a learner who was counting on it should see why it does not count.
 */
export function acceptsOf(counts: TileCounts, meldCount: number, unseen: TileCounts): Accept[] {
  const current = shanten(counts, meldCount);
  const out: Accept[] = [];
  for (const kind of acceptCandidates(counts, meldCount)) {
    if (counts[kind]! >= COPIES_PER_KIND) continue;
    counts[kind]!++;
    const lowers = shanten(counts, meldCount) < current;
    counts[kind]!--;
    if (lowers) out.push({ tile: kindToStr(kind), left: unseen[kind]! });
  }
  return out;
}

function compareRows(a: EfficiencyRow, b: EfficiencyRow): number {
  return (
    a.shanten - b.shanten || b.ukeire - a.ukeire || tileStrToKind(a.tile) - tileStrToKind(b.tile)
  );
}

/**
 * Every distinct discard from the learner's 14-tile hand, measured.
 *
 * `legal` narrows the discards to those offered (riichi lock, kuikae); without it every tile in
 * the hand is a candidate, which is right for a drill. Throws when the hand is not holding a
 * discard's worth of tiles.
 */
export function analyzeEfficiency(
  view: PlayerView,
  legal?: readonly TileStr[],
): EfficiencyAnalysis {
  const hand = learnerHand(view);
  if (hand.tiles.length !== restingSize(hand.meldCount) + 1) {
    throw new RangeError(
      `Efficiency needs a hand about to discard (${String(restingSize(hand.meldCount) + 1)} tiles), got ${String(hand.tiles.length)}`,
    );
  }
  const unseen = unseenCounts(view);
  const allowed = legal === undefined ? null : new Set(legal.map(tileStrToKind));

  const rows: EfficiencyRow[] = [];
  const work = cloneCounts(hand.counts);
  for (let kind: TileKind = 0; kind < work.length; kind++) {
    if (work[kind]! === 0) continue;
    if (allowed !== null && !allowed.has(kind)) continue;
    work[kind]!--;
    const accepts = acceptsOf(work, hand.meldCount, unseen);
    rows.push({
      tile: kindToStr(kind),
      shanten: shanten(work, hand.meldCount),
      ukeire: accepts.reduce((sum, accept) => sum + accept.left, 0),
      accepts,
    });
    work[kind]!++;
  }
  if (rows.length === 0) throw new RangeError('No legal discard to analyse');

  rows.sort(compareRows);
  const minShanten = rows[0]!.shanten;
  const bestUkeire = rows[0]!.ukeire;
  // Named as the learner holds them: a 5p they only hold as the red one is "0p", the tile to tap.
  const heldAs = (face: TileStr): TileStr =>
    hand.tiles.includes(face)
      ? face
      : (hand.tiles.find((t) => isRedTileStr(t) && tileStrToKind(t) === tileStrToKind(face)) ??
        face);
  const bestTiles = rows
    .filter((row) => row.shanten === minShanten && row.ukeire === bestUkeire)
    .map((row) => heldAs(row.tile));
  return { rows, minShanten, bestUkeire, bestTiles };
}

/** The grade of one discard against the analysis (§6.1). */
export function efficiencyGrade(
  analysis: EfficiencyAnalysis,
  row: EfficiencyRow,
): EfficiencyVerdict['grade'] {
  const { minShanten, bestUkeire: best } = analysis;
  if (row.shanten > minShanten) return 'mistake';
  const u = row.ukeire;
  if (u >= best) return 'best';
  if (u >= EFFICIENCY_GRADING.goodRatio * best || best - u <= EFFICIENCY_GRADING.goodGap) {
    return 'good';
  }
  if (u >= EFFICIENCY_GRADING.inaccuracyRatio * best) return 'inaccuracy';
  return 'mistake';
}

export function rowFor(analysis: EfficiencyAnalysis, tile: TileStr): EfficiencyRow {
  const kind = tileStrToKind(tile);
  const row = analysis.rows.find((r) => tileStrToKind(r.tile) === kind);
  if (row === undefined) throw new RangeError(`${tile} is not one of the discards analysed`);
  return row;
}

/** The verdict on discarding `chosen` (a red five is graded as its face). */
export function gradeEfficiency(analysis: EfficiencyAnalysis, chosen: TileStr): EfficiencyVerdict {
  const row = rowFor(analysis, chosen);
  const grade = efficiencyGrade(analysis, row);
  const reasons: string[] = [];
  if (row.shanten > analysis.minShanten) {
    reasons.push(
      `cutting ${chosen} goes to ${shantenName(row.shanten)}; ${analysis.bestTiles.join(', ')} keeps ${shantenName(analysis.minShanten)}`,
    );
  } else if (grade !== 'best') {
    const lost = analysis.bestUkeire - row.ukeire;
    reasons.push(
      `${chosen} accepts ${String(row.ukeire)} tiles, ${String(lost)} fewer than ${analysis.bestTiles.join(', ')} (${String(analysis.bestUkeire)})`,
    );
  } else {
    reasons.push(
      `${chosen} keeps ${shantenName(row.shanten)} with the most tiles accepted (${String(row.ukeire)})`,
    );
  }
  return {
    kind: 'efficiency',
    basis: 'exact',
    grade,
    chosen,
    ...(grade === 'best' ? {} : { better: analysis.bestTiles }),
    table: analysis.rows,
    reasons,
  };
}

/** `-1` "complete", `0` "tenpai", `n` "n-shanten". */
export function shantenName(value: number): string {
  if (value < 0) return 'a complete hand';
  if (value === 0) return 'tenpai';
  return `${String(value)}-shanten`;
}
