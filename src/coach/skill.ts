/**
 * The skill snapshot: accuracy per drill type over the most recent answers (`SPEC.md` §7.1,
 * AC-H1; `TASKS.md` M3.11). Home shows the last 50; Progress (M6) adds the last 200.
 */

import { DRILL_TYPES } from './drill.js';
import type { DrillType } from './drill.js';

/** What the snapshot needs of a stored attempt. */
export interface AnsweredDrill {
  drillType: DrillType;
  correct: boolean;
  at: number;
}

export interface SkillLine {
  type: DrillType;
  /** Answers counted: at most the window. */
  answered: number;
  correct: number;
  /** `correct / answered`, or `null` with nothing answered yet. */
  accuracy: number | null;
}

/** Home's window (§7.1: "accuracy per drill type over the last 50 answers"). */
export const SNAPSHOT_WINDOW = 50;

/** One line per drill type, in the usual order, each over its own most recent `window` answers. */
export function skillSnapshot(
  attempts: readonly AnsweredDrill[],
  window: number = SNAPSHOT_WINDOW,
): SkillLine[] {
  return DRILL_TYPES.map((type) => {
    const recent = attempts
      .filter((attempt) => attempt.drillType === type)
      .sort((a, b) => b.at - a.at)
      .slice(0, window);
    const correct = recent.filter((attempt) => attempt.correct).length;
    return {
      type,
      answered: recent.length,
      correct,
      accuracy: recent.length === 0 ? null : correct / recent.length,
    };
  });
}
