/**
 * `LocalTable` — the server's `Table` actor, reduced to one browser tab and one human.
 *
 * Spec: `SPEC.md` §5.3. Ported from `mahjong-backend/src/modules/tables/table.ts` at `c0138f4`.
 *
 * What survives from the server actor, unchanged in substance:
 *
 * - **One serial queue.** A human action, a bot decision and the start of the game are all
 *   envelopes on the same queue, and `drain()` takes them one at a time. That is what makes the
 *   engine's "mutate in place" safe here exactly as it was on the server.
 * - **Decision windows resolve through the engine.** Every seat that may act is prompted at once;
 *   each answer is applied as it arrives, and the engine holds a call window open until every
 *   claimant has answered, then resolves it by priority. The table never decides who wins a
 *   discard, so call priority is the engine's by construction.
 * - **Seats are `SeatAgent`s.** Three `BotSeat`s and one `HumanSeat`, or four bots. The table does
 *   not know which is which.
 * - **Event-sourced.** A game is its seed, its config and the list of engine actions applied to it.
 *   Every applied action is reported through {@link LocalTableListener.action}, and a table built
 *   with a prefix of that list resumes at the same point (AC-G2).
 *
 * What is gone, because there is nobody else to wait for: the turn clock, AFK detection,
 * disconnect grace, stand-in seats, seat claiming, persistence to Mongo and the per-hand stats
 * record. Prompts carry no deadline. Bot pacing stays, and *Fast bots* turns it off.
 *
 * No Angular in this file: it is plain TypeScript over the engine and the bots, so its tests run
 * without a TestBed and a headless all-bot game needs nothing but a seed.
 */

import { SEATS, STANDARD_RULES } from '@contracts/actions';
import type {
  Action,
  BotLevel,
  GameEvent,
  GameLength,
  PlayerInfo,
  RuleConfig,
  Seat,
} from '@contracts/actions';
import type { PlayerView, Prompt, WaitView } from '@contracts/views';

import {
  BotSeat,
  DEFAULT_PACING,
  HumanSeat,
  INSTANT_PACING,
  REAL_TIMERS,
  SeatRoster,
  botPlayerInfoFor,
  createDefaultRegistry,
  profileForLevel,
} from '@bots/index';
import type { BotRegistry, RandomSource, SeatAgent, SeatAnswer, Timers } from '@bots/index';
import {
  applyAction,
  buildPlayerView,
  createGameState,
  finalPlacements,
  legalActions,
  prng,
  promptOptions,
  resolveEngineAction,
  seatWaits,
  seedHash,
  startHand,
  toWireAction,
} from '@engine/index';
import type { EngineAction, GameState, Xoshiro256ss } from '@engine/index';

/** One applied engine action: the unit of a game's log. */
export interface LoggedAction {
  seat: Seat;
  action: EngineAction;
}

/** Why the table refused a human's answer. The server's codes, minus the ones about sockets. */
export type ActionRejection = 'STALE_PROMPT' | 'ILLEGAL_ACTION' | 'TABLE_CLOSED';

/** Everything the table tells the outside world. All optional: a headless game listens to none. */
export interface LocalTableListener {
  /**
   * One engine event, in order, **unredacted**. `seq` starts at 1 and counts every event the game
   * has produced, including the ones a resumed table replayed silently.
   *
   * Redaction is the receiver's job, with `project()`, exactly as it was the gateway's: the human
   * seat is the only audience, but the rule that a view holds no other seat's concealed tile is
   * stated once in `contracts/project.ts` and applied where the events reach the screen.
   */
  event?(seq: number, event: GameEvent): void;
  /** The human seat owes a decision. */
  prompt?(prompt: Prompt): void;
  /** A prompt the human had not answered was withdrawn: the window closed, or the hand ended. */
  promptCancelled?(promptId: string): void;
  /** The human seat's waits changed. Sent only on a change, like `game:waits`. */
  waits?(waits: WaitView): void;
  /**
   * An engine action was applied — the log entry to persist. `index` is its position in the log,
   * so a writer can tell a gap from a repeat.
   */
  action?(entry: LoggedAction, index: number): void;
  /** The game is over. Also visible as the `game-end` event; this is the convenient form. */
  ended?(result: { placements: ReturnType<typeof finalPlacements>; seed: string }): void;
  /** The drain loop caught an exception. The table stops: it does not guess its way onward. */
  failed?(error: unknown): void;
  /**
   * **[M4.2]** The human answered a prompt, and the answer is legal: called just before it is
   * applied, with the learner's view at that moment and the options they were offered. This is the
   * coach's input (`coach/decisions.ts`), and {@link replayGame} rebuilds exactly the same triple
   * from the stored log, so review can recompute a verdict nobody saved.
   *
   * A listener may call {@link LocalTable.hold} from here: the answer is still applied, but nothing
   * after it happens until {@link LocalTable.release} (*flag every mistake*, M4.4).
   */
  decision?(decision: HumanDecision): void;
}

