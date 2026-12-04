import type { Action, GameEvent, Seat } from '@contracts/actions';
import type { Prompt } from '@contracts/views';

import { INSTANT_TIMERS } from '@bots/index';
import { prng } from '@engine/index';

import { replayGame } from './game-log';
import { LocalTable } from './local-table';
import type { HumanDecision, LoggedAction } from './local-table';

/**
 * `replayGame` (M4.7): a stored log, replayed, has to be the game that was played — the same
 * events in the same order, and every decision with the view, options and choice the live table
 * handed the coach. Review recomputes any verdict the game did not save from these (AC-G3), so a
 * difference here would be a verdict in review that differs from the one given in play (AC-G4).
 */

vi.setConfig({ testTimeout: 60_000 });

interface Live {
  events: GameEvent[];
  actions: LoggedAction[];
  decisions: HumanDecision[];
  table: LocalTable;
}

function choose(prompt: Prompt, seq: number): Action {
  const win = prompt.options.find((option) => option.type === 'tsumo' || option.type === 'ron');
  if (win !== undefined) return win;
  const rng = prng(`replay-test:${String(seq)}:${JSON.stringify(prompt.options)}`);
  return prompt.options[rng.nextBelow(prompt.options.length)]!;
}

async function playLive(
  seed: string,
  humanSeat: Seat,
  length: 'one-hand' | 'tonpuusen',
  stopAfter = Infinity,
): Promise<Live> {
  const live: Omit<Live, 'table'> = { events: [], actions: [], decisions: [] };
  const table = new LocalTable({
    seed,
    length,
    humanSeat,
    botLevel: 'hard',
    fastBots: true,
    timers: INSTANT_TIMERS,
    listener: {
      event: (_seq, event) => live.events.push(event),
      action: (entry) => live.actions.push(entry),
      decision: (decision) => live.decisions.push(decision),
    },
  });
  table.start();
  for (let step = 0; step < 10_000; step++) {
    await table.whenSettled();
    if (table.failed !== null) throw table.failed;
    if (table.gameOver || live.decisions.length >= stopAfter) break;
    const prompt = table.promptFor(humanSeat);
    if (prompt === null) throw new Error('settled, not over, and the human is not being asked');
    await table.submit(prompt.promptId, choose(prompt, table.currentSeq));
  }
  return { ...live, table };
}

/** A view's prompt id is the live table's counter (`p7`) or the replay's (`replay-41`). */
function comparable(decision: HumanDecision): unknown {
  const prompt = decision.view.pendingPrompt;
  return {
    ...decision,
    view: {
      ...decision.view,
      pendingPrompt: prompt === null ? null : { ...prompt, promptId: '-' },
    },
  };
}

describe('replayGame', () => {
  it('rebuilds a whole game: the same events, and the same decisions', async () => {
    const live = await playLive('log-whole', 2, 'tonpuusen');
    expect(live.table.gameOver).toBe(true);

    // The live table's id defaults to its seed; the replay's does too.
    const log = replayGame({
      seed: 'log-whole',
      length: 'tonpuusen',
      humanSeat: 2,
      botLevel: 'hard',
      actions: live.actions,
    });

    // The live table repeats `game-end` once more when it notices the game is over; the log keeps
    // the engine's one.
    expect(log.events).toEqual(live.events.slice(0, log.events.length));
    expect(live.events.slice(log.events.length).every((event) => event.t === 'game-end')).toBe(
      true,
    );
    expect(log.events.filter((event) => event.t === 'game-end')).toHaveLength(1);

    expect(log.decisions.length).toBeGreaterThan(20);
    expect(log.decisions.map(comparable)).toEqual(live.decisions.map(comparable));
    expect(log.placements).toHaveLength(4);
    expect(log.players[2]?.isBot).toBe(false);
    expect(log.players.filter((player) => player.isBot)).toHaveLength(3);
  });

  it('indexes every hand onto its slice of the events, and every action onto the board before it', async () => {
    const live = await playLive('log-hands', 0, 'tonpuusen');
    const log = replayGame({
      seed: 'log-hands',
      length: 'tonpuusen',
      humanSeat: 0,
      botLevel: 'hard',
      actions: live.actions,
    });

    expect(log.hands.length).toBeGreaterThanOrEqual(4);
    for (const [index, hand] of log.hands.entries()) {
      expect(log.events[hand.startEvent]?.t).toBe('hand-start');
      if (index > 0) expect(hand.startEvent).toBe(log.hands[index - 1]!.endEvent);
      expect(hand.result).not.toBeNull();
    }
    expect(log.hands.at(-1)?.endEvent).toBe(log.events.length);
    expect(log.eventsBefore).toHaveLength(live.actions.length);
    // Never decreasing, and every action's board is inside the game.
    for (const [index, before] of log.eventsBefore.entries()) {
      if (index > 0) expect(before).toBeGreaterThanOrEqual(log.eventsBefore[index - 1]!);
      expect(before).toBeLessThanOrEqual(log.events.length);
    }
  });

  it('replays a game cut short — an unfinished one — up to where it stopped', async () => {
    const live = await playLive('log-cut', 1, 'tonpuusen', 12);
    live.table.dispose();
    const log = replayGame({
      seed: 'log-cut',
      length: 'tonpuusen',
      humanSeat: 1,
      botLevel: 'hard',
      actions: live.actions,
    });
    expect(log.placements).toBeNull();
    expect(log.decisions.map(comparable)).toEqual(live.decisions.map(comparable));
    expect(log.hands.at(-1)?.result ?? null).toBeNull();
  });

  it('ends a one-hand game after its hand, with the standings', async () => {
    const live = await playLive('log-one-hand', 3, 'one-hand');
    expect(live.table.gameOver).toBe(true);
    const log = replayGame({
      seed: 'log-one-hand',
      length: 'one-hand',
      humanSeat: 3,
      botLevel: 'hard',
      actions: live.actions,
    });
    expect(log.config.length).toBe('one-hand');
    expect(log.placements).toHaveLength(4);
    // One hand that settled — after any abortive draws, which deal it again.
    expect(log.hands.at(-1)?.result).not.toBeNull();
    expect(log.events.at(-1)?.t).toBe('game-end');
  });

  it('names the action a log cannot replay at', () => {
    expect(() =>
      replayGame({
        seed: 'log-bad',
        length: 'tonpuusen',
        humanSeat: 0,
        actions: [{ seat: 2, action: { type: 'tsumo' } }],
      }),
    ).toThrow(/action 0 \(seat 2, tsumo\)/);
  });
});
