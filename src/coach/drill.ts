/**
 * Drills: the four question types, difficulty, and the problem ID that rebuilds a problem.
 *
 * Spec: `SPEC.md` §7.2, A6, A7. A drill problem is a `Position` and a question type; the answer is
 * never stored with it (A6c) — the analyzers compute it whenever it is needed.
 *
 * A generated problem's ID is `seed:actionIndex:seat:type` (§7.2): the self-play game's seed, how
 * many actions that game had applied when the position was taken, the seat whose view it is, and
 * the question. Replaying the seed reaches the same state at the same count, so the ID alone
 * rebuilds the position (AC-D3). The one-suit waits hands of M3.2 are not from self-play; their ID
 * is `onesuit:seed:waits`, and the seed alone rebuilds them.
 */

import { isSeat } from '@contracts/actions.js';
import type { Seat } from '@contracts/actions.js';

import type { Position } from './position.js';

export const DRILL_TYPES = ['efficiency', 'waits', 'scoring', 'defense'] as const;
export type DrillType = (typeof DRILL_TYPES)[number];

export const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** Where a session's problems come from (§7.2). */
export const DRILL_SOURCES = ['generated', 'mistakes', 'curated'] as const;
export type DrillSource = (typeof DRILL_SOURCES)[number];

export function isDrillType(value: unknown): value is DrillType {
  return typeof value === 'string' && (DRILL_TYPES as readonly string[]).includes(value);
}

export function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && (DIFFICULTIES as readonly string[]).includes(value);
}

export function isDrillSource(value: unknown): value is DrillSource {
  return typeof value === 'string' && (DRILL_SOURCES as readonly string[]).includes(value);
}

/** What a learner is asked: a type and a position. A scoring position carries its `win`. */
export interface DrillQuestion {
  type: DrillType;
  position: Position;
}

/** A generated problem: the question, its ID and the band it fell in. */
export interface Problem extends DrillQuestion {
  id: string;
  difficulty: Difficulty;
}

export type ProblemRef =
  | { kind: 'selfplay'; seed: string; actionIndex: number; seat: Seat; type: DrillType }
  | { kind: 'one-suit'; seed: string; type: 'waits' };

const ONE_SUIT = 'onesuit';

export function formatProblemId(ref: ProblemRef): string {
  if (ref.kind === 'one-suit') return `${ONE_SUIT}:${ref.seed}:waits`;
  return `${ref.seed}:${String(ref.actionIndex)}:${String(ref.seat)}:${ref.type}`;
}

/**
 * The inverse of {@link formatProblemId}. Read from the right, so a seed may itself hold a colon.
 * Throws a `SyntaxError` for anything that is not a problem ID — and the numbers must be written
 * the way {@link formatProblemId} writes them (`1`, not `+1`, `01` or `1.0`), so one position has
 * one ID, and so one SRS card (S05 review).
 */
export function parseProblemId(id: string): ProblemRef {
  const parts = id.split(':');
  if (parts[0] === ONE_SUIT && parts.length >= 3 && parts.at(-1) === 'waits') {
    const seed = parts.slice(1, -1).join(':');
    if (seed !== '') return { kind: 'one-suit', seed, type: 'waits' };
  }
  if (parts.length >= 4) {
    const type = parts.at(-1);
    const seatText = parts.at(-2) ?? '';
    const seat = Number(seatText);
    const actionText = parts.at(-3) ?? '';
    const actionIndex = Number(actionText);
    const seed = parts.slice(0, -3).join(':');
    if (
      isDrillType(type) &&
      /^[0-3]$/.test(seatText) &&
      isSeat(seat) &&
      /^(0|[1-9]\d*)$/.test(actionText) &&
      Number.isSafeInteger(actionIndex) &&
      seed !== '' &&
      seed !== ONE_SUIT
    ) {
      return { kind: 'selfplay', seed, actionIndex, seat, type };
    }
  }
  throw new SyntaxError(`Not a problem ID: '${id}'`);
}
