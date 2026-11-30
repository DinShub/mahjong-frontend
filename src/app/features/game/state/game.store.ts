import { Injectable, computed, inject, signal } from '@angular/core';

import type {
  AgariEvent,
  ClientAction,
  GameEvent,
  Placement,
  PlayerInfo,
  RyuukyokuEvent,
  Seat,
} from '@contracts/actions';
import { project } from '@contracts/project';
import type { TileStr } from '@contracts/tiles';
import type { PlayerView, Prompt, WaitView } from '@contracts/views';

import { SettingsService } from '@core/settings/settings.service';
import { SCHEDULER } from '@core/time/scheduler';

import { applyEvent } from './apply-event';
import { EventQueue } from './event-queue';
import { seatToPos } from './seat-position';
import type { SeatPos } from './seat-position';

/** The persistent "auto-buttons" of `docs/07-frontend.md` §3. Cleared at every hand end. */
export interface PreSelection {
  autoPass: boolean;
  autoWin: boolean;
  autoTsumogiri: boolean;
}

const NO_PRESELECTION: PreSelection = { autoPass: false, autoWin: false, autoTsumogiri: false };

/** What the results screen needs. */
export interface GameEndSummary {
  placements: readonly Placement[];
  seed: string;
}

/**
 * What the store is fed from: a game being played somewhere, by somebody, for one seat.
 *
 * Until S02 this was the socket. It is now a `LocalTable` in the same tab (`PlayService`), and the
 * store neither knows nor cares: it receives events and prompts, and hands back answers.
 */
export interface GameSource {
  readonly gameId: string;
  /** The seat this store draws the board for. */
  readonly seat: Seat;
  /** Events so far. `0` for a game that has not dealt yet. */
  readonly currentSeq: number;
  /** The board as `seat` sees it right now. Only asked for when `currentSeq > 0`. */
  viewFor(seat: Seat): PlayerView;
  promptFor(seat: Seat): Prompt | null;
  /** Start listening. The returned function stops. */
  subscribe(listener: GameSourceListener): () => void;
  /** Answer a prompt. Resolves to a refusal code, or `null` when it was accepted. */
  submit(promptId: string, action: ClientAction): Promise<string | null>;
}

export interface GameSourceListener {
  /** One engine event, **unredacted**. The store projects it for its seat. */
  event(seq: number, event: GameEvent): void;
  prompt(prompt: Prompt): void;
  promptCancelled(promptId: string): void;
  waits(waits: WaitView): void;
}

/**
 * The game's state, and the only thing that writes it.
 *
 * `docs/07-frontend.md` §1: **the store never derives game rules.** It does not compute what is
 * legal, what a hand is worth, or whether a wait exists. What it owns is the order events are
 * *shown* in ({@link EventQueue}), which absolute seat is drawn where ({@link seatToPos}), and the
 * redaction of what reaches the screen: every event passes through `project()` for this store's
 * seat, so the board can never be handed a bot's concealed tiles, local or not (`SPEC.md` A15).
 */
@Injectable({ providedIn: 'root' })
export class GameStore {
  private readonly settings = inject(SettingsService);
  private readonly scheduler = inject(SCHEDULER);

  private readonly _view = signal<PlayerView | null>(null);
  private readonly _prompt = signal<Prompt | null>(null);
  private readonly _tableId = signal<string | null>(null);
  private readonly _lastAgari = signal<AgariEvent | null>(null);
  private readonly _lastRyuukyoku = signal<RyuukyokuEvent | null>(null);
  private readonly _gameEnd = signal<GameEndSummary | null>(null);
  private readonly _uraIndicators = signal<readonly TileStr[]>([]);
  private readonly _preSelection = signal<PreSelection>(NO_PRESELECTION);
  private readonly _actionError = signal<string | null>(null);
  private readonly _handTransition = signal(false);
  private readonly _lastEvent = signal<GameEvent | null>(null);
  private readonly _scoreDeltas = signal<readonly (number | null)[]>([]);
  private readonly _seat = signal<Seat | null>(null);

  private source: GameSource | null = null;
  private lastSeq: number | null = null;
  private teardown: (() => void) | null = null;

  readonly queue = new EventQueue({
    apply: (event, seq) => {
      this.commit(event, seq);
    },
    scheduler: this.scheduler,
    reducedMotion: () => this.settings.reducedMotion(),
  });

  // -------------------------------------------------------------------------
  // Selectors
  // -------------------------------------------------------------------------

