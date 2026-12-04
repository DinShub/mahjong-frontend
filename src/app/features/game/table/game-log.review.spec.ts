import type { Action, GameEvent, GameLength, Seat } from '@contracts/actions';
import type { Prompt } from '@contracts/views';

import { INSTANT_TIMERS } from '@bots/index';
import { prng } from '@engine/index';

import { replayGame } from './game-log';
import { LocalTable } from './local-table';
import type { HumanDecision, LoggedAction } from './local-table';

/**
 * S06 regression review — `replayGame` (M4.7) against a log a *take-back* produced: the table is
 * rebuilt from a prefix cut just before a human answer (`PlayService.takeBack`), the human answers
 * differently, and the game goes on. Review must see exactly the decisions that resumed table
 * handed the coach (AC-G3, AC-G4). The existing spec only replays unbroken games.
 */

vi.setConfig({ testTimeout: 120_000 });

function choose(salt: string) {
  return (prompt: Prompt, seq: number): Action => {
    const win = prompt.options.find((option) => option.type === 'tsumo' || option.type === 'ron');
    if (win !== undefined) return win;
    const rng = prng(`${salt}:${String(seq)}:${JSON.stringify(prompt.options)}`);
    return prompt.options[rng.nextBelow(prompt.options.length)]!;
  };
}

interface Run {
  table: LocalTable;
  actions: LoggedAction[];
  decisions: HumanDecision[];
  events: GameEvent[];
}

async function run(
  seed: string,
  humanSeat: Seat,
  length: GameLength,
  pick: (prompt: Prompt, seq: number) => Action,
  prefix: readonly LoggedAction[] = [],
  stopAfterDecisions = Infinity,
): Promise<Run> {
  const out: Omit<Run, 'table'> = { actions: [...prefix], decisions: [], events: [] };
  const table = new LocalTable({
    seed,
    length,
    humanSeat,
    botLevel: 'normal',
    fastBots: true,
    timers: INSTANT_TIMERS,
    actions: prefix,
    listener: {
      event: (_seq, event) => out.events.push(event),
      action: (entry, index) => {
        expect(index).toBe(out.actions.length);
        out.actions.push(entry);
      },
      decision: (decision) => out.decisions.push(structuredClone(decision)),
    },
  });
  table.start();
  for (let step = 0; step < 10_000; step++) {
    await table.whenSettled();
    if (table.failed !== null) throw table.failed;
    if (table.gameOver || out.decisions.length >= stopAfterDecisions) break;
    const prompt = table.promptFor(humanSeat);
    if (prompt === null) throw new Error('settled, not over, and the human is not being asked');
    await table.submit(prompt.promptId, pick(prompt, table.currentSeq));
  }
  return { ...out, table };
}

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

describe('replayGame after a take-back (review)', () => {
  for (const [seed, seat] of [
    ['review-tb-a', 1],
    ['review-tb-b', 2],
    ['review-tb-c', 3],
  ] as const) {
    it(`GUARD: replays a game resumed from a cut log with the resumed table's own decisions (${seed})`, async () => {
      // Play into the game, then "take back" the 9th human answer.
      const first = await run(seed, seat, 'tonpuusen', choose('first'), [], 9);
      first.table.dispose();
      const cut = first.decisions.at(-1)!.actionIndex;
      const prefix = first.actions.slice(0, cut);

      // Resume from the cut, answer differently from there on, and play to the end.
      const second = await run(seed, seat, 'tonpuusen', choose('second'), prefix);
      expect(second.table.gameOver).toBe(true);

      const log = replayGame({
        seed,
        length: 'tonpuusen',
        humanSeat: seat,
        botLevel: 'normal',
        actions: second.actions,
      });
      const before = first.decisions.filter((d) => d.actionIndex < cut);
      expect(log.decisions.map(comparable)).toEqual(
        [...before, ...second.decisions].map(comparable),
      );
      // The resumed table's events continue the replay's exactly.
      const tail = log.events.slice(log.events.length - second.events.length + 1);
      expect(second.events.slice(0, tail.length)).toEqual(tail);
    });
  }
});
