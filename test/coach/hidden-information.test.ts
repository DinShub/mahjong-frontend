/**
 * M2.11 / AC-G6 — the coach sees only the learner's view (A15).
 *
 * Take real decisions from self-play, and for each one rebuild the game with **only the hidden
 * tiles changed**: the opponents' concealed hands, the undrawn wall, the undrawn replacement tiles
 * and the unrevealed indicators (ura included), shuffled among themselves. Everything the learner
 * could see stays put. Then build the learner's view and options from the changed game and run
 * every analyzer the decision allows: every verdict must be identical, 200 times over.
 *
 * A test that cannot fail proves nothing, so the last case is the control: a "coach" that counts
 * what is really left in the wall gives different answers on the same permutations.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { SEATS } from '@contracts/actions.js';
import type { Action, PlayerInfo, Seat } from '@contracts/actions.js';
import type { TileId, TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import {
  DEAD_WALL_START,
  MAX_RINSHAN_DRAWS,
  buildPlayerView,
  kindOf,
  legalActions,
  prng,
  promptOptions,
  shuffle,
} from '@engine/index.js';
import type { GameState } from '@engine/index.js';

import {
  analyzeDecision,
  gradeGameDecision,
  hintFor,
  analyzeDefense,
  analyzeEfficiency,
  analyzeWaits,
  defenseThreats,
  restingSize,
  selfPlayAsync,
  yieldToEventLoop,
} from '@coach/index.js';

const INDICATOR_BASE = DEAD_WALL_START + MAX_RINSHAN_DRAWS;

interface Sample {
  state: GameState;
  seat: Seat;
  chosen: Action;
  players: PlayerInfo[];
}

/** Wall positions whose tile nobody has seen: undrawn live tiles, replacements, indicators. */
function hiddenWallIndices(state: GameState): number[] {
  const wall = state.wall;
  const out: number[] = [];
  for (let i = wall.drawIndex; i < DEAD_WALL_START; i++) out.push(i);
  for (let r = wall.rinshanDrawn; r < MAX_RINSHAN_DRAWS; r++) out.push(DEAD_WALL_START + r);
  for (let n = 0; n < 5; n++) {
    if (n >= wall.doraRevealed) out.push(INDICATOR_BASE + n * 2);
    out.push(INDICATOR_BASE + n * 2 + 1); // ura: never seen before a riichi win
  }
  return out;
}

/** The same game with every hidden tile shuffled among the hidden places. */
function permuteHidden(original: GameState, learner: Seat, key: string): GameState {
  const state = structuredClone(original);
  const wallIndices = hiddenWallIndices(state);
  const opponents = SEATS.filter((seat) => seat !== learner);
  const pool: TileId[] = [
    ...wallIndices.map((i) => state.wall.tiles[i]!),
    ...opponents.flatMap((seat) => state.hands[seat].concealed),
  ];
  const shuffled = shuffle(pool, prng(key));

  let next = 0;
  const tiles = [...state.wall.tiles];
  for (const i of wallIndices) tiles[i] = shuffled[next++]!;
  state.wall = { ...state.wall, tiles };
  for (const seat of opponents) {
    const hand = state.hands[seat];
    const fresh = shuffled.slice(next, next + hand.concealed.length);
    next += hand.concealed.length;
    if (hand.drawn !== null) hand.drawn = fresh.at(-1)!;
    hand.concealed = fresh.sort((a, b) => a - b);
  }
  return state;
}

function viewAndOptions(sample: Sample, state: GameState): { view: PlayerView; options: Action[] } {
  const options = promptOptions(legalActions(state, sample.seat));
  const view = buildPlayerView(state, sample.seat, {
    tableId: 'hidden',
    seq: 0,
    players: sample.players,
    prompt: { promptId: 'p', seat: sample.seat, options, deadline: 0, bankRemaining: 0 },
  });
  return { view, options };
}

