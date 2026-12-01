/**
 * The verdict: what the coach says about one choice.
 *
 * Spec: `SPEC.md` §6 and A5. A verdict is plain data computed by deterministic code, never by
 * Claude: the grade, whether it is **exact** or a **heuristic** (shown on every card), what the
 * learner chose, what the coach recommends instead, the full comparison, and machine-made reason
 * strings. Every field survives `structuredClone` and `JSON.stringify`, so a verdict crosses the
 * worker boundary, lands in IndexedDB and goes into a prompt unchanged.
 *
 * The spec's shape has `chosen`, `better` and `table` as `unknown`; here each kind narrows them,
 * so a template or a card cannot read a field the analyzer did not fill.
 */

import type { Action, Seat, YakuId, YakuValue, LimitName } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';

export type VerdictKind =
  | 'efficiency'
  | 'waits'
  | 'scoring'
  | 'defense'
  | 'missed-win'
  | 'yakuless-call'
  | 'yakuless-dama'
  | 'riichi-note'
  | 'dominated-discard';

export type Basis = 'exact' | 'heuristic';

export type Grade = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'correct' | 'wrong' | 'note';

/** Grades that count against the learner: what review's *mistakes only* keeps, and what makes a card. */
export const FAULT_GRADES: readonly Grade[] = ['inaccuracy', 'mistake', 'wrong'];

export function isFault(grade: Grade): boolean {
  return FAULT_GRADES.includes(grade);
}

interface VerdictBase<K extends VerdictKind> {
  kind: K;
  basis: Basis;
  grade: Grade;
  reasons: string[];
}

// --- Efficiency ------------------------------------------------------------------------------

/** One tile kind that lowers shanten after a discard, and how many copies are still unseen. */
export interface Accept {
  tile: TileStr;
  left: number;
}

/** One distinct discard. `tile` is the face's plain name: `5p` stands for a red 5p as well. */
export interface EfficiencyRow {
  tile: TileStr;
  shanten: number;
  /** Unseen copies of every accepted kind, summed. */
  ukeire: number;
  accepts: Accept[];
}

export interface EfficiencyVerdict extends VerdictBase<'efficiency'> {
  basis: 'exact';
  grade: 'best' | 'good' | 'inaccuracy' | 'mistake';
  chosen: TileStr;
  /** Every discard that reaches the best numbers, when the learner's did not. */
  better?: TileStr[];
  /** Every distinct discard, best first: lower shanten, then more ukeire. */
  table: EfficiencyRow[];
}

// --- Waits -----------------------------------------------------------------------------------

export type WaitShape = 'ryanmen' | 'kanchan' | 'penchan' | 'shanpon' | 'tanki';

export interface WaitRow {
  tile: TileStr;
  /** Unseen copies. */
  left: number;
  /** Every copy is already visible: still a wait, but nothing left to win on. */
  dead: boolean;
  /** Each way the hand completes with this tile, as blocks: `"123m 456p 789s [222z] 55s"`. */
  decompositions: string[];
  /** The shapes this tile completes, across every decomposition. */
  shapes: WaitShape[];
}

export interface WaitsTable {
  tenpai: boolean;
  waits: WaitRow[];
}

/** `'not-tenpai'`, or the winning faces the learner picked. */
export type WaitsAnswer = 'not-tenpai' | TileStr[];

export interface WaitsVerdict extends VerdictBase<'waits'> {
  basis: 'exact';
  grade: 'correct' | 'wrong';
  chosen: WaitsAnswer;
  better?: WaitsAnswer;
  table: WaitsTable;
}

// --- Scoring ---------------------------------------------------------------------------------

export interface ScoringPayments {
  /** Ron: what the discarder pays. */
  ron?: number;
  /** Tsumo by a non-dealer: what the dealer pays. */
  dealer?: number;
  /** Tsumo: what each non-dealer pays (all three, when the dealer wins). */
  nonDealer?: number;
  /** The winner's gain, before honba and riichi sticks. */
  total: number;
}

export interface ScoringTable {
  yaku: YakuValue[];
  yakuman: YakuId[];
  han: number;
  /** `0` for a true yakuman, which is not scored from fu. */
  fu: number;
  /** Before rounding up, and each part. Empty for a yakuman. */
  fuRaw: number;
  fuParts: { label: string; fu: number }[];
  dora: number;
  uraDora: number;
  redDora: number;
  limitName: LimitName | null;
  payments: ScoringPayments;
  dealer: boolean;
  tsumo: boolean;
  /** Whether fu can change the payout: false from 5 han, and for any yakuman. */
  fuMatters: boolean;
}

