/**
 * Spaced repetition: a Leitner system with five boxes (`SPEC.md` §7.2, A6b, `TASKS.md` M3.10).
 *
 * A wrong drill answer (and, from M4, a game mistake) makes a card in box 1, due the next day. A
 * right answer to a due card moves it up one box and puts it away for that box's interval (1, 3,
 * 7, 16, 35 days); a wrong one sends it back to box 1. A right answer from box 5 retires it as
 * *mastered*. A card carries its own `Position`, so it outlives the game or problem it came from.
 *
 * Pure: every function takes `now` (ms since the epoch) and returns a new card.
 *
 * **[S05]** A day is a calendar day where the learner is: a card due in one day is due from the
 * start of tomorrow, so one missed at 22:00 is waiting at breakfast ({@link dueAfter}).
 */

import { LEITNER_DAYS } from './constants.js';
import type { DrillSource, DrillType } from './drill.js';
import type { Position } from './position.js';

export const DAY_MS = 86_400_000;

/** The box a card is in. A mastered card keeps the box it left from (5). */
export type LeitnerBox = 1 | 2 | 3 | 4 | 5;

/** Where a card came from. */
export type CardOrigin =
  | { kind: 'drill'; problemId: string; source: DrillSource }
  | { kind: 'curated'; setId: string; itemId: string }
  | { kind: 'game'; gameId: string; actionIndex: number };

export interface CardReview {
  at: number;
  correct: boolean;
  /** The box the card was in when it was answered. */
  box: LeitnerBox;
}

export interface SrsCard {
  id: string;
  drillType: DrillType;
  position: Position;
  origin: CardOrigin;
  box: LeitnerBox;
  dueAt: number;
  createdAt: number;
  mastered: boolean;
  history: CardReview[];
}

/** One card per origin: answering the same problem wrong twice resets its card, not a second one. */
export function cardIdFor(origin: CardOrigin): string {
  switch (origin.kind) {
    case 'drill':
      return `drill:${origin.problemId}`;
    case 'curated':
      return `curated:${origin.setId}:${origin.itemId}`;
    case 'game':
      return `game:${origin.gameId}:${String(origin.actionIndex)}`;
  }
}

/**
 * When a card put away for `days` days comes due: the start of the local day `days` days after
 * `now`'s. "Due tomorrow" then means tomorrow, not 24 hours on. The calendar does the arithmetic,
 * so a daylight-saving change does not move it off midnight.
 */
export function dueAfter(now: number, days: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** Days until a card in `box` is due again. */
export function intervalDays(box: LeitnerBox): number {
  return LEITNER_DAYS[box - 1]!;
}

export interface CardInput {
  drillType: DrillType;
  position: Position;
  origin: CardOrigin;
}

/**
 * A wrong answer outside a review: a new card in box 1, or the existing card for the same origin
 * sent back to box 1. Either way it is due tomorrow.
 */
export function recordMistake(
  existing: SrsCard | undefined,
  input: CardInput,
  now: number,
): SrsCard {
  const card: SrsCard = existing ?? {
    id: cardIdFor(input.origin),
    drillType: input.drillType,
    position: input.position,
    origin: input.origin,
    box: 1,
    dueAt: now,
    createdAt: now,
    mastered: false,
    history: [],
  };
  return {
    ...card,
    box: 1,
    mastered: false,
    dueAt: dueAfter(now, intervalDays(1)),
    history:
      existing === undefined ? [] : [...card.history, { at: now, correct: false, box: card.box }],
  };
}

/** A due card answered: up a box (or mastered from box 5) when right, back to box 1 when wrong. */
export function reviewCard(card: SrsCard, correct: boolean, now: number): SrsCard {
  const history = [...card.history, { at: now, correct, box: card.box }];
  if (!correct) {
    return { ...card, box: 1, mastered: false, dueAt: dueAfter(now, intervalDays(1)), history };
  }
  if (card.box === 5) return { ...card, mastered: true, history };
  const box = (card.box + 1) as LeitnerBox;
  return { ...card, box, dueAt: dueAfter(now, intervalDays(box)), history };
}

export function isDue(card: SrsCard, now: number): boolean {
  return !card.mastered && card.dueAt <= now;
}

/** **[M6.1]** The review boxes, as Progress shows them (`SPEC.md` §7.5). */
export interface BoxCounts {
  /** Cards in box 1 to 5 that are still being learned; a mastered card is not in any. */
  boxes: [number, number, number, number, number];
  mastered: number;
  /** Cards due now: in a box, and their day has come. */
  due: number;
  /** Every card, mastered included. */
  total: number;
}

export function boxCounts(cards: readonly SrsCard[], now: number): BoxCounts {
  const counts: BoxCounts = { boxes: [0, 0, 0, 0, 0], mastered: 0, due: 0, total: cards.length };
  for (const card of cards) {
    if (card.mastered) {
      counts.mastered++;
      continue;
    }
    counts.boxes[card.box - 1] = counts.boxes[card.box - 1]! + 1;
    if (isDue(card, now)) counts.due++;
  }
  return counts;
}

/** Due cards, oldest due first, so a short session takes the ones that have waited longest. */
export function dueCards(cards: readonly SrsCard[], now: number): SrsCard[] {
  return cards
    .filter((card) => isDue(card, now))
    .sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt);
}