/** One human decision: what they saw, what they were offered, what they chose, and where. */
export interface HumanDecision {
  /** The index the answer takes in the game's log. */
  actionIndex: number;
  view: PlayerView;
  options: Action[];
  chosen: Action;
}

export interface LocalTableOptions {
  /** The stored game's id. Becomes `PlayerView.tableId`. Defaults to the seed. */
  gameId?: string;
  /** Drives the wall and, with suffixes, each bot's decision stream and pacing stream. */
  seed: string;
  length: GameLength;
  /** Defaults to {@link STANDARD_RULES} with `length` applied. */
  config?: RuleConfig;
  /** The human's seat, or `null` for four bots. */
  humanSeat: Seat | null;
  /** All three bots play at the same level (`SPEC.md` §7.3). */
  botLevel?: BotLevel;
  humanName?: string;
  /** Turns bot pacing off. Bot *decisions* do not change: pacing has its own random stream. */
  fastBots?: boolean;
  /** Injected by tests so a game runs on microtasks. Defaults to real `setTimeout`. */
  timers?: Timers;
  registry?: BotRegistry;
  /** A log to resume from. The table replays it silently, then carries on from where it ends. */
  actions?: readonly LoggedAction[];
  listener?: LocalTableListener;
}

/** Runaway guard on `advance()`: a hand is ~70 draws plus calls, so this is far above any real one. */
const MAX_ADVANCE_STEPS = 4_000;

type Envelope =
  | { kind: 'start' }
  | { kind: 'resume' }
  | {
      kind: 'action';
      seat: Seat;
      promptId: string;
      action: Action;
      respond?: (rejection: ActionRejection | null) => void;
    };

export class LocalTable {
  readonly gameId: string;
  readonly seed: string;
  readonly config: RuleConfig;
  readonly humanSeat: Seat | null;
  readonly players: readonly PlayerInfo[];

  private readonly listener: LocalTableListener;
  private readonly roster: SeatRoster;
  private readonly prompts = new Map<Seat, Prompt>();
  private readonly log: LoggedAction[] = [];
  private readonly decisionStreams = new Map<Seat, KeyedRandom>();

  private state: GameState;
  private queue: Envelope[] = [];
  private processing = false;
  private started = false;
  /** Built from a stored log: the deal has already happened. */
  private resumed = false;
  private disposed = false;
  /** **[M4.4]** Asked to wait after the human's last answer: nothing moves until released. */
  private held = false;
  /** `game-end` has gone out: a second `advance()` on a finished game must not report it again. */
  private finished = false;
  private failure: unknown = null;
  private seq = 0;
  private promptCounter = 0;
  private lastWaits: string | null = null;
  private idleWaiters: (() => void)[] = [];

