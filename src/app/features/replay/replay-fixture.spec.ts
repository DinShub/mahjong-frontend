import { describe, expect, it } from 'vitest';

import type { Placement } from '@contracts/actions';

import { loadReplayFixture } from '@features/game/state/fixtures';

import type { ReplaySource } from './replay.store';

/**
 * The published replay, end to end.
 *
 * `test-fixtures/replay.json` is a complete game the **engine** played, built and drift-checked by
 * `test/fixtures/wire-fixtures.test.ts` (the backend emitted it until 2026-11).
 *
 * The log is a whole game, unredacted, and its hands index real slices of its events. (A second
 * check, *the client derives the same wall*, went with the seed verifier in S02: `SPEC.md` §3 drops
 * seed verification along with the server.)
 */
describe('the published replay fixture', () => {
  const log = loadReplayFixture() as ReplaySource & { placements: Placement[] };

  it('is a whole game: events, hands, four players and their placings', () => {
    expect(log.events.length).toBeGreaterThan(100);
    expect(log.hands.length).toBeGreaterThan(0);
    expect(log.players).toHaveLength(4);
    expect(log.placements.map((placement) => placement.place).sort()).toEqual([1, 2, 3, 4]);
  });

  it('is unredacted, which is what makes all-revealed possible', () => {
    const start = log.events.find((event) => event.t === 'hand-start');
    expect(start).toBeDefined();
    // Every seat's opening hand is present. A projected log has `null` in three of the four.
    expect(start?.t === 'hand-start' ? start.hands.map((hand) => hand?.length) : []).toEqual([
      13, 13, 13, 13,
    ]);
  });

  it('indexes each hand onto a real slice of the event array', () => {
    for (const hand of log.hands) {
      expect(hand.endEvent).toBeGreaterThan(hand.startEvent);
      expect(log.events[hand.startEvent]?.t).toBe('hand-start');
      expect(hand.endEvent).toBeLessThanOrEqual(log.events.length);
    }
    // Contiguous: no event belongs to no hand.
    for (const [index, hand] of log.hands.slice(1).entries()) {
      expect(hand.startEvent).toBe(log.hands[index]!.endEvent);
    }
  });
});
