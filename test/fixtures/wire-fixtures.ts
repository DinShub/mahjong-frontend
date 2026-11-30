/**
 * Builds `test-fixtures/` — the rare-situation hands in **wire** form — from the engine.
 *
 * Spec: `SPEC.md` §4 E5; `TASKS.md` M0.8.
 *
 * Until 2026-11 this was the backend's `scripts/emit-fixtures.ts`, and the frontend copied its
 * output in with `sync:fixtures`. Now the engine lives here, so the round trip is gone: this module
 * rebuilds every file from the engine fixtures in `test/bots/fixtures/`, and
 * `wire-fixtures.test.ts` fails if a committed file differs from what the engine produces today.
 * The building code is the emitter's, unchanged apart from its imports and the `ReplayFixture`
 * type, which used to come from the server-only `contracts/stats.ts`.
 *
 * `test/bots/fixtures/*.json` are **engine** fixtures: `TileId`s and an action list, replayed
 * through the real state machine. The render layer cannot read them, so each is replayed and
 * recorded as a client at that table would have received it:
 *
 * - `snapshot`  — the `PlayerView` at the start of the hand.
 * - `steps`     — the projected `GameEvent`s in order, with the prompts `mySeat` was offered
 *                 interleaved at the points it had to decide, and the answer it gave.
 * - `final`     — the `PlayerView` after the last action, so the client's own event fold can be
 *                 checked against the engine's state rather than against a hand-written literal.
 *
 * Every file is projected for exactly one seat with the same `project()` and `buildPlayerView()`
 * the game uses, so nothing here holds another seat's concealed tiles.
 */

import { SEATS, STANDARD_RULES } from '@contracts/actions.js';
import type {
  Action,
  GameEvent,
  GameLength,
  Placement,
  PlayerInfo,
  RuleConfig,
  Seat,
  Wind,
  YakuId,
} from '@contracts/actions.js';
import { project } from '@contracts/project.js';
import type { PlayerView } from '@contracts/views.js';

import {
  applyAction,
  buildPlayerView,
  createGameState,
  finalPlacements,
  legalActions,
  promptOptions,
  seedHash,
  startHand,
  toWireAction,
} from '@engine/index.js';
import { runHand } from '@engine/testkit.js';
import type { GameState } from '@engine/index.js';

import { TEST_PLAYERS } from '../../src/bots/testkit.js';
import type { RareFixture } from '../bots/fixtures.js';

interface EventStep {
  t: 'event';
  seq: number;
  event: GameEvent;
}

interface PromptStep {
  t: 'prompt';
  /** Exactly what the table would have put in `Prompt.options`. */
  options: Action[];
  /** What the seat actually did, and what the replay applies whatever the client answers. */
  answer: Action;
}

type Step = EventStep | PromptStep;

interface WireFixture {
  situation: string;
  note: string;
  seed: string;
  handIndex: number;
  mySeat: Seat;
  snapshot: PlayerView;
  steps: Step[];
  final: PlayerView;
}

/** One row of the replay fixture's hand index. Was `ReplayHandIndex` in `contracts/stats.ts`. */
interface ReplayHand {
  index: number;
  round: Wind;
  kyoku: number;
  honba: number;
  dealer: Seat;
  result: 'tsumo' | 'ron' | 'ryuukyoku';
  startEvent: number;
  endEvent: number;
  scoreDeltas: number[];
  scoresAfter: number[];
  winners: { seat: Seat; han: number; fu: number; points: number; yaku: YakuId[] }[];
}

/** A whole game, unredacted. Was `ReplayLog` in `contracts/stats.ts`; same fields, same order. */
interface ReplayFixture {
  gameId: string;
  config: RuleConfig;
  length: GameLength;
  players: PlayerInfo[];
  userIds: (string | null)[];
  seed: string;
  seedHash: string;
  placements: Placement[];
  hands: ReplayHand[];
  events: GameEvent[];
  startedAt: string;
  endedAt: string;
}

const TABLE_ID = 'fixture-table';

function viewAt(state: GameState, seat: Seat, seq: number): PlayerView {
  return buildPlayerView(state, seat, {
    tableId: TABLE_ID,
    seq,
    players: TEST_PLAYERS,
  });
}

/**
 * The seat with the most decisions to make.
 *
 * A fixture projected for a seat that only ever draws and discards exercises nothing; picking the
 * busiest seat is what puts calls, kans and wins in front of the client under test. Ties go to the
 * lowest seat so the choice is stable across runs.
 */
function busiestSeat(fixture: RareFixture): Seat {
  const counts = new Map<Seat, number>(SEATS.map((seat) => [seat, 0]));
  for (const { seat, action } of fixture.actions) {
    if (action.type === 'draw') continue;
    counts.set(seat, (counts.get(seat) ?? 0) + 1);
  }
  let best: Seat = 0;
  for (const seat of SEATS) if ((counts.get(seat) ?? 0) > (counts.get(best) ?? 0)) best = seat;
  return best;
}

