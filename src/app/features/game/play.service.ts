import { Injectable, computed, inject, signal } from '@angular/core';

import type { Hint } from '@coach/game.js';
import { isFault } from '@coach/verdict.js';
import type { Verdict } from '@coach/verdict.js';
import type { Action, BotLevel, ClientAction, GameLength, Seat } from '@contracts/actions';
import type { PlayerView, Prompt } from '@contracts/views';

import { SettingsService } from '@core/settings/settings.service';
import type { CoachMode, GameRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { GameCoachService } from './game-coach.service';
import { GameStore } from './state/game.store';
import type { GameSource, GameSourceListener } from './state/game.store';
import { LocalTable, seatFor } from './table/local-table';
import type { HumanDecision, LocalTableOptions } from './table/local-table';

export type PlayStatus = 'idle' | 'loading' | 'playing' | 'failed';

export { seatFor };

/** **[M4.1]** What the setup screen chooses for one game (`SPEC.md` §7.3). */
export interface GameSetup {
  length: GameLength;
  botLevel: BotLevel;
  coachMode: CoachMode;
  fastBots: boolean;
}

export interface OpenOptions {
  /** Start a new game from this seed, even if another is unfinished. */
  seed?: string;
  /** Start a new game with a fresh seed, even if another is unfinished. */
  fresh?: boolean;
  /** A new game's setup; anything left out comes from Settings. */
  setup?: Partial<GameSetup>;
}

/** **[M4.4]** A flagged decision, waiting on *Take it back* or *Keep playing*. */
export interface CoachFlag {
  actionIndex: number;
  chosen: Action;
  verdict: Verdict;
  explanation: string | null;
}

/** **[M4.3]** The hint for one prompt. */
export type HintState =
  | { status: 'loading'; promptId: string }
  | { status: 'ready'; promptId: string; hint: Hint }
  | { status: 'failed'; promptId: string; message: string };

/**
 * The game being played in this tab: a `LocalTable`, its stored record, and the store it feeds.
 *
 * `SPEC.md` §5.3. A game is event-sourced — its seed, its config and its action list — and the
 * list is written to IndexedDB after every action, so a reload rebuilds the table from the record
 * and carries on from the same point (AC-G2).
 *
 * **Writes are coalesced, never skipped.** One write is in flight at a time; actions that land
 * while it is running are written by the next one. Every write stores a prefix of the log that
 * ends on an action boundary, so whatever the browser has when the tab dies is a game that
 * replays — at worst a few bot moves earlier than the screen showed, and those bots play the same
 * moves again because their randomness is keyed to the position (`LocalTable`, `KeyedRandom`).
 *
 * **[M4.2–M4.4] The coach.** Every human decision is graded in the worker and stored, whatever the
 * mode (A11), so review has a verdict for each. In *flag every mistake* the table is held after the
 * human answers until the grade is back: a fault shows the coach bubble while nothing else moves,
 * and *Take it back* cuts the log to before the decision and deals the position again.
 */
@Injectable({ providedIn: 'root' })
export class PlayService {
  private readonly storage = inject(StorageService);
  private readonly settings = inject(SettingsService);
  private readonly store = inject(GameStore);
  private readonly gameCoach = inject(GameCoachService);

  private readonly _status = signal<PlayStatus>('idle');
  private readonly _error = signal<string | null>(null);
  private readonly _gameId = signal<string | null>(null);
  private readonly _record = signal<GameRecord | null>(null);
  private readonly _flag = signal<CoachFlag | null>(null);
  private readonly _hint = signal<HintState | null>(null);
  private readonly _coachError = signal<string | null>(null);

  readonly status = this._status.asReadonly();
  readonly error = this._error.asReadonly();
  readonly gameId = this._gameId.asReadonly();
  /** The coach mode of the game being played; `silent` when there is none. */
  readonly coachMode = computed<CoachMode>(() => this._record()?.config.coachMode ?? 'silent');
  /** A take-back has been used: the game is a `practice` game (A25). */
  readonly practice = computed(() => (this._record()?.takebacks ?? 0) > 0);
  readonly length = computed<GameLength | null>(() => this._record()?.config.length ?? null);
  readonly flag = this._flag.asReadonly();
  readonly hint = this._hint.asReadonly();
  /**
   * The coach could not grade (or store) the last decision. The game goes on; review grades it
   * later. Cleared by the next grade, and never set in *silent*.
   */
  readonly coachError = this._coachError.asReadonly();

  private source: TableSource | null = null;
  private record: GameRecord | null = null;
  private dirty = false;
  private writing: Promise<void> | null = null;
  private opening = 0;
  /** Bumped whenever the table is replaced, so a grade that comes back late is dropped. */
  private epoch = 0;
  private grading: Promise<unknown> = Promise.resolve();

  /**
   * Resume the unfinished game, or start a new one. With `seed` or `fresh`, always a new one, and
   * whatever was unfinished is marked abandoned.
   */
  async open(options: OpenOptions = {}): Promise<void> {
    const attempt = ++this.opening;
    this.close();
    this._status.set('loading');
    this._error.set(null);

    try {
      await this.flushed();
      const unfinished = await this.storage.unfinishedGame();
      if (attempt !== this.opening) return;

      let record: GameRecord;
      if (unfinished !== undefined && options.seed === undefined && options.fresh !== true) {
        record = unfinished;
      } else {
        if (unfinished !== undefined) {
          await this.storage.putGame({ ...unfinished, status: 'abandoned', updatedAt: Date.now() });
        }
        record = this.newRecord(options.seed ?? randomSeed(), options.setup ?? {});
        await this.storage.putGame(record);
        // The first game is the first thing worth keeping: ask the browser to keep it (A20).
        void this.storage.ensurePersistence();
      }
      if (attempt !== this.opening) return;
      this.play(record);
    } catch (error) {
      if (attempt !== this.opening) return;
      this._status.set('failed');
      this._error.set(describe(error));
    }
  }

  /**
   * Whether there is a game to resume. A bare `/play` with nothing to resume goes to the setup
   * screen rather than dealing a game nobody chose (S06 review, C1). If storage cannot answer,
   * `true`: `open()` then shows the failure.
   */
  async hasUnfinished(): Promise<boolean> {
    try {
      await this.flushed();
      return (await this.storage.unfinishedGame()) !== undefined;
    } catch {
      return true;
    }
  }

  /** Stop the table (bots stop thinking) and let go of the store. The record stays as it is. */
  close(): void {
    this.epoch++;
    this.source?.table.dispose();
    this.source = null;
    this.record = null;
    this._record.set(null);
    this._gameId.set(null);
    this._flag.set(null);
    this._hint.set(null);
    this._coachError.set(null);
    this.store.detach();
    this._status.set('idle');
  }

  /** Resolves once every action so far has been written. */
  async flushed(): Promise<void> {
    while (this.writing !== null) await this.writing;
  }

  /** Resolves once every decision so far has been graded and stored (or has failed to be). */
  async graded(): Promise<void> {
    let current: Promise<unknown>;
    do {
      current = this.grading;
      await current;
    } while (current !== this.grading);
  }

  // -------------------------------------------------------------------------
  // The coach (M4.3, M4.4)
  // -------------------------------------------------------------------------

  /** **[M4.3]** Ask for a hint on the prompt the human owes. Once per prompt. */
  async requestHint(): Promise<void> {
    const source = this.source;
    const record = this.record;
    if (source === null || record?.config.coachMode !== 'hint-on-request') return;
    const prompt = source.promptFor(source.seat);
    if (prompt === null) return;
    const current = this._hint();
    if (current !== null && current.promptId === prompt.promptId && current.status !== 'failed') {
      return;
    }
    const promptId = prompt.promptId;
    // Prompt ids start again at `p1` on every table: an answer for an old table is not this one's.
    const epoch = this.epoch;
    const stillAsked = (): boolean => epoch === this.epoch && this._hint()?.promptId === promptId;
    this._hint.set({ status: 'loading', promptId });
    try {
      const hint = await this.gameCoach.hint(source.viewFor(source.seat), prompt.options);
      if (stillAsked()) this._hint.set({ status: 'ready', promptId, hint });
    } catch (error) {
      if (stillAsked()) {
        this._hint.set({ status: 'failed', promptId, message: describe(error) });
      }
    }
  }

  /** **[M4.4]** Carry on after a flag, mistake and all. */
  keepPlaying(): void {
    if (this._flag() === null) return;
    this._flag.set(null);
    this.source?.table.release();
  }

  /**
   * **[M4.4]** Undo the flagged decision: the log cut to just before it, the decisions from there
   * forgotten, and the table dealt again from the shorter log, so the human is asked the same
   * question again. The game is a `practice` game from now on (`takebacks > 0`). The card the
   * mistake made stays (A6b).
   */
  async takeBack(): Promise<void> {
    const flag = this._flag();
    const record = this.record;
    if (flag === null || record === null) return;
    this._flag.set(null);
    this.epoch++;
    this.source?.table.dispose();
    this.source = null;
    this.store.detach();
    // Nothing still being written may land after the cut: the old log, or the flagged decision.
    await this.flushed();
    await this.graded();

    const next: GameRecord = {
      ...record,
      actions: record.actions.slice(0, flag.actionIndex),
      takebacks: record.takebacks + 1,
      updatedAt: Date.now(),
    };
    try {
      await this.storage.takeBack(next, flag.actionIndex);
    } catch (error) {
      this._status.set('failed');
      this._error.set(describe(error));
      return;
    }
    if (this.record !== record) return;
    this.play(next);
  }

  // -------------------------------------------------------------------------

  private newRecord(seed: string, setup: Partial<GameSetup>): GameRecord {
    const settings = this.settings.settings();
    const now = Date.now();
    return {
      id: globalThis.crypto.randomUUID(),
      seed,
      config: {
        length: setup.length ?? 'tonpuusen',
        botLevel: setup.botLevel ?? settings.botLevel,
        coachMode: setup.coachMode ?? settings.coachMode,
        fastBots: setup.fastBots ?? settings.fastBots,
      },
      humanSeat: seatFor(seed),
      status: 'in_progress',
      createdAt: now,
      updatedAt: now,
      actions: [],
      takebacks: 0,
    };
  }

  private play(record: GameRecord): void {
    this.record = record;
    this._record.set(record);
    this._hint.set(null);
    if (record.config.coachMode === 'flag-live') this.gameCoach.warmUp();
    const source = new TableSource(
      {
        gameId: record.id,
        seed: record.seed,
        length: record.config.length,
        humanSeat: record.humanSeat,
        botLevel: record.config.botLevel,
        // The game's own choice (setup, M4.1): it changes how long bots pretend to think, never
        // what they play.
        fastBots: record.config.fastBots,
        actions: record.actions,
      },
      {
        action: (entry, index) => {
          if (this.record !== record) return;
          // The log is append-only; a resumed table reports only what it plays from here on.
          if (index !== record.actions.length) return;
          record.actions.push(entry);
          this.save(record);
        },
        decision: (decision) => {
          if (this.record !== record) return;
          this.onDecision(record, source, decision);
        },
        ended: ({ placements }) => {
          if (this.record !== record) return;
          record.status = 'finished';
          record.finishedAt = Date.now();
          record.result = { placements };
          this.save(record);
        },
        failed: (error) => {
          if (this.record !== record) return;
          this._status.set('failed');
          this._error.set(describe(error));
        },
      },
    );
    this.source = source;
    this._gameId.set(record.id);
    this.store.attach(source);
    this._status.set('playing');
    source.table.start();
  }

  /**
   * Every decision is graded and stored (A11). In *flag every mistake* the table waits for the
   * grade; a fault raises the flag, anything else lets the table go on.
   */
  private onDecision(record: GameRecord, source: TableSource, decision: HumanDecision): void {
    const flagging = record.config.coachMode === 'flag-live';
    if (flagging) source.table.hold();

    const hintState = this._hint();
    const hint =
      hintState?.status === 'ready' && hintState.promptId === decision.view.pendingPrompt?.promptId
        ? hintState.hint.best
        : undefined;
    this._hint.set(null);

    const epoch = this.epoch;
    // Silent means no coach on screen during play (AC-G3), not even to say it is unwell.
    const speaks = record.config.coachMode !== 'silent';
    const job = this.gameCoach
      .grade(record.id, decision, { hint })
      .then(({ result, storeError }) => {
        if (epoch !== this.epoch) return;
        // Graded again: an earlier "could not grade that move" is about a move long gone (R4).
        this._coachError.set(
          storeError === undefined || !speaks
            ? null
            : `That move's verdict could not be saved (${describe(storeError)}). Review will grade it again.`,
        );
        if (!flagging) return;
        const first = result.verdicts[0];
        // An answer that ended the hand has its result on the table already: a take-back would
        // replay a position whose hidden tiles were just shown, and the result's overlay would sit
        // over the flag. The verdict is stored and carded like any other; review shows it (C2).
        if (first !== undefined && isFault(first.grade) && !source.table.handOver) {
          this._flag.set({
            actionIndex: decision.actionIndex,
            chosen: decision.chosen,
            verdict: first,
            explanation: result.explanation,
          });
        } else {
          source.table.release();
        }
      })
      .catch((error: unknown) => {
        if (epoch !== this.epoch) return;
        // A coach that cannot answer must never leave the game stuck behind a hold.
        if (speaks) this._coachError.set(`The coach could not grade that move: ${describe(error)}`);
        if (flagging) source.table.release();
      });
    this.grading = this.grading.then(() => job);
  }

  private save(record: GameRecord): void {
    this.dirty = true;
    if (this.writing !== null) return;
    this.writing = (async () => {
      while (this.dirty) {
        this.dirty = false;
        record.updatedAt = Date.now();
        await this.storage.putGame(record);
      }
    })()
      .catch((error: unknown) => {
        // A full disk or a revoked permission: the game goes on, but the player must know a reload
        // would lose it.
        this._error.set(`This game is not being saved: ${describe(error)}`);
      })
      .finally(() => {
        this.writing = null;
      });
  }
}

/**
 * A `LocalTable` presented as a `GameSource`: the table has one listener, the store wants to
 * subscribe and unsubscribe, and the service wants the log and the ending. This fans out.
 */
class TableSource implements GameSource {
  readonly table: LocalTable;
  private readonly listeners = new Set<GameSourceListener>();

  constructor(
    options: Omit<LocalTableOptions, 'listener'>,
    hooks: Pick<
      NonNullable<LocalTableOptions['listener']>,
      'action' | 'decision' | 'ended' | 'failed'
    >,
  ) {
    this.table = new LocalTable({
      ...options,
      listener: {
        ...hooks,
        event: (seq, event) => {
          for (const listener of this.listeners) listener.event(seq, event);
        },
        prompt: (prompt) => {
          for (const listener of this.listeners) listener.prompt(prompt);
        },
        promptCancelled: (promptId) => {
          for (const listener of this.listeners) listener.promptCancelled(promptId);
        },
        waits: (waits) => {
          for (const listener of this.listeners) listener.waits(waits);
        },
      },
    });
  }

  get gameId(): string {
    return this.table.gameId;
  }

  get seat(): Seat {
    return this.table.humanSeat ?? 0;
  }

  get currentSeq(): number {
    return this.table.currentSeq;
  }

  viewFor(seat: Seat): PlayerView {
    return this.table.viewFor(seat);
  }

  promptFor(seat: Seat): Prompt | null {
    return this.table.promptFor(seat);
  }

  subscribe(listener: GameSourceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  submit(promptId: string, action: ClientAction): Promise<string | null> {
    return this.table.submit(promptId, action);
  }
}

/** Twelve hex digits: short enough to read out, far too many to collide in one browser. */
function randomSeed(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
