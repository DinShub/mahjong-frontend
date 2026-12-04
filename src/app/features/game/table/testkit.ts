/**
 * Test-only: a real game, played by a careless human, for the specs that need one stored or
 * reviewed (`game-coach.service.spec.ts`, `review.component.spec.ts`). Not shipped — nothing in the
 * app imports it — and excluded from coverage with the other testkits.
 */

import { INSTANT_TIMERS } from '@bots/index';
import type { Action, GameLength, Seat } from '@contracts/actions';
import type { Prompt } from '@contracts/views';
import { prng } from '@engine/index';

import { replayGame } from './game-log';
import type { GameLog } from './game-log';
import { LocalTable } from './local-table';
import type { LoggedAction } from './local-table';

/** Takes any win; otherwise a seeded random choice. It makes mistakes, which is the point. */
export function careless(prompt: Prompt, seq: number): Action {
  const win = prompt.options.find((option) => option.type === 'tsumo' || option.type === 'ron');
  if (win !== undefined) return win;
  const rng = prng(`careless:${String(seq)}`);
  return prompt.options[rng.nextBelow(prompt.options.length)]!;
}

export interface PlayedGame {
  actions: LoggedAction[];
  /** The game replayed from its actions, as review does. */
  log: GameLog;
}

/** A whole game, to the end, with Fast bots and no pauses. */
export async function playCareless(
  seed: string,
  humanSeat: Seat,
  length: GameLength = 'one-hand',
): Promise<PlayedGame> {
  const actions: LoggedAction[] = [];
  const table = new LocalTable({
    seed,
    length,
    humanSeat,
    botLevel: 'normal',
    fastBots: true,
    timers: INSTANT_TIMERS,
    listener: { event: () => undefined, action: (entry) => actions.push(entry) },
  });
  table.start();
  for (let step = 0; step < 10_000; step++) {
    await table.whenSettled();
    if (table.failed !== null) throw table.failed;
    if (table.gameOver) break;
    const prompt = table.promptFor(humanSeat);
    if (prompt === null) throw new Error('settled, not over, and the human is not being asked');
    await table.submit(prompt.promptId, careless(prompt, table.currentSeq));
  }
  if (!table.gameOver) throw new Error(`${seed}: the game did not end`);
  return { actions, log: replayGame({ seed, length, humanSeat, actions }) };
}
