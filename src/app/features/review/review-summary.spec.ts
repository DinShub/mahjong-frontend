import { describe, expect, it } from 'vitest';

import type { Verdict } from '@coach/verdict.js';
import type { Action } from '@contracts/actions';

import type { DecisionRecord } from '@core/storage/schema';

import type { GameLog } from '@features/game/table/game-log';

import { cursorBefore, handLabel, handOf, moveLabel, summarize, timeline } from './review-summary';

/**
 * The review's numbers (M4.7, `SPEC.md` §7.4): what it counts, from a log and its decisions. The
 * logs here are hand-built — the replay that produces a real one is `game-log.spec.ts`'s — so each
 * test says exactly which events and grades it is about.
 */

const HUMAN = 0;

function verdict(kind: Verdict['kind'], grade: Verdict['grade'], better?: string[]): Verdict {
  return {
    kind,
    grade,
    basis: 'exact',
    reasons: [],
    chosen: '1m',
    better,
    table: [],
  } as unknown as Verdict;
}

function record(actionIndex: number, choice: Action, verdicts: Verdict[]): DecisionRecord {
  return {
    id: `g:${String(actionIndex)}`,
    gameId: 'g',
    actionIndex,
    kind: choice.type,
    choice,
    verdicts,
    verdict: verdicts[0] ?? null,
    at: 0,
  };
}

const cut = (tile: string): Action => ({ type: 'discard', tile }) as Action;

/**
 * Two hands. Hand one: events 0–9; the human's actions 0–2 come before events 2, 5 and 8, and the
 * hand ends in a ron off the human (event 9). Hand two: events 10–14, a tsumo by seat 2.
 */
function log(winners: { seat: number; from: number }[] = [{ seat: 1, from: HUMAN }]): GameLog {
  const events = Array.from({ length: 15 }, (_, index) => ({ t: 'draw', index }));
  events[9] = { t: 'agari', winners, scores: [], scoreDeltas: [] } as never;
  events[14] = {
    t: 'agari',
    winners: [{ seat: 2, from: 2 }],
    scores: [],
    scoreDeltas: [],
  } as never;
  return {
    gameId: 'g',
    seed: 's',
    config: {} as GameLog['config'],
    players: [],
    humanSeat: HUMAN,
    events: events as unknown as GameLog['events'],
    hands: [
      {
        index: 0,
        round: 0,
        kyoku: 1,
        honba: 0,
        dealer: 0,
        result: 'ron',
        startEvent: 0,
        endEvent: 9,
      },
      {
        index: 1,
        round: 1,
        kyoku: 2,
        honba: 1,
        dealer: 1,
        result: 'tsumo',
        startEvent: 10,
        endEvent: 14,
      },
    ],
    eventsBefore: [2, 5, 8, 12],
    decisions: [],
    placements: null,
  };
}

