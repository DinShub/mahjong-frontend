/**
 * Synchronous bot self-play, for the coach.
 *
 * Spec: `SPEC.md` §5.3 and §7.2. The coach needs games to analyse that nobody has to wait for: the
 * 1,000-hand analysis run and the hidden-information test (M2.11, M2.12), the worker's timing
 * check, and next sprint the drill generator (M3.1), which samples positions from exactly this.
 *
 * It is the bot harness (`test/bots/harness.ts`) with the waiting taken out: `baseline_v1` decides
 * synchronously, so every seat owing a decision is asked against the same state, and the answers
 * are applied in seat order, dropping any an earlier one made stale — the same resolution a call
 * window gets at the table. There is no pacing and no deadline (§5.3): how fast the machine is
 * cannot change a game.
 *
 * Bot randomness is keyed to the position, as `LocalTable` keys it: each seat's stream restarts at
 * every decision from `seed:bot:seat:hand:step`. A decision therefore depends only on the seed and
 * where it falls, which is what lets a problem ID rebuild its position (AC-D3).
 */

import { SEATS, STANDARD_RULES } from '@contracts/actions.js';
import type { Action, BotLevel, GameLength, PlayerInfo, Seat } from '@contracts/actions.js';
import type { PlayerView, Prompt } from '@contracts/views.js';

import {
  applyAction,
  buildPlayerView,
  createGameState,
  legalActions,
  promptOptions,
  prng,
  resolveEngineAction,
  startHand,
} from '@engine/index.js';
import type { EngineAction, GameState, Xoshiro256ss } from '@engine/index.js';
import { botPlayerInfoFor, createDefaultRegistry, profileForLevel } from '@bots/index.js';
import type { BotPolicy, RandomSource } from '@bots/index.js';

/** A bot's decision stream, restarted from a key before every decision. */
class KeyedStream implements RandomSource {
  private stream: Xoshiro256ss;

  constructor(private readonly base: string) {
    this.stream = prng(base);
  }

  rekey(key: string): void {
    this.stream = prng(`${this.base}:${key}`);
  }

  nextBelow(bound: number): number {
    return this.stream.nextBelow(bound);
  }
}

export interface SelfPlayDecision {
  /** The live state, before any answer to this round of prompts is applied. Read it now. */
  state: GameState;
  seat: Seat;
  /** What the seat saw, prompt included. */
  view: PlayerView;
  options: readonly Action[];
  chosen: Action;
  /** Hands dealt before this one. */
  handIndex: number;
  /** Actions applied in this hand before this decision. */
  step: number;
  /**
   * Actions applied in the whole game before this decision. With the seed and the seat it names
   * the decision exactly: replaying the seed reaches the same state at the same count (M3.1).
   */
  actionIndex: number;
}

/** One action just applied, with the state after it. */
export interface SelfPlayApplied {
  /** The live state, after the action. Read it now. */
  state: GameState;
  seat: Seat;
  action: EngineAction;
  /** Actions applied in the whole game so far, this one included. */
  actionIndex: number;
  handIndex: number;
  /** Any seat's view of the state as it is now, with no prompt. */
  viewOf(seat: Seat): PlayerView;
}

export interface SelfPlayOptions {
  seed: string;
  level?: BotLevel;
  length?: GameLength;
  /** Stop after this many hands, mid-game if need be. Default: play the game out. */
  maxHands?: number;
  onDecision?: (decision: SelfPlayDecision) => void;
  /** Called after every action the engine applies (draws included). */
  onApplied?: (applied: SelfPlayApplied) => void;
  /** Called at every hand's end with the state, while it still holds the outcome. */
  onHandEnd?: (state: GameState) => void;
  /**
   * Asked before every round of prompts and after every decision and action: `true` stops the
   * game where it is. The drill generator stops once it has its problems, and rebuilding a
   * problem stops at the decision it names.
   */
  until?: () => boolean;
}

export interface SelfPlayResult {
  hands: number;
  decisions: number;
  actions: number;
  gameOver: boolean;
  /** `until` ended the run. */
  stopped: boolean;
}

const MAX_ACTIONS_PER_HAND = 1_000;

export class SelfPlayError extends Error {}

/**
 * The game loop, one hand per step: it yields after each hand that does not end the run, so a
 * caller can let its event loop turn between hands ({@link selfPlayAsync}).
 */
