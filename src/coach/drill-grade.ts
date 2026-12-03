/**
 * Grading a drill answer: the question's analyzer, then its grader (`SPEC.md` §6, §7.2).
 *
 * Every drill is graded by the same code that grades a coached game — `efficiency.ts`,
 * `waits.ts`, `scoring.ts`, `defense.ts` — from the view a `Position` rebuilds (A15). Nothing here
 * decides what is right; it only says which grades count as a right answer:
 *
 * - **efficiency**: `best` or `good`. An `inaccuracy` or `mistake` is wrong, and makes a card.
 * - **waits**: exactly the winning faces, or *not tenpai* when there are none.
 * - **scoring**: the points (§6.3); the other parts are graded and shown, but do not decide it.
 * - **defense**: three picks in order, each one from the safest tier still in the hand (A16:
 *   "a pick is correct when no strictly safer tier was available"). All three must be.
 */

import { isFault } from './verdict.js';
import type {
  DefenseTable,
  DefenseVerdict,
  ScoringAnswer,
  Verdict,
  WaitsAnswer,
} from './verdict.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { analyzeDefense, defenseRowFor, gradeDefense } from './defense.js';
import type { DrillQuestion, DrillType } from './drill.js';
import { analyzeEfficiency, gradeEfficiency } from './efficiency.js';
import { positionToView } from './position.js';
import { analyzeScoring, gradeScoring, scoringAnswerOf } from './scoring.js';
import { analyzeWaits, gradeWaits, waitsAnswerOf } from './waits.js';

/** A defense drill asks for this many picks, safest first (§7.2). */
export const DEFENSE_PICKS = 3;

export type DrillAnswer =
  | { type: 'efficiency'; tile: TileStr }
  | { type: 'waits'; answer: WaitsAnswer }
  | { type: 'scoring'; answer: ScoringAnswer }
  | { type: 'defense'; picks: TileStr[] };

export interface DrillResult {
  type: DrillType;
  correct: boolean;
  /**
   * The verdict the coach speaks about. For defense, the first pick that was not from the safest
   * tier left, or the first pick when all three were.
   */
  verdict: Verdict;
  /** Defense only: one verdict per pick, in order, each against the tiles not yet picked. */
  picks?: DefenseVerdict[];
}

/** The view a question's analyzer takes. */
export function questionView(question: DrillQuestion): PlayerView {
  return positionToView(question.position);
}

/**
 * Grade each of the picks against the tiles not picked before it. Picks are exact tiles (a red
 * five is its own row) and must be different, one per row.
 */
export function gradeDefensePicks(
  table: DefenseTable,
  picks: readonly TileStr[],
): DefenseVerdict[] {
  if (picks.length !== DEFENSE_PICKS) {
    throw new RangeError(
      `A defense answer is ${String(DEFENSE_PICKS)} picks, got ${String(picks.length)}`,
    );
  }
  let rows = table.rows;
  return picks.map((pick) => {
    const remaining: DefenseTable = { threats: table.threats, rows };
    if (!rows.some((row) => row.tile === pick)) {
      throw new RangeError(`${pick} is not a tile left to pick`);
    }
    const verdict = gradeDefense(remaining, pick);
    const row = defenseRowFor(remaining, pick);
    rows = rows.filter((r) => r !== row);
    // The full map is what the card shows; the grade is the one against what was left.
    return { ...verdict, table };
  });
}

function needType<T extends DrillAnswer['type']>(
  question: DrillQuestion,
  answer: DrillAnswer,
  type: T,
): asserts answer is Extract<DrillAnswer, { type: T }> {
  if (question.type !== type || answer.type !== type) {
    throw new RangeError(`A ${question.type} question cannot take a ${answer.type} answer`);
  }
}

/** Grade one answer to one question. Throws when the answer does not fit the question. */
export function gradeDrill(question: DrillQuestion, answer: DrillAnswer): DrillResult {
  const view = questionView(question);
  switch (question.type) {
    case 'efficiency': {
      needType(question, answer, 'efficiency');
      const verdict = gradeEfficiency(analyzeEfficiency(view), answer.tile);
      return { type: 'efficiency', correct: !isFault(verdict.grade), verdict };
    }
    case 'waits': {
      needType(question, answer, 'waits');
      const verdict = gradeWaits(analyzeWaits(view), answer.answer);
      return { type: 'waits', correct: verdict.grade === 'correct', verdict };
    }
    case 'scoring': {
      needType(question, answer, 'scoring');
      const win = question.position.win;
      if (win === undefined) throw new RangeError('A scoring question needs its win');
      const verdict = gradeScoring(analyzeScoring(view, win), answer.answer);
      return { type: 'scoring', correct: verdict.grade === 'correct', verdict };
    }
    case 'defense': {
      needType(question, answer, 'defense');
      const picks = gradeDefensePicks(analyzeDefense(view), answer.picks);
      const correct = picks.every((pick) => pick.grade === 'best');
      const verdict = picks.find((pick) => pick.grade !== 'best') ?? picks[0]!;
      return { type: 'defense', correct, verdict, picks };
    }
  }
}

/**
 * The answer the engine gives to a question: the best cut, the waits, the full score, the three
 * safest tiles. Used to prove a question has a verdict (AC-D6) and by the tests; never shown
 * before the learner answers.
 */
export function modelAnswer(question: DrillQuestion): DrillAnswer {
  const view = questionView(question);
  switch (question.type) {
    case 'efficiency':
      return { type: 'efficiency', tile: analyzeEfficiency(view).bestTiles[0]! };
    case 'waits':
      return { type: 'waits', answer: waitsAnswerOf(analyzeWaits(view)) };
    case 'scoring': {
      const win = question.position.win;
      if (win === undefined) throw new RangeError('A scoring question needs its win');
      return { type: 'scoring', answer: scoringAnswerOf(analyzeScoring(view, win)) };
    }
    case 'defense':
      // Rows are safest first, so the first three are each the safest of what is left.
      return {
        type: 'defense',
        picks: analyzeDefense(view)
          .rows.slice(0, DEFENSE_PICKS)
          .map((row) => row.tile),
      };
  }
}

/** Whether a question can be asked at all: its analyzer runs on its position. */
export function questionProblems(question: DrillQuestion): string[] {
  try {
    const result = gradeDrill(question, modelAnswer(question));
    return result.correct ? [] : ['the engine’s own answer was not graded correct'];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}
