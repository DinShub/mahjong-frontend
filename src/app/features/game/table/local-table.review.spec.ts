import type { Action, GameEvent, GameLength, Seat } from '@contracts/actions';
import type { Prompt } from '@contracts/views';

import type { Timers } from '@bots/index';
import { prng } from '@engine/index';

import { LocalTable } from './local-table';
import type { LoggedAction } from './local-table';

/**
 * S06 regression review — `LocalTable.hold()` / `release()` (M4.4) when the human answers a call
 * window *before* the bots do, which is the normal case in the page (bots pace, the human clicks).
 *
 * The existing hold tests drive the table with `whenSettled()`, which waits for every bot to answer
 * before the human does, so a bot answer never queues up behind a hold there.
 */

vi.setConfig({ testTimeout: 120_000 });

const HUMAN: Seat = 0;

/** Bot waits that resolve only when the test says so. */
class GatedTimers implements Timers {
  private pending: (() => void)[] = [];

  delay(): { promise: Promise<void>; cancel: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.pending.push(resolve);
    return { promise, cancel: () => undefined };
  }

  release(): void {
    const pending = this.pending;
    this.pending = [];
    for (const resolve of pending) resolve();
  }
}

async function flush(): Promise<void> {
  for (let index = 0; index < 5; index++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function choose(prompt: Prompt, seq: number): Action {
  const win = prompt.options.find((option) => option.type === 'tsumo' || option.type === 'ron');
  if (win !== undefined) return win;
  const rng = prng(`review-eager:${String(seq)}:${JSON.stringify(prompt.options)}`);
  return prompt.options[rng.nextBelow(prompt.options.length)]!;
}

interface EagerGame {
  ended: number;
  events: GameEvent[];
  actions: LoggedAction[];
  over: boolean;
}

/**
 * A game where the human answers every prompt at once (on a microtask, before any bot), and the
 * table is held after each human answer — as *flag every mistake* holds it while the worker grades.
 * While it is held the bots finish thinking, so their answers queue behind the hold; then the table
 * is released, as a grade that is not a fault (or *Keep playing*) releases it.
 */
async function playEager(seed: string, length: GameLength): Promise<EagerGame> {
  const holder: { table?: LocalTable } = {};
  const gate = new GatedTimers();
  const game: EagerGame = { ended: 0, events: [], actions: [], over: false };
  const table = new LocalTable({
    seed,
    length,
    humanSeat: HUMAN,
    botLevel: 'normal',
    fastBots: false,
    timers: gate,
    listener: {
      event: (_seq, event) => game.events.push(event),
      action: (entry) => game.actions.push(entry),
      ended: () => {
        game.ended++;
      },
      prompt: (prompt) => {
        queueMicrotask(() => {
          const live = holder.table!;
          void live.submit(prompt.promptId, choose(prompt, live.currentSeq));
        });
      },
      decision: () => holder.table!.hold(),
    },
  });
  holder.table = table;
  table.start();
  for (let step = 0; step < 20_000 && !table.gameOver; step++) {
    await flush();
    if (table.failed !== null) throw table.failed;
    if (table.isHeld) {
      // The bots answer while the flag is up; their answers wait in the queue.
      gate.release();
      await flush();
      table.release();
      continue;
    }
    gate.release();
  }
  for (let step = 0; step < 5; step++) {
    gate.release();
    await flush();
  }
  game.over = table.gameOver;
  table.dispose();
  return game;
}

describe('LocalTable hold/release with bot answers queued behind the hold (review)', () => {
  it('reports the end of a game once when a bot’s queued answer ends it (seed review-hold-end-7)', async () => {
    // Found by a sweep of 40 one-hand seeds: here a bot's ron (or a window answer that ends the
    // game) waits behind the hold, is applied on release, `advance()` finishes the game — and then
    // the `resume` envelope release() queued calls `advance()` again and finishes it a second time.
    const game = await playEager('review-hold-end-7', 'one-hand');
    expect(game.over).toBe(true);
    // The shape found: seat 3 discards, the human passes (held), seat 2's ron waits in the queue.
    expect(game.actions.slice(-2)).toEqual([
      { seat: HUMAN, action: { type: 'pass' } },
      { seat: 2, action: { type: 'ron' } },
    ]);
    const ends = game.events.filter((event) => event.t === 'game-end').length;
    // Unheld, the table emits the engine's game-end and its own `finish()` one: two, and `ended`
    // once. Holding must not change what the game reports.
    expect({ ended: game.ended, gameEndEvents: ends }).toEqual({ ended: 1, gameEndEvents: 2 });
  });
});
