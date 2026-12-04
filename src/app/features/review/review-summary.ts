/**
 * What a review says about a game (`SPEC.md` §7.4, M4.7): the summary and the timeline, from the
 * replayed log and the decision records. No Angular, so it is tested on its own.
 */

import { isFault } from '@coach/verdict.js';
import type { Grade, Verdict } from '@coach/verdict.js';
import type { Action } from '@contracts/actions';
import { kindToStr } from '@contracts/tiles';

import type { DecisionRecord } from '@core/storage/schema';

import type { GameLog, GameLogHand } from '@features/game/table/game-log';

/** Grades in the order the summary lists them, worst first. */
export const GRADE_ORDER: readonly Grade[] = [
  'mistake',
  'wrong',
  'inaccuracy',
  'good',
  'best',
  'correct',
  'note',
];

export interface ReviewSummary {
  /** Decisions the coach graded (it does not grade a pass with no win on offer, a kan, …). */
  graded: number;
  /** Decisions in all, graded or not. */
  decisions: number;
  /** Each grade's count, over the decisions' own grades (their first verdict). */
  counts: Partial<Record<Grade, number>>;
  /** Efficiency verdicts graded best or good, of all efficiency verdicts; `null` with none. */
  efficiencyAccuracy: number | null;
  efficiencyCount: number;
  /** Hands you dealt into: a ron off your discard (or your kan, robbed). */
  dealIns: number;
  /** …of which a strictly safer tier was available and you were two or more from tenpai. */
  avoidableDealIns: number;
  /** Wins on offer that were turned down. */
  missedWins: number;
}

export interface TimelineEntry {
  record: DecisionRecord;
  /** The decision's grade, or `null` when the coach does not grade it. */
  grade: Grade | null;
  /** The hand it was in: `East 2`, `South 1-1`. */
  hand: string;
  /** What was chosen, in a few words: `cut 3m`, `riichi on 7z`, `pon`. */
  move: string;
  /** Whether *mistakes only* keeps it (AC-R2): a fault, and nothing else. */
  fault: boolean;
}

const WINDS = ['East', 'South', 'West', 'North'];

export function handLabel(hand: Pick<GameLogHand, 'round' | 'kyoku' | 'honba'>): string {
  const honba = hand.honba > 0 ? `-${String(hand.honba)}` : '';
  return `${WINDS[hand.round] ?? 'East'} ${String(hand.kyoku)}${honba}`;
}

export function moveLabel(action: Action): string {
  switch (action.type) {
    case 'discard':
      return action.riichi === true ? `riichi on ${action.tile}` : `cut ${action.tile}`;
    case 'ankan':
      return `kan ${kindToStr(action.kind)}`;
    case 'shouminkan':
      return `kan ${action.tile}`;
    case 'kyuushu':
      return 'nine-terminal draw';
    default:
      return action.type;
  }
}

/** The hand a logged action was played in. */
export function handOf(log: GameLog, actionIndex: number): GameLogHand | null {
  const at = log.eventsBefore[actionIndex] ?? 0;
  return [...log.hands].reverse().find((hand) => hand.startEvent <= at) ?? log.hands[0] ?? null;
}

/** The board just before a decision: the replay cursor that shows every event before it. */
export function cursorBefore(log: GameLog, actionIndex: number): number {
  return Math.max(0, (log.eventsBefore[actionIndex] ?? 1) - 1);
}

export function timeline(log: GameLog, decisions: readonly DecisionRecord[]): TimelineEntry[] {
  return decisions.map((record) => {
    const grade = record.verdict?.grade ?? null;
    const hand = handOf(log, record.actionIndex);
    return {
      record,
      grade,
      hand: hand === null ? '' : handLabel(hand),
      move: moveLabel(record.choice),
      fault: grade !== null && isFault(grade),
    };
  });
}

export function summarize(log: GameLog, decisions: readonly DecisionRecord[]): ReviewSummary {
  const counts: Partial<Record<Grade, number>> = {};
  let graded = 0;
  let efficiencyCount = 0;
  let efficiencyGood = 0;
  let missedWins = 0;
  for (const decision of decisions) {
    const grade = decision.verdict?.grade;
    if (grade !== undefined) {
      graded++;
      counts[grade] = (counts[grade] ?? 0) + 1;
    }
    for (const [index, verdict] of decision.verdicts.entries()) {
      // A note under a grade is still a note the learner should see counted (§6.5).
      if (index > 0 && verdict.grade === 'note') counts.note = (counts.note ?? 0) + 1;
      if (verdict.kind === 'efficiency') {
        efficiencyCount++;
        if (verdict.grade === 'best' || verdict.grade === 'good') efficiencyGood++;
      }
      if (verdict.kind === 'missed-win') missedWins++;
    }
  }

  const { dealIns, avoidable } = dealInsOf(log, decisions);
  return {
    graded,
    decisions: decisions.length,
    counts,
    efficiencyAccuracy: efficiencyCount === 0 ? null : efficiencyGood / efficiencyCount,
    efficiencyCount,
    dealIns,
    avoidableDealIns: avoidable,
    missedWins,
  };
}

/**
 * Every ron off the human, and whether it was avoidable: §7.4 says *a strictly safer tier was
 * available and you were ≥ 2-shanten*, which is exactly a `defense` verdict graded `mistake` on the
 * tile that dealt in (`coach/defense.ts`, A16). The tile that dealt in is the human's last discard
 * (or kan) before the win.
 */
function dealInsOf(
  log: GameLog,
  decisions: readonly DecisionRecord[],
): { dealIns: number; avoidable: number } {
  const human = log.humanSeat;
  if (human === null) return { dealIns: 0, avoidable: 0 };
  const byIndex = new Map(decisions.map((decision) => [decision.actionIndex, decision]));
  let dealIns = 0;
  let avoidable = 0;
  for (const [eventIndex, event] of log.events.entries()) {
    if (event.t !== 'agari') continue;
    if (!event.winners.some((winner) => winner.from === human && winner.seat !== human)) continue;
    dealIns++;
    const culprit = lastDecisionBefore(log, byIndex, eventIndex);
    if (culprit?.verdicts.some((verdict) => isAvoidableDefense(verdict)) === true) avoidable++;
  }
  return { dealIns, avoidable };
}

function isAvoidableDefense(verdict: Verdict): boolean {
  return verdict.kind === 'defense' && verdict.grade === 'mistake';
}

function lastDecisionBefore(
  log: GameLog,
  byIndex: ReadonlyMap<number, DecisionRecord>,
  eventIndex: number,
): DecisionRecord | null {
  for (let index = log.eventsBefore.length - 1; index >= 0; index--) {
    if ((log.eventsBefore[index] ?? 0) >= eventIndex) continue;
    const decision = byIndex.get(index);
    if (decision === undefined) continue;
    const type = decision.choice.type;
    // Anything else the human did in between (a pass, a call) is not what dealt in; keep looking.
    if (type === 'discard' || type === 'ankan' || type === 'shouminkan') return decision;
  }
  return null;
}