/** What the learner enters. Every part is optional except the payment(s). */
export interface ScoringAnswer {
  yaku?: YakuId[];
  han?: number;
  fu?: number;
  payments: Omit<ScoringPayments, 'total'>;
}

export type ScoringPart = 'yaku' | 'han' | 'fu' | 'points';

export interface ScoringVerdict extends VerdictBase<'scoring'> {
  basis: 'exact';
  /** Correct exactly when the points are right (§6.3). */
  grade: 'correct' | 'wrong';
  chosen: ScoringAnswer;
  better?: ScoringAnswer;
  table: ScoringTable;
  /** Each part graded on its own; `null` when the learner did not answer it. */
  parts: Record<ScoringPart, boolean | null>;
}

// --- Defense ---------------------------------------------------------------------------------

/** T0 safe … T4 high (`SPEC.md` §6.4). */
export type Tier = 0 | 1 | 2 | 3 | 4;

export interface ThreatTier {
  seat: Seat;
  tier: Tier;
  /** Why this tier, against this threat. */
  reasons: string[];
}

export interface DefenseRow {
  /** Exact face, red fives kept apart: a red 5p can be a different tier from a plain one. */
  tile: TileStr;
  /** The most dangerous tier against any threat. */
  tier: Tier;
  reasons: string[];
  perThreat: ThreatTier[];
}

export interface DefenseTable {
  threats: Seat[];
  /** Safest first. */
  rows: DefenseRow[];
}

export interface DefenseVerdict extends VerdictBase<'defense'> {
  basis: 'heuristic';
  /** `best` when no strictly safer tier was available; otherwise `mistake` (A16). */
  grade: 'best' | 'mistake';
  chosen: TileStr;
  better?: TileStr[];
  table: DefenseTable;
}

// --- Coached-game decisions (§6.5) -----------------------------------------------------------

export interface MissedWinVerdict extends VerdictBase<'missed-win'> {
  basis: 'exact';
  grade: 'mistake';
  chosen: Action;
  better: Action;
  /** The tile the win was on. */
  table: { tile: TileStr; by: 'tsumo' | 'ron' };
}

export interface YakulessCallVerdict extends VerdictBase<'yakuless-call'> {
  basis: 'heuristic';
  grade: 'mistake';
  chosen: Action;
  better: Action;
  /** The hand after the call, and which yaku plans the coach looked for. */
  table: { hand: string; melds: string; checked: string[]; wasClosed: boolean };
}

export interface DamaTable {
  /** The waits after the discard, with what is left of each. */
  waits: { tile: TileStr; left: number }[];
  /** Yaku a ron would score without riichi; empty for a yakuless hand. */
  yaku: YakuId[];
}

export interface YakulessDamaVerdict extends VerdictBase<'yakuless-dama'> {
  basis: 'exact';
  grade: 'mistake';
  chosen: Action;
  better: Action;
  table: DamaTable;
}

export interface RiichiNoteVerdict extends VerdictBase<'riichi-note'> {
  basis: 'heuristic';
  /** Shown in review, never counted as a mistake. */
  grade: 'note';
  chosen: Action;
  better: Action;
  table: DamaTable;
}

export interface PushFoldRow {
  tile: TileStr;
  shanten: number;
  ukeire: number;
  tier: Tier;
}

export interface DominatedDiscardVerdict extends VerdictBase<'dominated-discard'> {
  /** Exact on dominance: both orders are computed, and one tile beats the other on both. */
  basis: 'exact';
  /** `mistake` when another tile is at least as efficient and strictly safer, else `good`. */
  grade: 'good' | 'mistake';
  chosen: TileStr;
  better?: TileStr[];
  table: PushFoldRow[];
}

export type Verdict =
  | EfficiencyVerdict
  | WaitsVerdict
  | ScoringVerdict
  | DefenseVerdict
  | MissedWinVerdict
  | YakulessCallVerdict
  | YakulessDamaVerdict
  | RiichiNoteVerdict
  | DominatedDiscardVerdict;
