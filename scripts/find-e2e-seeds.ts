/**
 * Find seeds for the game e2e (`e2e/game.spec.ts`).
 *
 *   npx tsx scripts/find-e2e-seeds.ts [count]
 *
 * The e2e plays seeded local games with a scripted player (`e2e/support/app.ts → answerPrompt`):
 * pass when passing is offered, otherwise discard the leftmost tile the prompt allows. A game is a
 * pure function of its seed and its player's choices (`LocalTable`), so this plays the same games
 * headless, with the same player, and reports where each situation a test needs first happens —
 * a call, a riichi, a win, a draw, the player reaching tenpai. A test then names a seed and says
 * how many decisions in to expect its situation, instead of hoping to run into it.
 *
 * The player here must match the e2e helper exactly. If they drift apart, the tests that depend on
 * a seed fail at the step that waits for their situation, which says so.
 */

import { compareTileStr } from '@contracts/tiles.js';
import type { Action, GameEvent, Seat } from '@contracts/actions.js';
import type { Prompt } from '@contracts/views.js';
import type { TileStr } from '@contracts/tiles.js';

import { INSTANT_TIMERS } from '@bots/index.js';

import { LocalTable, seatFor } from '../src/app/features/game/table/local-table.js';

/** The e2e player's choice. `hand` is the sorted concealed hand without the drawn tile. */
export function scriptedAnswer(
  prompt: Prompt,
  hand: readonly TileStr[],
  drawn: TileStr | null,
): Action {
  const pass = prompt.options.find((option) => option.type === 'pass');
  if (pass !== undefined) return pass;
  const discards = prompt.options.filter(
    (option): option is Extract<Action, { type: 'discard' }> =>
      option.type === 'discard' && option.riichi !== true,
  );
  const allowed = new Set(discards.map((option) => option.tile));
  // The hand renders sorted with the drawn tile detached at the right, and the helper clicks the
  // first selectable tile in that order.
  const ordered = [...[...hand].sort(compareTileStr), ...(drawn === null ? [] : [drawn])];
  const tile = ordered.find((candidate) => allowed.has(candidate));
  if (tile !== undefined) return { type: 'discard', tile };
  return prompt.options[0]!;
}

interface Report {
  seed: string;
  seat: Seat;
  /** Decisions answered before the first event of each kind, in the first hand only. */
  firstHand: { call?: number; riichi?: number; result?: string; resultAt?: number };
  /** First decision at which the player was tenpai, and the first at which it was also furiten. */
  tenpaiAt?: number;
  furitenAt?: number;
  hands: number;
  decisions: number;
}

async function play(seed: string): Promise<Report> {
  const seat = seatFor(seed);
  const report: Report = { seed, seat, firstHand: {}, hands: 0, decisions: 0 };
  let handsStarted = 0;
  const table = new LocalTable({
    seed,
    length: 'tonpuusen',
    humanSeat: seat,
    fastBots: true,
    timers: INSTANT_TIMERS,
    listener: {
      event: (_seq, event: GameEvent) => {
        if (event.t === 'hand-start') handsStarted++;
        if (handsStarted !== 1) return;
        const first = report.firstHand;
        if (event.t === 'call' && first.call === undefined) first.call = report.decisions;
        if (event.t === 'riichi-accepted' && first.riichi === undefined) {
          first.riichi = report.decisions;
        }
        if ((event.t === 'agari' || event.t === 'ryuukyoku') && first.result === undefined) {
          first.result = event.t === 'agari' ? 'agari' : `ryuukyoku:${event.reason}`;
          first.resultAt = report.decisions;
        }
      },
      waits: (waits) => {
        if (waits.tiles.length > 0) report.tenpaiAt ??= report.decisions;
        if (waits.furiten) report.furitenAt ??= report.decisions;
      },
    },
  });
  table.start();
  for (let step = 0; step < 5_000; step++) {
    await table.whenSettled();
    if (table.gameOver) break;
    const prompt = table.promptFor(seat);
    if (prompt === null) throw new Error(`${seed}: stuck`);
    const me = table.viewFor(seat).players[seat]!;
    await table.submit(prompt.promptId, scriptedAnswer(prompt, me.hand ?? [], me.drawn));
    report.decisions++;
  }
  report.hands = handsStarted;
  return report;
}

const count = Number(process.argv[2] ?? 20);
for (let index = 0; index < count; index++) {
  const report = await play(`e2e-${String(index)}`);
  console.log(JSON.stringify(report));
}
