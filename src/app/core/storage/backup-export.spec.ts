import { describe, expect, it } from 'vitest';

import { playCareless } from '@features/game/table/testkit';

import { heldByLog, loggedChoice, sameAnswer } from './backup-export';

/**
 * **[L.11, S09 review]** Export decides from the log alone which decisions Import can grade again,
 * and Import checks a file the same way, without a replay. That is only sound if the log's answer
 * at an index is exactly the one `replayGame` gives: so it is held here against the replay itself,
 * at every index of real games.
 */
describe('a game log’s answers, without a replay', () => {
  it('equal replayGame’s decisions exactly: the same indexes, the same answers', async () => {
    for (const [seed, seat] of [
      ['export-log-1', 0],
      ['export-log-2', 3],
    ] as const) {
      const played = await playCareless(seed, seat, 'tonpuusen');
      const game = { actions: played.actions, humanSeat: seat };
      const fromReplay = new Map(played.log.decisions.map((d) => [d.actionIndex, d.chosen]));
      expect(fromReplay.size).toBeGreaterThan(10);
      for (let index = -1; index <= played.actions.length; index++) {
        const answer = loggedChoice(game, index);
        expect(answer, `${seed} action ${String(index)}`).toEqual(fromReplay.get(index));
        if (answer !== undefined) {
          // Byte for byte, as play stores `chosen`.
          expect(JSON.stringify(answer)).toBe(JSON.stringify(fromReplay.get(index)));
        }
      }
    }
  });

  it('a decision is held by its log only with the same answer at the same index', async () => {
    const played = await playCareless('export-log-1', 0, 'tonpuusen');
    const game = { actions: played.actions, humanSeat: 0 as const };
    const decision = played.log.decisions[3]!;
    expect(heldByLog({ actionIndex: decision.actionIndex, choice: decision.chosen }, game)).toBe(
      true,
    );
    expect(
      heldByLog({ actionIndex: decision.actionIndex, choice: { type: 'kyuushu' } }, game),
    ).toBe(false);
    expect(heldByLog({ actionIndex: 99_999, choice: decision.chosen }, game)).toBe(false);
    // Another seat's game: the same log, no decision of this seat's.
    expect(
      heldByLog(
        { actionIndex: decision.actionIndex, choice: decision.chosen },
        { ...game, humanSeat: 1 },
      ),
    ).toBe(false);
  });

  it('compares answers by content, whatever order their keys were written in', () => {
    expect(sameAnswer({ type: 'discard', tile: '5m' }, { tile: '5m', type: 'discard' })).toBe(true);
    expect(
      sameAnswer({ type: 'pon', tiles: ['5m', '5m'] }, { tiles: ['5m', '5m'], type: 'pon' }),
    ).toBe(true);
    expect(sameAnswer({ type: 'discard', tile: '5m' }, { type: 'discard', tile: '5p' })).toBe(
      false,
    );
    expect(
      sameAnswer({ type: 'discard', tile: '5m' }, { type: 'discard', tile: '5m', riichi: true }),
    ).toBe(false);
    expect(
      sameAnswer({ type: 'chi', tiles: ['3m', '4m'] }, { type: 'chi', tiles: ['4m', '3m'] }),
    ).toBe(false);
  });
});
