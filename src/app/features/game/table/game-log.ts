/**
 * A stored game, replayed: every event it produced, where each hand starts and ends, and every
 * decision the human made, each with the view and options it was made from.
 *
 * Spec: `SPEC.md` §5.3 (a game is its seed, config and action list), §5.4 (*"the position is rebuilt
 * by replaying the game to `actionIndex`"*), §7.4 (review). **[M4.7]** This replaces the server's
 * `ReplayLog`: there is no server to fetch a log from, and the stored action list is enough to
 * rebuild everything the review board needs, through the engine that is held to the conformance
 * gate.
 *
 * The loop is `LocalTable`'s own — a finished hand deals the next unless the game is over, and the
 * table applies every logged action in order — so the events come out exactly as the live game
 * emitted them, and a decision's view, options and choice are exactly what the table handed to
 * {@link LocalTableListener.decision} at the time. That is what lets review recompute a verdict the
 * game never got round to saving and get the same answer (AC-G3, AC-G4).
 *
 * No Angular here, like `LocalTable`.
 */

import { STANDARD_RULES } from '@contracts/actions';
import type {
  Action,
  BotLevel,
  GameEvent,
  GameLength,
  Placement,
  PlayerInfo,
  RuleConfig,
  Seat,
  Wind,
} from '@contracts/actions';
import type { PlayerView, Prompt } from '@contracts/views';

import {
  applyAction,
  buildPlayerView,
  createGameState,
  finalPlacements,
  legalActions,
  promptOptions,
  seatWaits,
  seedHash,
  startHand,
  toWireAction,
} from '@engine/index';
import type { GameState } from '@engine/index';

import { tablePlayers } from './local-table';
import type { HumanDecision, LoggedAction } from './local-table';

/** One hand, as the review board's transport and timeline see it. */
export interface GameLogHand {
  index: number;
  round: Wind;
  kyoku: number;
  honba: number;
  dealer: Seat;
  /** How it ended; `null` while it is still being played (an unfinished game's last hand). */
  result: 'tsumo' | 'ron' | 'ryuukyoku' | null;
  /** Index into `events` of this hand's `hand-start`. */
  startEvent: number;
  /** One past this hand's last event. */
  endEvent: number;
}

export interface GameLog {
  gameId: string;
  seed: string;
  config: RuleConfig;
  players: PlayerInfo[];
  humanSeat: Seat | null;
  /** Every event, unredacted, from `game-start` on. The board projects them per viewer. */
  events: GameEvent[];
  hands: GameLogHand[];
  /** Per logged action, how many events came before it: the board just before that action. */
  eventsBefore: number[];
  /** Every human decision, in order. Draws are the table's, not decisions. */
  decisions: HumanDecision[];
  /** The final standings, once the game is over. */
  placements: Placement[] | null;
}

export interface ReplayOptions {
  gameId?: string;
  seed: string;
  length: GameLength;
  humanSeat: Seat | null;
  botLevel?: BotLevel;
  humanName?: string;
  actions: readonly LoggedAction[];
}

/**
 * Replay a stored log through the engine. Throws, naming the action, if the engine refuses one: a
 * log that does not replay is not a game anybody can review.
 */
export function replayGame(options: ReplayOptions): GameLog {
  const gameId = options.gameId ?? options.seed;
  const config: RuleConfig = { ...STANDARD_RULES, length: options.length };
  const players = tablePlayers(options.humanSeat, options.botLevel ?? 'normal', options.humanName);
  const state = createGameState(options.seed, config);
  const human = options.humanSeat;

  const events: GameEvent[] = [
    {
      t: 'game-start',
      config,
      players: [...players],
      seedHash: seedHash(options.seed),
      seed: options.seed,
    },
    ...startHand(state),
  ];
  const eventsBefore: number[] = [];
  const decisions: HumanDecision[] = [];

  for (const [index, entry] of options.actions.entries()) {
    if (state.phase === 'hand-end' && !state.gameOver) events.push(...startHand(state));
    eventsBefore.push(events.length);
    if (entry.seat === human && entry.action.type !== 'draw') {
      decisions.push(decisionAt(state, entry.seat, index, gameId, events.length, players, entry));
    }
    try {
      events.push(...applyAction(state, entry.seat, entry.action));
    } catch (error) {
      throw new Error(
        `The saved game cannot be replayed at action ${String(index)} (seat ${String(entry.seat)}, ${entry.action.type}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  const placements = state.gameOver ? finalPlacements(state) : null;
  if (placements !== null && !events.some((event) => event.t === 'game-end')) {
    events.push({ t: 'game-end', placements, seed: options.seed });
  }

  return {
    gameId,
    seed: options.seed,
    config,
    players,
    humanSeat: human,
    events,
    hands: indexHands(events),
    eventsBefore,
    decisions,
    placements,
  };
}

/**
 * The decision as the live table saw it: the view just before the answer, with the prompt the seat
 * owed. The table keeps every outstanding prompt in step with `promptOptions(legalActions(…))`
 * (`LocalTable.syncPrompts`), so that is the question that was answered.
 */
function decisionAt(
  state: GameState,
  seat: Seat,
  actionIndex: number,
  gameId: string,
  seq: number,
  players: readonly PlayerInfo[],
  entry: LoggedAction,
): HumanDecision {
  const options: Action[] = promptOptions(legalActions(state, seat));
  const prompt: Prompt = {
    promptId: `replay-${String(actionIndex)}`,
    seat,
    options,
    deadline: Number.POSITIVE_INFINITY,
    bankRemaining: 0,
  };
  const view: PlayerView = {
    ...buildPlayerView(state, seat, { tableId: gameId, seq, players, prompt }),
    myWaits: seatWaits(state, seat),
  };
  return { actionIndex, view, options, chosen: toWireAction(entry.action) };
}

function indexHands(events: readonly GameEvent[]): GameLogHand[] {
  const hands: GameLogHand[] = [];
  for (const [index, event] of events.entries()) {
    if (event.t === 'hand-start') {
      const previous = hands.at(-1);
      if (previous !== undefined) previous.endEvent = index;
      hands.push({
        index: hands.length,
        round: event.round,
        kyoku: event.kyoku,
        honba: event.honba,
        dealer: event.dealer,
        result: null,
        startEvent: index,
        endEvent: events.length,
      });
    } else if (event.t === 'agari') {
      const hand = hands.at(-1);
      if (hand !== undefined) {
        hand.result = event.winners.some((winner) => winner.from !== winner.seat) ? 'ron' : 'tsumo';
      }
    } else if (event.t === 'ryuukyoku') {
      const hand = hands.at(-1);
      if (hand !== undefined) hand.result = 'ryuukyoku';
    }
  }
  return hands;
}
