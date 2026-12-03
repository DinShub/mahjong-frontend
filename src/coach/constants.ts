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

/**
 * Which self-play positions become drill problems, and at what difficulty (`SPEC.md` §7.2, M3.1).
 * Judgement, like the grading constants: `generator.spec.ts` names the constant a fixture sits on.
 */
export const DRILL_BANDS = {
  efficiency: {
    /** The 14-tile hand's shanten must be in this range (§7.2: "1–3 shanten"). */
    minShanten: 1,
    maxShanten: 3,
    /**
     * Bands from how far the best cut is ahead of the next-best cut that keeps the same shanten,
     * as a share of the best's ukeire: a clear answer is easy, a close one hard.
     */
    easyGap: 0.3,
    hardGap: 0.1,
  },
  waits: {
    /** Hard from this many waits… */
    hardWaits: 3,
    /** …or a run of this many tiles in one suit with no gap in the ranks. */
    hardRun: 5,
    /** In a hard waits session, every third problem is a one-suit hand (M3.2). */
    oneSuitEvery: 3,
  },
  defense: {
    /** Easy when at least this many different tiles are T0 (three safe picks to find). */
    easySafe: 3,
    /** Hard when nothing is T0 and the hand spans at least this many tiers. */
    hardTiers: 3,
  },
  /**
   * An efficiency problem is the first one in its hand at or after a random number of actions,
   * below this, into the hand: the first discards are rarely 1–3 shanten, and the variety is the
   * point.
   */
  efficiencyOffset: 50,
  /** The most problems with the same set of yaku in one generated scoring run (§7.2's variety). */
  scoringSameYaku: 2,
  /** A generated run gives up after this many self-play hands, and returns what it has. */
  maxHands: 400,
} as const;

/** Leitner boxes 1 to 5, and the days until a card in each comes back (`SPEC.md` §7.2, M3.10). */
export const LEITNER_DAYS = [1, 3, 7, 16, 35] as const;