function* playHands(options: SelfPlayOptions, result: SelfPlayResult): Generator<void, void, void> {
  const level = options.level ?? 'normal';
  const profile = profileForLevel(level);
  const registry = createDefaultRegistry();
  const players: PlayerInfo[] = SEATS.map((seat) => botPlayerInfoFor(profile, seat));
  const streams = SEATS.map((seat) => new KeyedStream(`${options.seed}:bot:${String(seat)}`));
  const policies: BotPolicy[] = SEATS.map((seat) =>
    registry.create(profile.policy, {
      level: profile.level,
      params: profile.params,
      rng: streams[seat]!,
    }),
  );

  const state = createGameState(options.seed, {
    ...STANDARD_RULES,
    length: options.length ?? 'tonpuusen',
  });
  startHand(state);

  let step = 0;
  let seq = 0;
  let promptCounter = 0;
  const stopNow = (): boolean => {
    if (options.until?.() !== true) return false;
    result.stopped = true;
    return true;
  };

  const apply = (seat: Seat, action: EngineAction): void => {
    seq += applyAction(state, seat, action).length;
    result.actions++;
    step++;
    options.onApplied?.({
      state,
      seat,
      action,
      actionIndex: result.actions,
      handIndex: state.handIndex,
      viewOf: (viewer) =>
        buildPlayerView(state, viewer, { tableId: 'selfplay', seq, players, prompt: null }),
    });
  };

  for (;;) {
    if (stopNow()) return;
    if (state.phase === 'hand-end' || state.phase === 'game-end') {
      options.onHandEnd?.(state);
      result.hands++;
      if (state.gameOver) {
        result.gameOver = true;
        return;
      }
      if (options.maxHands !== undefined && result.hands >= options.maxHands) return;
      yield;
      startHand(state);
      step = 0;
      continue;
    }
    if (step >= MAX_ACTIONS_PER_HAND) {
      throw new SelfPlayError(
        `Hand ${String(state.handIndex)} ran past ${String(MAX_ACTIONS_PER_HAND)} actions`,
      );
    }
    if (state.phase === 'awaiting-draw') {
      apply(state.turn, { type: 'draw' });
      continue;
    }
    const actionIndex = result.actions;

    const seats = SEATS.filter((seat) => legalActions(state, seat).length > 0);
    if (seats.length === 0) throw new SelfPlayError(`Nobody can act in phase ${state.phase}`);

    const answers = new Map<Seat, Action>();
    for (const seat of seats) {
      const options_ = promptOptions(legalActions(state, seat));
      const prompt: Prompt = {
        promptId: `${String(state.handIndex)}:${String(promptCounter++)}:${String(seat)}`,
        seat,
        options: options_,
        deadline: 0,
        bankRemaining: 0,
      };
      const view = buildPlayerView(state, seat, { tableId: 'selfplay', seq, players, prompt });
      streams[seat]!.rekey(`${String(state.handIndex)}:${String(step)}`);
      const decided = policies[seat]!.decide({ view, options: options_, deadlineMs: Infinity });
      if (decided instanceof Promise)
        throw new SelfPlayError('Self-play needs a synchronous policy');
      answers.set(seat, decided);
      result.decisions++;
      options.onDecision?.({
        state,
        seat,
        view,
        options: options_,
        chosen: decided,
        handIndex: state.handIndex,
        step,
        actionIndex,
      });
      if (stopNow()) return;
    }

    for (const seat of seats) {
      // An earlier seat's answer may have closed the window (a ron, a pon); then this one is stale.
      const legal = legalActions(state, seat);
      if (legal.length === 0) continue;
      const resolved = resolveEngineAction(state, seat, answers.get(seat)!, legal);
      if (resolved === null)
        throw new SelfPlayError(`Seat ${String(seat)} chose something not offered`);
      apply(seat, resolved);
      if (stopNow()) return;
    }
  }
}

function emptyResult(): SelfPlayResult {
  return { hands: 0, decisions: 0, actions: 0, gameOver: false, stopped: false };
}

/** Play one seeded bot game (or its first `maxHands` hands), start to finish, synchronously. */
export function selfPlay(options: SelfPlayOptions): SelfPlayResult {
  const result = emptyResult();
  const hands = playHands(options, result);
  while (!hands.next().done) {
    // Every hand in one go.
  }
  return result;
}

/**
 * {@link selfPlay}, letting the event loop turn between hands.
 *
 * A worker that must stay answerable while it plays (M3.1's generator), and a vitest worker, which
 * has to answer its runner's RPC, cannot go a whole game without a macrotask: on a slow CI runner
 * under coverage a few hands take long enough that vitest reports "Timeout calling onTaskUpdate"
 * (the bot harness met the same thing in S03).
 *
 * **[S05]** The turn is a message, not `setTimeout(0)`: a browser clamps a timer set from inside a
 * timer to at least 4 ms once they nest five deep — workers too — and a hand of self-play is only a
 * few milliseconds of work, so the clamp was a third of a drill session's first problem (AC-D4).
 */
export async function selfPlayAsync(options: SelfPlayOptions): Promise<SelfPlayResult> {
  const result = emptyResult();
  const hands = playHands(options, result);
  while (!hands.next().done) await yieldToEventLoop();
  return result;
}

/**
 * Let timers and messages run before carrying on: one macrotask turn, through a `MessageChannel`
 * where there is one (every browser, worker and Node from 15), so no timer clamp applies.
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    // The coach is pure TypeScript with no DOM types: the one global it uses is named here. Through
    // `unknown`, because where Node's types are loaded (the specs) its `MessagePort` has no
    // `onmessage` in its declaration, though Node's port has one at run time.
    const Channel = (globalThis as unknown as { MessageChannel?: new () => MessagePair })
      .MessageChannel;
    if (Channel === undefined) {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new Channel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** The part of a `MessageChannel` that {@link yieldToEventLoop} uses. */
interface MessagePair {
  port1: { onmessage: (() => void) | null; close(): void };
  port2: { postMessage(message: unknown): void };
}
