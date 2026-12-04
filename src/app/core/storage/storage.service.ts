import { Injectable, InjectionToken, inject } from '@angular/core';

import { allRecords, committed, done, getRecord, openDatabase, putRecord } from './database';
import type {
  AttemptRecord,
  CuratedProgressRecord,
  DecisionRecord,
  GameRecord,
  MetaRecord,
  SrsCardRecord,
  StoreName,
} from './schema';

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

/** Delete a game's decisions from `fromIndex` on, inside a transaction that has `decisions`. */
function deleteDecisions(transaction: IDBTransaction, gameId: string, fromIndex: number): void {
  const index = transaction.objectStore('decisions').index('gameId');
  // A bare key is a query of that one key; no `IDBKeyRange` global needed (a test's factory has none).
  const cursor = index.openCursor(gameId);
  cursor.onsuccess = () => {
    const at = cursor.result;
    if (at === null) return;
    if ((at.value as DecisionRecord).actionIndex >= fromIndex) at.delete();
    at.continue();
  };
}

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
   * prompt for it, and a prompt on every game would be a nag. Called at the first moment there is
   * something worth keeping: a game starts, a drill is answered, or a file is imported (**[S08]**:
   * before, only the game, so a learner who only drilled was never asked).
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

  /**
   * **[M4.6]** Delete a game and its decisions, in one transaction. Its cards stay: a card holds
   * its own position (`SPEC.md` §5.4), and a mistake worth practising does not stop being one
   * because the game it came from was tidied away (AC-R5).
   */
  async deleteGame(id: string): Promise<void> {
    const db = await this.db();
    const transaction = db.transaction(['games', 'decisions'], 'readwrite');
    transaction.objectStore('games').delete(id);
    deleteDecisions(transaction, id, 0);
    await committed(transaction);
  }

  /**
   * **[M4.4]** Take back: the game cut to before the decision, and every decision from there on
   * forgotten, in one transaction. Cards stay — the mistake was made, and practising it is the
   * point of the card even though the game no longer contains it.
   */
  async takeBack(record: GameRecord, fromIndex: number): Promise<void> {
    const db = await this.db();
    const transaction = db.transaction(['games', 'decisions'], 'readwrite');
    transaction.objectStore('games').put(record);
    deleteDecisions(transaction, record.id, fromIndex);
    await committed(transaction);
  }

  // -------------------------------------------------------------------------
  // Decisions (M4.2, M4.5)
  // -------------------------------------------------------------------------

  /**
   * One graded decision and the card it makes, in one transaction (the `recordAnswer` pattern):
   * a closed tab never leaves a card with no decision behind it, or a mistake with no card.
   */
  async recordDecision(entry: {
    decision: DecisionRecord;
    card?: {
      id: string;
      update: (stored: SrsCardRecord | undefined) => SrsCardRecord;
    };
  }): Promise<{ card: SrsCardRecord | null }> {
    const db = await this.db();
    const transaction = db.transaction(['decisions', 'srsCards'], 'readwrite');
    let card: SrsCardRecord | null = null;
    let failure: unknown = null;
    const guard =
      (step: () => void): (() => void) =>
      () => {
        try {
          step();
        } catch (error) {
          failure ??= error;
          transaction.abort();
        }
      };
    guard(() => {
      transaction.objectStore('decisions').put(entry.decision);
      const update = entry.card;
      if (update === undefined) return;
      const cards = transaction.objectStore('srsCards');
      const read = cards.get(update.id);
      read.onsuccess = guard(() => {
        card = update.update(read.result as SrsCardRecord | undefined);
        cards.put(card);
      });
    })();
    try {
      await committed(transaction);
    } catch (error) {
      throw failure ?? error;
    }
    if (failure !== null) throw failure;
    return { card };
  }

  /** A game's decisions, in the order they were made. */
  async decisionsFor(gameId: string): Promise<DecisionRecord[]> {
    const decisions = await allRecords(await this.db(), 'decisions', 'gameId', gameId);
    return decisions.sort((a, b) => a.actionIndex - b.actionIndex);
  }

  /** Every stored decision, every game. */
  async allDecisions(): Promise<DecisionRecord[]> {
    return allRecords(await this.db(), 'decisions');
  }

  /** Decisions written in bulk (review fills in any the game did not get round to grading). */
  async putDecisions(decisions: readonly DecisionRecord[]): Promise<void> {
    if (decisions.length === 0) return;
    const db = await this.db();
    const transaction = db.transaction('decisions', 'readwrite');
    const store = transaction.objectStore('decisions');
    for (const decision of decisions) store.put(decision);
    await committed(transaction);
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

  // -------------------------------------------------------------------------
  // Drills (M3.9–M3.11)
  // -------------------------------------------------------------------------

  /**
   * One answered drill, written with what it changes, in one transaction: the attempt, the card
   * it made or moved, and the curated item's best. A tab closed between two separate writes would
   * leave an answer counted with no card, or a card with no answer.
   *
   * The card and the curated best are worked out by `update` from what is stored *inside* the same
   * transaction, so two tabs answering the same card cannot both move it from the same old box.
   * If anything throws, the transaction is aborted and nothing is written.
   */
  async recordAnswer(answer: {
    attempt: AttemptRecord;
    card?: {
      id: string;
      update: (stored: SrsCardRecord | undefined) => SrsCardRecord | null;
    };
    progress?: {
      key: [setId: string, itemId: string];
      update: (stored: CuratedProgressRecord | undefined) => CuratedProgressRecord;
    };
  }): Promise<{ card: SrsCardRecord | null }> {
    const db = await this.db();
    const transaction = db.transaction(['attempts', 'srsCards', 'curatedProgress'], 'readwrite');
    let card: SrsCardRecord | null = null;
    let failure: unknown = null;
    const guard =
      (step: () => void): (() => void) =>
      () => {
        try {
          step();
        } catch (error) {
          failure ??= error;
          transaction.abort();
        }
      };
    guard(() => {
      transaction.objectStore('attempts').put(answer.attempt);
      const { card: cardUpdate, progress } = answer;
      if (cardUpdate !== undefined) {
        const cards = transaction.objectStore('srsCards');
        const read = cards.get(cardUpdate.id);
        read.onsuccess = guard(() => {
          card = cardUpdate.update(read.result as SrsCardRecord | undefined);
          if (card !== null) cards.put(card);
        });
      }
      if (progress !== undefined) {
        const store = transaction.objectStore('curatedProgress');
        const read = store.get(progress.key);
        read.onsuccess = guard(() => {
          store.put(progress.update(read.result as CuratedProgressRecord | undefined));
        });
      }
    })();
    try {
      await committed(transaction);
    } catch (error) {
      throw failure ?? error;
    }
    if (failure !== null) throw failure;
    void this.ensurePersistence();
    return { card };
  }

  /** Every drill answer, oldest first. */
  async listAttempts(): Promise<AttemptRecord[]> {
    return allRecords(await this.db(), 'attempts', 'at');
  }

  async getCard(id: string): Promise<SrsCardRecord | undefined> {
    return getRecord(await this.db(), 'srsCards', id);
  }

  async allCards(): Promise<SrsCardRecord[]> {
    return allRecords(await this.db(), 'srsCards');
  }

  async getCuratedProgress(
    setId: string,
    itemId: string,
  ): Promise<CuratedProgressRecord | undefined> {
    return getRecord(await this.db(), 'curatedProgress', [setId, itemId]);
  }

  /** Every curated item's best, across sets. */
  async allCuratedProgress(): Promise<CuratedProgressRecord[]> {
    return allRecords(await this.db(), 'curatedProgress');
  }

  // -------------------------------------------------------------------------
  // Everything at once (M6.2: export, import, reset — SPEC.md A20, §5.4)
  // -------------------------------------------------------------------------

  /** Every record of every data store, read in one transaction so the copy is of one moment. */
  async readAll(): Promise<DataStores> {
    const db = await this.db();
    const transaction = db.transaction([...DATA_STORES], 'readonly');
    const reads = DATA_STORES.map((store) => done(transaction.objectStore(store).getAll()));
    const [games, decisions, attempts, srsCards, curatedProgress] = await Promise.all(reads);
    return {
      games: games as GameRecord[],
      decisions: decisions as DecisionRecord[],
      attempts: attempts as AttemptRecord[],
      srsCards: srsCards as SrsCardRecord[],
      curatedProgress: curatedProgress as CuratedProgressRecord[],
    };
  }

  /**
   * Replace every data store's contents, in one transaction: every store is emptied and refilled,
   * or — if anything fails — none is touched. `meta` stays: it is about this browser (the
   * persistence answer, when the database was made), not about the learner's practice.
   */
  async replaceAll(stores: DataStores): Promise<void> {
    const db = await this.db();
    const transaction = db.transaction([...DATA_STORES], 'readwrite');
    let failure: unknown = null;
    try {
      for (const name of DATA_STORES) {
        const store = transaction.objectStore(name);
        store.clear();
        for (const record of stores[name]) store.put(record);
      }
    } catch (error) {
      // A record IndexedDB will not take (no key, not cloneable) throws here, synchronously.
      failure = error;
      transaction.abort();
    }
    try {
      await committed(transaction);
    } catch (error) {
      throw failure ?? error;
    }
    // An import is data worth keeping; a reset (every store empty) is not.
    if (DATA_STORES.some((name) => stores[name].length > 0)) void this.ensurePersistence();
  }

  /** **Reset everything**: every data store emptied, in one transaction. */
  clearAll(): Promise<void> {
    return this.replaceAll(emptyStores());
  }
}

/** The stores that hold the learner's practice: everything an export carries. */
export const DATA_STORES = [
  'games',
  'decisions',
  'attempts',
  'srsCards',
  'curatedProgress',
] as const satisfies readonly StoreName[];

export interface DataStores {
  games: GameRecord[];
  decisions: DecisionRecord[];
  attempts: AttemptRecord[];
  srsCards: SrsCardRecord[];
  curatedProgress: CuratedProgressRecord[];
}

export function emptyStores(): DataStores {
  return { games: [], decisions: [], attempts: [], srsCards: [], curatedProgress: [] };
}
