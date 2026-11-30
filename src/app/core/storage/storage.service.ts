import { Injectable, InjectionToken, inject } from '@angular/core';

import { allRecords, deleteRecord, getRecord, openDatabase, putRecord } from './database';
import type { GameRecord, MetaRecord } from './schema';

/** Where the database comes from. The browser's own by default; tests hand in an in-memory one. */
export const IDB_FACTORY = new InjectionToken<IDBFactory | undefined>('IDB_FACTORY', {
  providedIn: 'root',
  factory: () => globalThis.indexedDB,
});

/** The browser's storage manager, injectable for the same reason. */
export const STORAGE_MANAGER = new InjectionToken<StorageManager | undefined>('STORAGE_MANAGER', {
  providedIn: 'root',
  factory: () => globalThis.navigator?.storage,
});

/** What the persistence request came back with, kept in `meta` so it is asked once per browser. */
export interface PersistenceRecord {
  askedAt: number;
  granted: boolean;
}

const PERSISTENCE_KEY = 'persistence';

/**
 * Everything the app keeps, behind one lazily opened IndexedDB connection.
 *
 * The connection opens on first use rather than at boot: the home screen of a first visit has
 * nothing to read, and a browser that refuses IndexedDB (some private modes) should cost the
 * player the save, not the whole app.
 */
@Injectable({ providedIn: 'root' })
export class StorageService {
  private readonly factory = inject(IDB_FACTORY);
  private readonly manager = inject(STORAGE_MANAGER);
  private connection: Promise<IDBDatabase> | null = null;
  private persistenceAsked: Promise<PersistenceRecord | null> | null = null;

  db(): Promise<IDBDatabase> {
    this.connection ??= openDatabase({ factory: this.factory }).catch((error: unknown) => {
      // Do not cache a failure: the usual cause is another tab mid-upgrade, which clears.
      this.connection = null;
      throw error;
    });
    return this.connection;
  }

  // -------------------------------------------------------------------------
  // Persistence (A20)
  // -------------------------------------------------------------------------

  /**
   * Ask the browser not to evict this site's data, once per browser.
   *
   * `SPEC.md` A20. The answer is stored so the question is never repeated — some browsers show a
   * prompt for it, and a prompt on every game would be a nag. Called when the first game starts,
   * which is the first moment there is something worth keeping.
   */
  ensurePersistence(): Promise<PersistenceRecord | null> {
    this.persistenceAsked ??= this.askForPersistence().catch(() => null);
    return this.persistenceAsked;
  }

  private async askForPersistence(): Promise<PersistenceRecord | null> {
    const db = await this.db();
    const stored = await getRecord(db, 'meta', PERSISTENCE_KEY);
    if (stored !== undefined) return stored.value as PersistenceRecord;

    const persist = this.manager?.persist?.bind(this.manager);
    const granted = persist === undefined ? false : await persist().catch(() => false);
    const record: PersistenceRecord = { askedAt: Date.now(), granted };
    await putRecord(db, 'meta', { key: PERSISTENCE_KEY, value: record } satisfies MetaRecord);
    return record;
  }

  // -------------------------------------------------------------------------
  // Games
  // -------------------------------------------------------------------------

  async getGame(id: string): Promise<GameRecord | undefined> {
    return getRecord(await this.db(), 'games', id);
  }

  async putGame(record: GameRecord): Promise<void> {
    await putRecord(await this.db(), 'games', record);
  }

  async deleteGame(id: string): Promise<void> {
    await deleteRecord(await this.db(), 'games', id);
  }

  /** Every game, newest first. */
  async listGames(): Promise<GameRecord[]> {
    const games = await allRecords(await this.db(), 'games');
    return games.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** The most recent game still being played, if any — what *Play* resumes. */
  async unfinishedGame(): Promise<GameRecord | undefined> {
    const open = await allRecords(await this.db(), 'games', 'status', 'in_progress');
    return open.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }
}
