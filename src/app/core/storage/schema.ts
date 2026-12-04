/**
 * The IndexedDB database `mahjong-trainer`: its stores, its records, and its migrations.
 *
 * Spec: `SPEC.md` §5.4 (data model, schema v1), A20 (storage loss).
 *
 * **One migration per version, and nothing else ever changes the schema.** `MIGRATIONS[n]`
 * upgrades a database from version `n` to version `n + 1`, inside IndexedDB's own
 * `onupgradeneeded` transaction, so an upgrade is all-or-nothing: a browser that dies halfway
 * through comes back at the old version with the old data. Opening at version `MIGRATIONS.length`
 * runs every migration the database has not seen yet, in order, so a database three versions
 * behind is walked up one step at a time exactly as one that was upgraded at every release.
 *
 * Each migration gets a test that builds a fixture database at the version before it and upgrades
 * it (`database.spec.ts`).
 */

import type { DrillSource, DrillType } from '@coach/drill.js';
import type { DrillAnswer } from '@coach/drill-grade.js';
import type { Position } from '@coach/position.js';
import type { SrsCard } from '@coach/srs.js';
import type { Verdict } from '@coach/verdict.js';
import type { Action, BotLevel, GameLength, Placement, Seat } from '@contracts/actions';

import type { EngineAction } from '@engine/index';

export const DB_NAME = 'mahjong-trainer';

export type StoreName =
  'games' | 'decisions' | 'attempts' | 'srsCards' | 'curatedProgress' | 'meta';

export const STORE_NAMES: readonly StoreName[] = [
  'games',
  'decisions',
  'attempts',
  'srsCards',
  'curatedProgress',
  'meta',
];

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** One applied engine action — the unit of a game's log. `LocalTable` produces these. */
export interface StoredAction {
  seat: Seat;
  action: EngineAction;
}

/** `SPEC.md` A11: silent until review by default. */
export type CoachMode = 'silent' | 'hint-on-request' | 'flag-live';

export type GameStatus = 'in_progress' | 'finished' | 'abandoned';

/**
 * A coached game: its config, its seed and its action list (`SPEC.md` §5.3, event-sourced).
 *
 * Nothing derived is stored. The board, the events and every position a review or a drill needs
 * are rebuilt by replaying `actions` through the engine from `seed`, which is the one thing that is
 * already held to the conformance gate.
 */
export interface GameRecord {
  id: string;
  seed: string;
  config: {
    length: GameLength;
    botLevel: BotLevel;
    coachMode: CoachMode;
    fastBots: boolean;
  };
  /** Which seat the human sat in. */
  humanSeat: Seat;
  status: GameStatus;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
  actions: StoredAction[];
  /** Take-backs used (M4.4). A game with any is a `practice` game. */
  takebacks: number;
  result?: { placements: Placement[] };
}

/**
 * One human decision in a game, with its verdicts (M4.2). The position is rebuilt by replay.
 *
 * **[S06]** Typed. v1 declared `kind`, `choice` and `verdict` loosely and nothing wrote one, so the
 * typed shape is additive and needs no migration. `verdicts` is what `analyzeDecision` returned,
 * worst first, and **an empty list is a decision the coach does not grade** (a pass with no win on
 * offer, a kan, a forced discard: `SPEC.md` §4.4) — recorded as such, so "every decision has a
 * verdict" (AC-G3) means every decision has a record that says what the coach made of it.
 */
export interface DecisionRecord {
  /** `${gameId}:${actionIndex}`: one per decision, so a re-grade overwrites rather than adds. */
  id: string;
  gameId: string;
  /** Where the answer sits in the game's action list. */
  actionIndex: number;
  /** The kind of answer: `discard`, `pon`, `pass`, … */
  kind: Action['type'];
  choice: Action;
  /** Worst grade first; empty when the coach does not grade this kind of decision. */
  verdicts: Verdict[];
  /** The decision's grade: the first verdict, or `null` when there is none. */
  verdict: Verdict | null;
  /** **[M4.3]** Asked for a hint before deciding, and what it said (`null`: no opinion). */
  hint?: Action | null;
  /** **[M4.5]** The card the mistake made or sent back to box 1. */
  cardId?: string;
  at: number;
}

export function decisionId(gameId: string, actionIndex: number): string {
  return `${gameId}:${String(actionIndex)}`;
}

/**
 * One drill answer (M3.11): what was asked, what the learner answered, and what the coach said.
 *
 * **[S05]** Typed, and `correct` added: the home snapshot reads accuracy straight off it rather than
 * re-deriving it from each kind of verdict. Additive to v1's loose shape, so no migration.
 */
export interface AttemptRecord {
  id: string;
  drillType: DrillType;
  source: DrillSource;
  /**
   * What names the question: the problem ID for a generated problem, the card's id for a review
   * from *My mistakes*, `curated:<set>:<item>` for a curated one.
   */
  problemId: string;
  position: Position;
  answer: DrillAnswer;
  verdict: Verdict;
  correct: boolean;
  at: number;
}

/** A spaced-repetition card (M3.10). It carries its own position, so deleting a game never breaks it. */
export type SrsCardRecord = SrsCard;

/** Best result per curated item (M3.9): once right, it stays right. */
export interface CuratedProgressRecord {
  setId: string;
  itemId: string;
  best: { correct: boolean; at: number };
}

export interface MetaRecord {
  key: string;
  value: unknown;
}

export interface StoreRecords {
  games: GameRecord;
  decisions: DecisionRecord;
  attempts: AttemptRecord;
  srsCards: SrsCardRecord;
  curatedProgress: CuratedProgressRecord;
  meta: MetaRecord;
}

// ---------------------------------------------------------------------------
// Migrations
// ---------------------------------------------------------------------------

/**
 * One schema step. Runs inside the version-change transaction: create and delete stores on `db`,
 * read and rewrite records through `transaction`. Never async — IndexedDB commits a transaction
 * the moment it has no pending requests, and an `await` on anything else ends it early.
 */
export type Migration = (db: IDBDatabase, transaction: IDBTransaction) => void;

/** v0 → v1: the six stores of `SPEC.md` §5.4. */
const toV1: Migration = (db, transaction) => {
  const games = db.createObjectStore('games', { keyPath: 'id' });
  games.createIndex('status', 'status');
  games.createIndex('createdAt', 'createdAt');

  const decisions = db.createObjectStore('decisions', { keyPath: 'id' });
  decisions.createIndex('gameId', 'gameId');

  const attempts = db.createObjectStore('attempts', { keyPath: 'id' });
  attempts.createIndex('at', 'at');

  const cards = db.createObjectStore('srsCards', { keyPath: 'id' });
  cards.createIndex('dueAt', 'dueAt');

  db.createObjectStore('curatedProgress', { keyPath: ['setId', 'itemId'] });
  db.createObjectStore('meta', { keyPath: 'key' });

  transaction.objectStore('meta').put({ key: 'createdAt', value: Date.now() } satisfies MetaRecord);
};

/** Index `n` upgrades version `n` to `n + 1`. Append only; never edit a shipped entry. */
export const MIGRATIONS: readonly Migration[] = [toV1];

/** The version this build opens the database at. */
export const DB_VERSION = MIGRATIONS.length;