function buildWireFixture(fixture: RareFixture): WireFixture {
  const mySeat = busiestSeat(fixture);

  const state = createGameState(fixture.seed);
  state.handIndex = fixture.handIndex;
  state.round = fixture.start.round as GameState['round'];
  state.kyoku = fixture.start.kyoku;
  state.honba = fixture.start.honba;
  state.dealerSeat = fixture.start.dealer;
  state.riichiSticks = fixture.start.riichiSticks;
  state.scores = [...fixture.start.scores] as GameState['scores'];

  // `hand-start` is consumed by building the snapshot rather than replayed: a client that joins
  // mid-game is given a view, not the history, and that is the path worth pinning.
  startHand(state);
  const snapshot = viewAt(state, mySeat, 1);

  const steps: Step[] = [];
  let seq = 1;

  for (const { seat, action } of fixture.actions) {
    if (seat === mySeat && action.type !== 'draw') {
      steps.push({
        t: 'prompt',
        options: promptOptions(legalActions(state, seat)),
        answer: toWireAction(action),
      });
    }
    for (const event of applyAction(state, seat, action)) {
      seq += 1;
      steps.push({ t: 'event', seq, event: project(event, mySeat) });
    }
  }

  return {
    situation: fixture.situation,
    note: fixture.note,
    seed: fixture.seed,
    handIndex: fixture.handIndex,
    mySeat,
    snapshot,
    steps,
    final: viewAt(state, mySeat, seq),
  };
}

// ---------------------------------------------------------------------------
// The replay fixture
// ---------------------------------------------------------------------------

/**
 * One complete game, unredacted, for the replay viewer (the review board from M4).
 *
 * A tonpuusen played by the testkit's default chooser: everyone draws and tsumogiri-discards, so
 * nobody calls and nobody wins by design — it ends in four exhaustive draws. That is the point.
 * The *rules* are covered by 12 009 real hands; what this has to be is short, deterministic, and
 * genuinely derived from its seed.
 */
const REPLAY_SEED = 'm5-replay-fixture';
const REPLAY_GAME_ID = '65a1b2c3d4e5f60718293a4b';

function buildReplayFixture(): ReplayFixture {
  const config: RuleConfig = { ...STANDARD_RULES, length: 'tonpuusen' };
  const state = createGameState(REPLAY_SEED, config);
  const events: GameEvent[] = [
    {
      t: 'game-start',
      config,
      players: [...TEST_PLAYERS],
      seedHash: seedHash(REPLAY_SEED),
    },
    ...startHand(state),
  ];

  const hands: ReplayHand[] = [];
  let handStart = 1;
  for (let guard = 0; guard < 40; guard++) {
    // The header is read *before* the hand runs: finishing one advances the kyoku, the honba and
    // sometimes the dealer, and a row labelled with the next hand's numbers is a transport bar
    // that names the wrong hand.
    const header = {
      round: state.round,
      kyoku: state.kyoku,
      honba: state.honba,
      dealer: state.dealerSeat,
    };
    const produced = runHand(state);
    events.push(...produced);
    const result = events
      .slice(handStart)
      .find((event) => event.t === 'ryuukyoku' || event.t === 'agari');
    hands.push({
      index: hands.length,
      ...header,
      result:
        result?.t === 'agari'
          ? result.winners[0]?.from === result.winners[0]?.seat
            ? 'tsumo'
            : 'ron'
          : 'ryuukyoku',
      startEvent: handStart,
      endEvent: events.length,
      scoreDeltas:
        result === undefined ? [0, 0, 0, 0] : (result as { scoreDeltas: number[] }).scoreDeltas,
      scoresAfter: [...state.scores],
      winners:
        result?.t === 'agari'
          ? result.winners.map((winner) => ({
              seat: winner.seat,
              han: winner.han,
              fu: winner.fu,
              points: winner.points,
              yaku: winner.yaku.map((value) => value.name),
            }))
          : [],
    });
    if (state.gameOver) break;
    handStart = events.length;
    events.push(...startHand(state));
  }

  const placements = finalPlacements(state);
  events.push({ t: 'game-end', placements, seed: REPLAY_SEED });

  return {
    gameId: REPLAY_GAME_ID,
    config,
    length: 'tonpuusen',
    players: [...TEST_PLAYERS],
    userIds: TEST_PLAYERS.map((player) => player.userId),
    seed: REPLAY_SEED,
    seedHash: seedHash(REPLAY_SEED),
    placements,
    hands,
    events,
    // Fixed, not `Date.now()`: the output has to be byte-identical every run for the drift check.
    startedAt: '2026-07-31T10:00:00.000Z',
    endedAt: '2026-07-31T10:20:00.000Z',
  };
}

function serialiseReplay(log: ReplayFixture): string {
  const events = log.events.map((event) => `    ${JSON.stringify(event)}`).join(',\n');
  const shell = { ...log, events: '@@EVENTS@@' };
  return `${JSON.stringify(shell, null, 2).replace('"@@EVENTS@@"', `[\n${events}\n  ]`)}\n`;
}

function serialise(fixture: WireFixture): string {
  // Steps one per line: a hand is a couple of hundred of them and a fully expanded diff is
  // unreadable, exactly as `test/bots/fixtures.ts` found for the engine form.
  const steps = fixture.steps.map((step) => `    ${JSON.stringify(step)}`).join(',\n');
  const shell = { ...fixture, steps: '@@STEPS@@' };
  return `${JSON.stringify(shell, null, 2).replace('"@@STEPS@@"', `[\n${steps}\n  ]`)}\n`;
}

/**
 * Every file `test-fixtures/` should hold, by name, with the exact text it should hold.
 *
 * `replay.json` is not a `situation` and is named apart from them: it is a whole game rather than
 * a hand, and its consumers load it through a different door.
 */
export function buildWireFixtureFiles(fixtures: readonly RareFixture[]): Map<string, string> {
  const files = new Map<string, string>();
  for (const fixture of fixtures) {
    files.set(`${fixture.situation}.json`, serialise(buildWireFixture(fixture)));
  }
  files.set('replay.json', serialiseReplay(buildReplayFixture()));
  return files;
}