describe('review summary (M4.7)', () => {
  it('counts graded decisions and each grade, from the decision’s own (first) verdict', () => {
    const summary = summarize(log(), [
      record(0, cut('1m'), [verdict('efficiency', 'best')]),
      record(1, cut('2m'), [verdict('efficiency', 'mistake'), verdict('defense', 'best')]),
      record(2, { type: 'pass' } as Action, []),
    ]);
    expect(summary.decisions).toBe(3);
    expect(summary.graded).toBe(2);
    expect(summary.counts).toEqual({ best: 1, mistake: 1 });
  });

  it('counts a riichi note under a grade as a note too: it is shown, so it is counted (S2)', () => {
    const summary = summarize(log(), [
      record(0, cut('1m'), [verdict('efficiency', 'best'), verdict('riichi-note', 'note')]),
      record(1, cut('2m'), [verdict('riichi-note', 'note')]),
    ]);
    expect(summary.graded).toBe(2);
    expect(summary.counts).toEqual({ best: 1, note: 2 });
  });

  it('gives efficiency accuracy over every efficiency verdict, and null with none', () => {
    const summary = summarize(log(), [
      record(0, cut('1m'), [verdict('efficiency', 'best')]),
      record(1, cut('2m'), [verdict('efficiency', 'good')]),
      record(2, cut('3m'), [verdict('efficiency', 'inaccuracy')]),
      record(3, cut('4m'), [verdict('efficiency', 'mistake')]),
    ]);
    expect(summary.efficiencyCount).toBe(4);
    expect(summary.efficiencyAccuracy).toBe(0.5);
    expect(summarize(log(), []).efficiencyAccuracy).toBeNull();
  });

  it('counts a missed win wherever it is among a decision’s verdicts', () => {
    const summary = summarize(log(), [
      record(1, { type: 'pass' } as Action, [verdict('missed-win', 'mistake')]),
    ]);
    expect(summary.missedWins).toBe(1);
  });

  it('counts a ron off your discard as a deal-in, avoidable when that discard was a defense mistake', () => {
    const avoidable = summarize(log(), [
      record(0, cut('1m'), [verdict('efficiency', 'best')]),
      // The last discard before the ron (event 9) is action 2, at event 8.
      record(2, cut('5p'), [verdict('efficiency', 'best'), verdict('defense', 'mistake')]),
    ]);
    expect(avoidable.dealIns).toBe(1);
    expect(avoidable.avoidableDealIns).toBe(1);

    const unavoidable = summarize(log(), [
      record(0, cut('1m'), [verdict('defense', 'mistake')]),
      record(2, cut('5p'), [verdict('defense', 'best')]),
    ]);
    expect(unavoidable.dealIns).toBe(1);
    expect(unavoidable.avoidableDealIns).toBe(0);
  });

  it('skips a pass between the discard and the ron when finding the tile that dealt in', () => {
    const summary = summarize(log(), [
      record(1, cut('5p'), [verdict('defense', 'mistake')]),
      record(2, { type: 'pass' } as Action, []),
    ]);
    expect(summary.avoidableDealIns).toBe(1);
  });

  it('does not count your own tsumo, or a ron off someone else, as a deal-in', () => {
    expect(summarize(log([{ seat: HUMAN, from: 3 }]), []).dealIns).toBe(0);
    expect(summarize(log([{ seat: 1, from: 3 }]), []).dealIns).toBe(0);
    expect(summarize(log([{ seat: HUMAN, from: HUMAN }]), []).dealIns).toBe(0);
  });

  it('counts a double ron off you once', () => {
    const double = log([
      { seat: 1, from: HUMAN },
      { seat: 2, from: HUMAN },
    ]);
    expect(summarize(double, []).dealIns).toBe(1);
  });

  it('has no deal-ins for a game with no human seat', () => {
    expect(summarize({ ...log(), humanSeat: null }, []).dealIns).toBe(0);
  });
});

describe('review timeline (M4.7)', () => {
  it('labels each decision with its hand, its move and its grade, and marks only faults', () => {
    const entries = timeline(log(), [
      record(0, cut('1m'), [verdict('efficiency', 'best')]),
      record(1, { type: 'discard', tile: '7z', riichi: true } as Action, [
        verdict('efficiency', 'inaccuracy'),
      ]),
      record(2, { type: 'pon' } as Action, [verdict('riichi-note', 'note')]),
      record(3, { type: 'pass' } as Action, []),
    ]);
    expect(entries.map((entry) => [entry.hand, entry.move, entry.grade, entry.fault])).toEqual([
      ['East 1', 'cut 1m', 'best', false],
      ['East 1', 'riichi on 7z', 'inaccuracy', true],
      ['East 1', 'pon', 'note', false],
      ['South 2-1', 'pass', null, false],
    ]);
  });

  it('names a hand by its wind, its number and its honba', () => {
    expect(handLabel({ round: 0, kyoku: 3, honba: 0 })).toBe('East 3');
    expect(handLabel({ round: 1, kyoku: 1, honba: 2 })).toBe('South 1-2');
  });

  it('names the moves', () => {
    expect(moveLabel({ type: 'ankan', kind: 4 } as Action)).toBe('kan 5m');
    expect(moveLabel({ type: 'shouminkan', tile: '3p' } as Action)).toBe('kan 3p');
    expect(moveLabel({ type: 'kyuushu' } as Action)).toBe('nine-terminal draw');
    expect(moveLabel({ type: 'ron' } as Action)).toBe('ron');
  });

  it('finds the hand an action was in, and the replay cursor just before it', () => {
    const game = log();
    expect(handOf(game, 0)?.index).toBe(0);
    expect(handOf(game, 3)?.index).toBe(1);
    // Every event before action 1 (events 0–4): the cursor is the last of them.
    expect(cursorBefore(game, 1)).toBe(4);
    expect(cursorBefore(game, 99)).toBe(0);
  });
});