  readonly view = this._view.asReadonly();
  readonly tableId = this._tableId.asReadonly();
  readonly prompt = this._prompt.asReadonly();
  readonly lastAgari = this._lastAgari.asReadonly();
  readonly lastRyuukyoku = this._lastRyuukyoku.asReadonly();
  readonly gameEnd = this._gameEnd.asReadonly();
  /**
   * The final standings, withheld until the hand that produced them has been seen and dismissed.
   *
   * The `game-end` event follows the last hand's result straight away, so rendered on that alone
   * the scoreboard would cover the agari that explains it — and the last hand of a game is the one
   * hand nobody wants to miss. Both conditions are needed: `pending` covers the hand that has not
   * been shown yet, and the two result signals cover the one shown and not yet dismissed.
   */
  readonly finalStandings = computed(() => {
    if (this.queue.pending() > 0) return null;
    if (this._lastAgari() !== null || this._lastRyuukyoku() !== null) return null;
    return this._gameEnd();
  });
  readonly uraIndicators = this._uraIndicators.asReadonly();
  readonly preSelection = this._preSelection.asReadonly();
  readonly actionError = this._actionError.asReadonly();
  readonly handTransition = this._handTransition.asReadonly();
  /** The most recent event to reach the view — what the live region announces. */
  readonly lastEvent = this._lastEvent.asReadonly();
  /**
   * Per absolute seat, while a result is on screen. `null` where a seat neither paid nor was paid —
   * a `±0` next to three real numbers reads as a rounding error rather than as "not involved".
   */
  readonly scoreDeltas = this._scoreDeltas.asReadonly();
  readonly holding = this.queue.holding;

  readonly mySeat = computed<Seat | null>(() => this._view()?.mySeat ?? this._seat());
  readonly isSpectator = computed(() => this.mySeat() === null);
  readonly phase = computed(() => this._view()?.phase ?? 'waiting');
  readonly scores = computed<readonly number[]>(() => this._view()?.scores ?? [0, 0, 0, 0]);
  readonly players = computed<readonly PlayerInfo[]>(
    () => this._view()?.players.map((seat) => seat.player) ?? [],
  );
  readonly doraIndicators = computed<readonly TileStr[]>(() => this._view()?.doraIndicators ?? []);
  readonly wallRemaining = computed(() => this._view()?.wallRemaining ?? 0);
  readonly turn = computed<Seat | null>(() => this._view()?.turn ?? null);

  readonly me = computed(() => {
    const view = this._view();
    const seat = view?.mySeat;
    if (view === undefined || view === null || seat === null || seat === undefined) return null;
    return view.players.find((player) => player.seat === seat) ?? null;
  });

  readonly myHand = computed<readonly TileStr[]>(() => this.me()?.hand ?? []);
  readonly myDrawn = computed<TileStr | null>(() => this.me()?.drawn ?? null);

  readonly canAct = computed(() => this._prompt() !== null && !this.isSpectator());

  /** Absolute seat → screen position, for the render layer. */
  readonly seatToPos = computed<(seat: Seat) => SeatPos>(() => {
    const mine = this.mySeat();
    return (seat: Seat) => seatToPos(seat, mine);
  });

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Start showing a game. Switching games resets everything.
   *
   * A source that has already played (a resumed game) is adopted from its current view, the way a
   * socket snapshot used to be; one that has not dealt yet is folded from its first event.
   */
  attach(source: GameSource): void {
    if (this.source === source && this.teardown !== null) return;
    this.detach();
    this.source = source;
    this._tableId.set(source.gameId);
    this._seat.set(source.seat);

    if (source.currentSeq > 0) {
      const view = source.viewFor(source.seat);
      this.lastSeq = source.currentSeq;
      this._view.set({ ...view, seq: source.currentSeq, lastEventSeq: source.currentSeq });
      this._prompt.set(source.promptFor(source.seat));
    }

    this.teardown = source.subscribe({
      event: (seq, event) => {
        this.ingest(seq, project(event, source.seat));
      },
      prompt: (prompt) => {
        // The options describe the state as the table has it. Anything still queued happened
        // before this question was asked, so it is applied now rather than paced out behind it —
        // otherwise the hand on screen and the tiles being offered are from different turns.
        this.queue.catchUpToPrompt();
        this._prompt.set(prompt);
        this._actionError.set(null);
        this.tryPreSelection(prompt);
      },
      promptCancelled: (promptId) => {
        if (this._prompt()?.promptId === promptId) this._prompt.set(null);
      },
      /**
       * The seat's own waits, applied straight to the view rather than through the event queue:
       * this is a fact about the player's own hand, so holding it behind another seat's dwell would
       * only make the strip lag the tile they just discarded.
       */
      waits: (waits) => {
        this._view.update((view) => (view === null ? view : { ...view, myWaits: waits }));
      },
    });
  }

  detach(): void {
    this.teardown?.();
    this.teardown = null;
    this.source = null;
    this.queue.clear();
    this._view.set(null);
    this._prompt.set(null);
    this._tableId.set(null);
    this._seat.set(null);
    this._lastAgari.set(null);
    this._lastRyuukyoku.set(null);
    this._gameEnd.set(null);
    this._uraIndicators.set([]);
    this._preSelection.set(NO_PRESELECTION);
    this._actionError.set(null);
    this._scoreDeltas.set([]);
    this.lastSeq = null;
  }

  // -------------------------------------------------------------------------
  // Sequencing
  // -------------------------------------------------------------------------

  /**
   * `seq` is per game and starts at 1. A repeat is dropped. A gap cannot happen with a table in the
   * same tab, so one is a bug: the store re-adopts the source's current view rather than show a
   * board that has silently skipped something.
   */
  private ingest(seq: number, event: GameEvent): void {
    if (this.lastSeq !== null) {
      if (seq <= this.lastSeq) return;
      if (seq > this.lastSeq + 1) {
        this.resync();
        return;
      }
    }
    this.lastSeq = seq;
    this.queue.push(event, seq);
  }

