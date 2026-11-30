import { Injectable, inject, signal } from '@angular/core';

import type { ClientAction, Seat } from '@contracts/actions';
import type { PlayerView, Prompt } from '@contracts/views';

import { SettingsService } from '@core/settings/settings.service';
import type { GameRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { GameStore } from './state/game.store';
import type { GameSource, GameSourceListener } from './state/game.store';
import { LocalTable, seatFor } from './table/local-table';
import type { LocalTableOptions } from './table/local-table';

export type PlayStatus = 'idle' | 'loading' | 'playing' | 'failed';

export { seatFor };

export interface OpenOptions {
  /** Start a new game from this seed, even if another is unfinished. */
  seed?: string;
  /** Start a new game with a fresh seed, even if another is unfinished. */
  fresh?: boolean;
}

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
 */
@Injectable({ providedIn: 'root' })
export class PlayService {
  private readonly storage = inject(StorageService);
  private readonly settings = inject(SettingsService);
  private readonly store = inject(GameStore);

  private readonly _status = signal<PlayStatus>('idle');
  private readonly _error = signal<string | null>(null);
  private readonly _gameId = signal<string | null>(null);

  readonly status = this._status.asReadonly();
  readonly error = this._error.asReadonly();
  readonly gameId = this._gameId.asReadonly();

  private source: TableSource | null = null;
  private record: GameRecord | null = null;
  private dirty = false;
  private writing: Promise<void> | null = null;
  private opening = 0;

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
        record = this.newRecord(options.seed ?? randomSeed());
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

  /** Stop the table (bots stop thinking) and let go of the store. The record stays as it is. */
  close(): void {
    this.source?.table.dispose();
    this.source = null;
    this.record = null;
    this._gameId.set(null);
    this.store.detach();
    this._status.set('idle');
  }

  /** Resolves once every action so far has been written. */
  async flushed(): Promise<void> {
    while (this.writing !== null) await this.writing;
  }

  // -------------------------------------------------------------------------

  private newRecord(seed: string): GameRecord {
    const settings = this.settings.settings();
    const now = Date.now();
    return {
      id: globalThis.crypto.randomUUID(),
      seed,
      config: {
        length: 'tonpuusen',
        botLevel: settings.botLevel,
        coachMode: settings.coachMode,
        fastBots: settings.fastBots,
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
    const source = new TableSource(
      {
        gameId: record.id,
        seed: record.seed,
        length: record.config.length,
        humanSeat: record.humanSeat,
        botLevel: record.config.botLevel,
        // Read live rather than from the record: it changes how long bots pretend to think, never
        // what they play, so the setting applies to a resumed game too.
        fastBots: this.settings.fastBots(),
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
    hooks: Pick<NonNullable<LocalTableOptions['listener']>, 'action' | 'ended' | 'failed'>,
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