  constructor(options: LocalTableOptions) {
    this.gameId = options.gameId ?? options.seed;
    this.seed = options.seed;
    this.config = { ...(options.config ?? STANDARD_RULES), length: options.length };
    this.humanSeat = options.humanSeat;
    this.listener = options.listener ?? {};

    const level = options.botLevel ?? 'normal';
    const profile = profileForLevel(level);
    this.players = tablePlayers(options.humanSeat, level, options.humanName);

    this.state = createGameState(this.seed, this.config);
    this.replay(options.actions ?? []);

    const registry = options.registry ?? createDefaultRegistry();
    const timers = options.timers ?? REAL_TIMERS;
    const pacing = options.fastBots === true ? INSTANT_PACING : DEFAULT_PACING;
    const submit = (answer: SeatAnswer): void => {
      this.enqueue({
        kind: 'action',
        seat: answer.seat,
        promptId: answer.promptId,
        action: answer.action,
      });
    };

    const agents = SEATS.map((seat): SeatAgent => {
      if (seat === options.humanSeat) {
        // The human's prompts leave through the listener. The answer comes back through
        // `submit()`, never through this object — the same shape as a socket-backed seat.
        return new HumanSeat(seat, {
          sendPrompt: (prompt) => this.listener.prompt?.(prompt),
          sendEvent: () => undefined,
        });
      }
      const decisions = new KeyedRandom(`${this.seed}:bot:${String(seat)}`);
      this.decisionStreams.set(seat, decisions);
      const policy = registry.create(profile.policy, {
        level: profile.level,
        params: profile.params,
        // Two streams per seat, both derived from the game seed, as on the server: one for what
        // the bot decides and one for how long it pretends to think. *Fast bots* changes only the
        // second, so it can never change what a bot plays.
        rng: decisions,
      });
      return new BotSeat(seat, policy, {
        submit,
        rng: prng(`${this.seed}:pace:${String(seat)}`),
        pacing,
        timers,
      });
    });
    this.roster = new SeatRoster(agents as [SeatAgent, SeatAgent, SeatAgent, SeatAgent]);
  }

  // -------------------------------------------------------------------------
  // Inspection
  // -------------------------------------------------------------------------

  /** The log so far: every engine action applied, in order. A copy. */
  get actions(): readonly LoggedAction[] {
    return [...this.log];
  }

  get gameOver(): boolean {
    return this.state.gameOver;
  }

  get currentSeq(): number {
    return this.seq;
  }

  get failed(): unknown {
    return this.failure;
  }

  /** What `seat` may know right now. The human's prompt, if any, rides along. */
  viewFor(viewer: Seat | null): PlayerView {
    const view = buildPlayerView(this.state, viewer, {
      tableId: this.gameId,
      seq: this.seq,
      players: this.players,
      prompt: viewer === null ? null : (this.prompts.get(viewer) ?? null),
    });
    return viewer === null ? view : { ...view, myWaits: seatWaits(this.state, viewer) };
  }

  /** The prompt a seat currently owes an answer to, if any. */
  promptFor(seat: Seat): Prompt | null {
    return this.prompts.get(seat) ?? null;
  }

  // -------------------------------------------------------------------------
  // Driving it
  // -------------------------------------------------------------------------

  /**
   * Deal (or, for a resumed table, re-issue whatever was owed) and play until somebody human owes
   * a decision. Idempotent.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.enqueue({ kind: 'start' });
  }

  /**
   * The human answers its prompt.
   *
   * Resolves once the answer has been checked and applied (or refused) — not once the bots have
   * replied to it. A stale `promptId` is refused, which is what makes a double click harmless.
   */
  submit(promptId: string, action: Action): Promise<ActionRejection | null> {
    const seat = this.humanSeat;
    if (seat === null) return Promise.resolve('ILLEGAL_ACTION');
    return new Promise((resolve) => {
      this.enqueue({ kind: 'action', seat, promptId, action, respond: resolve });
    });
  }

  /**
   * Resolves once nothing is left to happen without the human: the queue is empty and no bot owes
   * an answer. That is "the human's turn", "the game is over", or "the table has stopped".
   *
   * For tests and headless play. With real timers it waits out the bots' pacing too.
   */
  async whenSettled(): Promise<void> {
    while (!this.settled()) {
      await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
    }
  }