  private resync(): void {
    const source = this.source;
    if (source === null) return;
    this.queue.clear();
    this.lastSeq = source.currentSeq;
    this._view.set({
      ...source.viewFor(source.seat),
      seq: source.currentSeq,
      lastEventSeq: source.currentSeq,
    });
    this._prompt.set(source.promptFor(source.seat));
  }

  /** The one place an event reaches the view. */
  private commit(event: GameEvent, seq: number): void {
    const tableId = this._tableId() ?? '';
    const next = applyEvent(this._view(), event, { tableId, mySeat: this.mySeat() });
    if (next !== null) this._view.set({ ...next, seq, lastEventSeq: seq });
    this._lastEvent.set(event);

    switch (event.t) {
      case 'hand-start':
        this._lastAgari.set(null);
        this._lastRyuukyoku.set(null);
        this._scoreDeltas.set([]);
        this._uraIndicators.set([]);
        this._handTransition.set(true);
        this.scheduler.schedule(() => this._handTransition.set(false), 400);
        break;
      case 'agari':
        this._lastAgari.set(event);
        this._scoreDeltas.set(showable(event.scoreDeltas));
        this._uraIndicators.set(event.uraIndicators ?? []);
        this.clearPreSelection();
        break;
      case 'ryuukyoku':
        this._lastRyuukyoku.set(event);
        this._scoreDeltas.set(showable(event.scoreDeltas));
        this.clearPreSelection();
        break;
      case 'hand-end':
        this.clearPreSelection();
        break;
      case 'game-end':
        this._gameEnd.set({ placements: event.placements, seed: event.seed });
        this.clearPreSelection();
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Acting
  // -------------------------------------------------------------------------

  /**
   * Answer the outstanding prompt.
   *
   * The `promptId` is what makes a double-click or a late click harmless: the table refuses a
   * stale one rather than apply it to a state it no longer describes.
   */
  async submit(action: ClientAction): Promise<string | null> {
    const prompt = this._prompt();
    const source = this.source;
    if (prompt === null || source === null || !this.canAct()) return null;

    // Clear optimistically: the button set belongs to a decision that has now been made, and a
    // second click on a still-rendered bar is the exact double-submit `promptId` exists to stop.
    this._prompt.set(null);

    const rejection = await source.submit(prompt.promptId, action);
    if (rejection === null || rejection === 'STALE_PROMPT') {
      // A stale prompt is expected: the window closed under us, and the table's own prompt
      // lifecycle is the truth.
      this._actionError.set(null);
      return rejection;
    }
    this._actionError.set(`That move was refused (${rejection}).`);
    // Something we believed about the game was wrong; the table's own view is the cheapest repair.
    this.resync();
    return rejection;
  }

  /**
   * "Continue" on a result: release the queue's hold so the game moves on, and put the result
   * away. The overlay is driven by the last result rather than by the hold, because the last hand
   * of a game has nothing after it to clear it.
   */
  dismissOverlay(): void {
    this.queue.dismiss();
    this._lastAgari.set(null);
    this._lastRyuukyoku.set(null);
  }

  // -------------------------------------------------------------------------
  // Pre-selection
  // -------------------------------------------------------------------------

  togglePreSelection(key: keyof PreSelection): void {
    this._preSelection.update((current) => ({ ...current, [key]: !current[key] }));
    const prompt = this._prompt();
    if (prompt !== null) this.tryPreSelection(prompt);
  }

  clearPreSelection(): void {
    this._preSelection.set(NO_PRESELECTION);
  }

  /**
   * Fire an armed auto-button the instant a matching prompt arrives.
   *
   * Order matters and is not negotiable: a win is never skipped by an auto-pass, and
   * auto-tsumogiri stands down for anything the player would want to see — a win, or the
   * nine-terminals abort, both of which are decisions and not turns.
   */
  private tryPreSelection(prompt: Prompt): void {
    const armed = this._preSelection();
    const options = prompt.options;
    const has = (type: ClientAction['type']): boolean =>
      options.some((option) => option.type === type);

    if (armed.autoWin) {
      const win = options.find((option) => option.type === 'tsumo' || option.type === 'ron');
      if (win !== undefined) {
        void this.submit(win as ClientAction);
        return;
      }
    }
    if (armed.autoPass && has('pass') && !has('tsumo') && !has('ron')) {
      void this.submit({ type: 'pass' });
      return;
    }
    if (armed.autoTsumogiri && !has('tsumo') && !has('ron') && !has('kyuushu')) {
      const drawn = this.myDrawn();
      const tsumogiri = options.find(
        (option) => option.type === 'discard' && option.tile === drawn && option.riichi !== true,
      );
      if (tsumogiri !== undefined) void this.submit(tsumogiri as ClientAction);
    }
  }
}

function showable(deltas: readonly number[]): (number | null)[] {
  return deltas.map((delta) => (delta === 0 ? null : delta));
}
