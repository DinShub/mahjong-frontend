/**
 * Every tunable number the coach grades with, in one place (`TASKS.md` M2.3).
 *
 * These are the initial values from `SPEC.md` §6. They are judgement, not rules: change them here
 * and every verdict, template and test follows. The fixtures in `*.spec.ts` that sit on a boundary
 * say which constant they exercise, so a change shows up as a named failure rather than a mystery.
 */

/**
 * Efficiency grades (`SPEC.md` §6.1). Let `best` be the top ukeire among discards that keep the
 * minimum shanten, and `u` the learner's:
 *
 * - **best**: keeps minimum shanten and `u = best`
 * - **good**: keeps minimum shanten and (`u ≥ goodRatio × best` or `best − u ≤ goodGap`)
 * - **inaccuracy**: keeps minimum shanten and `u ≥ inaccuracyRatio × best`
 * - **mistake**: anything else, including any discard that raises shanten
 */
export const EFFICIENCY_GRADING = {
  goodRatio: 0.85,
  goodGap: 2,
  inaccuracyRatio: 0.6,
} as const;

/**
 * Coached-game discards with an opponent in riichi (`SPEC.md` §6.5): at this shanten or worse the
 * hand is too far from winning to push, so the discard is graded as defense. Closer than this, it
 * is a push/fold call, and only a dominated discard is flagged.
 */
export const DEFENSE_FROM_SHANTEN = 2;