  /**
   * **[M4.4]** Wait after the human's answer. Called from {@link LocalTableListener.decision}: the
   * answer is applied and logged, and then nothing — no bot answer, no draw, no next prompt — until
   * {@link release}. A bot still thinking about a call window can finish thinking, but its answer
   * waits in the queue. *Flag every mistake* uses it so a flag is on screen before the next bot acts
   * (AC-G5), and a take-back has only the human's own answer to undo.
   */
  hold(): void {
    this.held = true;
  }

  /** Carry on from a {@link hold}. Harmless when nothing is held. */
  release(): void {
    if (!this.held) return;
    this.held = false;
    this.enqueue({ kind: 'resume' });
  }

  /** Whether the table is waiting on {@link release}. */
  get isHeld(): boolean {
    return this.held;
  }

  /**
   * **[M4.4]** Whether the hand is already over: the last answer ended it inside the engine (a
   * haitei discard nobody can call, an abortive draw), so its result is on the table even while the
   * table is held. A flag then has nothing left to protect, and a take-back would replay a position
   * after its hidden tiles were shown.
   */
  get handOver(): boolean {
    return this.state.phase === 'hand-end' || this.state.phase === 'game-end';
  }

  private settled(): boolean {
    if (this.disposed || this.failure !== null || this.held) return true;
    if (this.processing || this.queue.length > 0) return false;
    // A bot with an outstanding prompt is still deciding; its answer will wake the waiters.
    return [...this.prompts.keys()].every((seat) => seat === this.humanSeat);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.queue = [];
    this.prompts.clear();
    this.roster.dispose();
    this.wakeIdle();
  }

  // -------------------------------------------------------------------------
  // Resume
  // -------------------------------------------------------------------------