/** Every analyzer the decision allows, as plain data. */
function everyVerdict(view: PlayerView, options: readonly Action[], chosen: Action): unknown {
  const me = view.players[view.mySeat!]!;
  const held = (me.hand?.length ?? 0) + (me.drawn === null ? 0 : 1);
  const resting = restingSize(me.melds.length);
  const legal: TileStr[] = options.flatMap((o) => (o.type === 'discard' ? [o.tile] : []));
  const choosing = held === resting + 1 && new Set(legal).size > 1;
  return {
    decision: analyzeDecision({ view, options, chosen }),
    // [M4.2–M4.5] What a game stores and shows: the graded decision with its card, and the hint.
    game: gradeGameDecision({ view, options, chosen }),
    hint: hintFor({ view, options }),
    efficiency: choosing ? analyzeEfficiency(view, legal) : null,
    defense: choosing && defenseThreats(view).length > 0 ? analyzeDefense(view, legal) : null,
    waits: held === resting ? analyzeWaits(view) : null,
  };
}

/** 40 decisions from 8 games, spread across each game: own turns, call windows, riichi. */
async function collect(samples: Sample[]): Promise<void> {
  for (let game = 0; samples.length < 40; game++) {
    let n = 0;
    const players: PlayerInfo[] = [];
    await selfPlayAsync({
      seed: `hidden-${String(game)}`,
      onDecision: ({ state, seat, view, chosen }) => {
        if (players.length === 0) players.push(...view.players.map((p) => p.player));
        if (n++ % 29 !== 7 || samples.length >= 40) return;
        samples.push({ state: structuredClone(state), seat, chosen, players });
      },
    });
  }
}

describe('hidden-information invariance (A15, AC-G6)', () => {
  const samples: Sample[] = [];
  beforeAll(() => collect(samples), 300_000);
  const PERMUTATIONS = 5;

  it('covers own-turn discards, call windows and riichi on the table', () => {
    expect(samples).toHaveLength(40);
    expect(samples.some((s) => s.state.phase === 'awaiting-discard')).toBe(true);
    expect(samples.some((s) => s.state.phase === 'awaiting-calls')).toBe(true);
    expect(samples.some((s) => s.state.hands.some((h) => h.riichi !== null))).toBe(true);
  });

  // 4 groups × 10 decisions × 5 permutations = 200, in four tests so none nears the CI timeout.
  let permutations = 0;
  let handsChanged = 0;

  it.each([0, 1, 2, 3])(
    'gives identical views, options and verdicts (group %i of 4)',
    async (group) => {
      await yieldToEventLoop();
      for (const [index, sample] of samples.entries()) {
        if (index % 4 !== group) continue;
        const base = viewAndOptions(sample, sample.state);
        const expected = everyVerdict(base.view, base.options, sample.chosen);
        for (let p = 0; p < PERMUTATIONS; p++) {
          const permuted = permuteHidden(
            sample.state,
            sample.seat,
            `hidden:${String(index)}:${String(p)}`,
          );
          const opponents = SEATS.filter((seat) => seat !== sample.seat);
          if (
            opponents.some(
              (seat) =>
                permuted.hands[seat].concealed.join() !== sample.state.hands[seat].concealed.join(),
            )
          ) {
            handsChanged++;
          }
          const changed = viewAndOptions(sample, permuted);
          expect(changed.view).toEqual(base.view);
          expect(changed.options).toEqual(base.options);
          expect(everyVerdict(changed.view, changed.options, sample.chosen)).toEqual(expected);
          permutations++;
        }
      }
    },
  );

  it('ran 200 permutations, every one of which moved the opponents’ hands', () => {
    expect(permutations).toBe(200);
    expect(handsChanged).toBe(200);
  });

  it('control: a coach that read the wall would fail this test', () => {
    // "How many 5m are really left to draw" — what a cheating ukeire would count.
    const liveCopies = (state: GameState, kind: number): number => {
      let n = 0;
      for (let i = state.wall.drawIndex; i < state.wall.liveEnd; i++) {
        if (kindOf(state.wall.tiles[i]!) === kind) n++;
      }
      return n;
    };
    let differs = 0;
    for (const [index, sample] of samples.entries()) {
      for (let p = 0; p < PERMUTATIONS; p++) {
        const permuted = permuteHidden(
          sample.state,
          sample.seat,
          `hidden:${String(index)}:${String(p)}`,
        );
        if (liveCopies(permuted, 4) !== liveCopies(sample.state, 4)) differs++;
      }
    }
    expect(differs).toBeGreaterThan(50);
  });
});