  /**
   * Apply a stored log without telling anyone.
   *
   * The loop is `advance()` with every decision already made — the same rule about when the next
   * hand is dealt, because it has to be (`mahjong-backend/src/modules/tables/replay.ts`). Bots are
   * never asked to decide again: every bot action is in the log. A log the engine refuses throws,
   * and the caller decides what an unreplayable game is worth.
   */
  private replay(actions: readonly LoggedAction[]): void {
    if (actions.length === 0) return;
    // `seq` keeps counting the events the replay regenerates, so a resumed game numbers its next
    // event exactly as the unbroken game would have: `game-start`, then the first deal.
    this.seq += 1 + startHand(this.state).length;
    for (const [index, entry] of actions.entries()) {
      if (this.state.phase === 'hand-end' && !this.state.gameOver) {
        this.seq += startHand(this.state).length;
      }
      try {
        this.seq += applyAction(this.state, entry.seat, entry.action).length;
      } catch (error) {
        throw new Error(
          `The saved game cannot be replayed at action ${String(index)} (seat ${String(entry.seat)}, ${entry.action.type}): ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      this.log.push(entry);
    }
    this.resumed = true;
  }

  // -------------------------------------------------------------------------
  // The queue
  // -------------------------------------------------------------------------

  private enqueue(envelope: Envelope): void {
    if (this.disposed || this.failure !== null) {
      if (envelope.kind === 'action') envelope.respond?.('TABLE_CLOSED');
      return;
    }
    this.queue.push(envelope);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      // Held (M4.4): a bot's answer that arrives meanwhile waits in the queue, unapplied.
      while (this.queue.length > 0 && !this.disposed && this.failure === null && !this.held) {
        const envelope = this.queue.shift()!;
        try {
          this.handle(envelope);
        } catch (error) {
          this.fail(error);
          if (envelope.kind === 'action') envelope.respond?.('TABLE_CLOSED');
        }
        // Yield between envelopes so a long run of bot answers never holds the page's thread.
        await Promise.resolve();
      }
    } finally {
      this.processing = false;
      this.wakeIdle();
    }
  }

  private handle(envelope: Envelope): void {
    switch (envelope.kind) {
      case 'start':
        this.begin();
        return;
      case 'resume':
        if (!this.held) this.advance();
        return;
      case 'action':
        this.handleAction(envelope);
        return;
    }
  }

  private begin(): void {
    if (this.resumed) {
      // A resumed table: the deal already happened. If the log stopped exactly on a hand boundary
      // the next hand has not been dealt yet; `advance()` deals it, as the live table would have.
      this.advance();
      return;
    }
    this.emit([
      {
        t: 'game-start',
        config: this.config,
        players: [...this.players],
        seedHash: seedHash(this.seed),
        seed: this.seed,
      },
    ]);
    this.emit(startHand(this.state));
    this.advance();
  }

  private handleAction(envelope: Extract<Envelope, { kind: 'action' }>): void {
    const { seat, promptId, action, respond } = envelope;
    const outstanding = this.prompts.get(seat);
    if (outstanding === undefined || outstanding.promptId !== promptId) {
      respond?.('STALE_PROMPT');
      return;
    }

    const legal = legalActions(this.state, seat);
    const resolved = resolveEngineAction(this.state, seat, action, legal);
    if (resolved === null) {
      respond?.('ILLEGAL_ACTION');
      return;
    }

    if (seat === this.humanSeat) {
      // Before the answer is applied: the view is the one the learner decided from.
      this.listener.decision?.({
        actionIndex: this.log.length,
        view: this.viewFor(seat),
        options: outstanding.options,
        chosen: toWireAction(resolved),
      });
    }
    this.prompts.delete(seat);
    respond?.(null);
    this.apply(seat, resolved);
    if (this.held) return;
    this.advance();
  }

  // -------------------------------------------------------------------------
  // The game loop
  // -------------------------------------------------------------------------

  /**
   * Drive the game forward until somebody owes a decision, or it is over.
   *
   * The server's `Table.advance()`, which was shaped after the M2 harness that played a million
   * hands: draws are table-initiated, a finished hand deals the next, and everyone who *can* act is
   * prompted at once.
   */
  private advance(): void {
    for (let step = 0; step < MAX_ADVANCE_STEPS; step++) {
      if (this.state.phase === 'hand-end' || this.state.phase === 'game-end') {
        for (const seat of SEATS) this.cancelPrompt(seat);
        if (this.state.gameOver) {
          this.finish();
          return;
        }
        this.emit(startHand(this.state));
        continue;
      }

      if (this.state.phase === 'awaiting-draw') {
        this.apply(this.state.turn, { type: 'draw' });
        continue;
      }

      const owing = SEATS.filter((seat) => legalActions(this.state, seat).length > 0);
      if (owing.length === 0) throw new Error(`nobody can act in phase ${this.state.phase}`);
      this.syncPrompts(owing);
      return;
    }
    throw new Error(`advance() did not settle within ${String(MAX_ADVANCE_STEPS)} steps`);
  }

  private finish(): void {
    // A bot answer queued behind a hold can end the game; the `resume` after it must not end it
    // again (S06 review, R1).
    if (this.finished) return;
    this.finished = true;
    const placements = finalPlacements(this.state);
    this.emit([{ t: 'game-end', placements, seed: this.seed }]);
    this.listener.ended?.({ placements, seed: this.seed });
  }

  /** Apply one engine action, log it, then emit its events. The log entry comes first. */
  private apply(seat: Seat, action: EngineAction): void {
    const events = applyAction(this.state, seat, action);
    const entry: LoggedAction = { seat, action };
    this.log.push(entry);
    this.listener.action?.(entry, this.log.length - 1);
    this.emit(events);
  }

  /**
   * Events go to the listener only. The server's table never pushed them to bot agents either —
   * `baseline_v1` is stateless and reads everything from the view its prompt arrives with — and
   * building three extra views per event would be the table's single biggest cost.
   */
  private emit(events: readonly GameEvent[]): void {
    for (const event of events) {
      this.seq += 1;
      this.listener.event?.(this.seq, event);
    }
    this.publishWaits();
  }

  private publishWaits(): void {
    const seat = this.humanSeat;
    if (seat === null || this.state.phase === 'game-end') return;
    const waits = seatWaits(this.state, seat);
    const encoded = JSON.stringify(waits);
    if (encoded === this.lastWaits) return;
    this.lastWaits = encoded;
    this.listener.waits?.(waits);
  }

  // -------------------------------------------------------------------------
  // Prompts
  // -------------------------------------------------------------------------

  /**
   * Bring the outstanding prompts in line with who may now act. A prompt survives only if its
   * seat still owes exactly the same decision; anything else is withdrawn and, if still owed,
   * asked again.
   */
  private syncPrompts(owing: readonly Seat[]): void {
    const wanted = new Map<Seat, Action[]>();
    for (const seat of owing) wanted.set(seat, promptOptions(legalActions(this.state, seat)));

    for (const [seat, prompt] of [...this.prompts]) {
      const options = wanted.get(seat);
      if (options !== undefined && sameOptions(options, prompt.options)) continue;
      this.cancelPrompt(seat);
    }

    for (const [seat, options] of wanted) {
      if (this.prompts.has(seat) || options.length === 0) continue;
      this.issuePrompt(seat, options);
    }
  }

  private issuePrompt(seat: Seat, options: Action[]): void {
    const prompt: Prompt = {
      // Deterministic, unlike the server's UUIDs: a replayed game asks the same questions.
      promptId: `p${String(++this.promptCounter)}`,
      seat,
      options,
      // There is no turn clock (`SPEC.md` §5.3). Nobody is waiting on you.
      deadline: Number.POSITIVE_INFINITY,
      bankRemaining: 0,
    };
    this.prompts.set(seat, prompt);
    // Key the bot's decision stream to where the game is, not to how many decisions this tab has
    // asked for. A table resumed from a saved log has asked for none, and without this its bots
    // would replay the stream from the top and play a different game than the unbroken one.
    //
    // The key is the event count, not the log length: passes and pending claims emit no events,
    // so every seat in a call window gets the same key however the other answers were ordered —
    // and a reload in the middle of a window re-asks with the key the window opened with.
    this.decisionStreams.get(seat)?.rekey(String(this.seq));
    this.roster.get(seat).onPrompt(prompt, this.viewFor(seat));
  }

  private cancelPrompt(seat: Seat): void {
    const prompt = this.prompts.get(seat);
    if (prompt === undefined) return;
    this.prompts.delete(seat);
    if (seat === this.humanSeat) this.listener.promptCancelled?.(prompt.promptId);
  }

  // -------------------------------------------------------------------------
  // Failure
  // -------------------------------------------------------------------------

  private fail(error: unknown): void {
    this.failure = error;
    this.queue = [];
    this.prompts.clear();
    this.roster.dispose();
    this.listener.failed?.(error);
  }

  private wakeIdle(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const wake of waiters) wake();
  }
}

/**
 * A bot's decision stream, re-keyed before every decision.
 *
 * The server's bots drew from one stream per seat for the whole game, which made a game
 * reproducible only if it was never interrupted: the stream's position was in memory. Here the
 * stream restarts at every prompt from `seed:bot:seat:eventCount`, so the same position in the same
 * game always gets the same draws — in an unbroken game, after a reload, or in a test.
 */
export class KeyedRandom implements RandomSource {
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

/** Two option lists are the same question if they offer the same buttons in the same order. */
function sameOptions(a: readonly Action[], b: readonly Action[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((option, index) => JSON.stringify(option) === JSON.stringify(b[index]));
}

/**
 * Where the human sits in a game dealt from `seed`. From the seed, so the same seed is the same
 * game — including whether you are dealer first — and so that you are not always East.
 */
export function seatFor(seed: string): Seat {
  return prng(`${seed}:human-seat`).nextBelow(4) as Seat;
}

function humanPlayer(name = 'You'): PlayerInfo {
  return { userId: null, displayName: name, avatarId: 'default', isBot: false, botLevel: null };
}

/** Who sits where: the human (if any) and three bots at one level. The replay builds the same. */
export function tablePlayers(
  humanSeat: Seat | null,
  botLevel: BotLevel = 'normal',
  humanName?: string,
): PlayerInfo[] {
  const profile = profileForLevel(botLevel);
  return SEATS.map((seat) =>
    seat === humanSeat ? humanPlayer(humanName) : botPlayerInfoFor(profile, seat),
  );
}
