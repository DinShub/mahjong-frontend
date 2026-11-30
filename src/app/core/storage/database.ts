/**
 * Opening `mahjong-trainer` and running its migrations, as a few promise helpers over the raw
 * IndexedDB API.
 *
 * No wrapper library: `SPEC.md` §9 allows exactly one new runtime dependency (the Claude SDK), and
 * the part of IndexedDB this app uses — open, get, put, delete, getAll by index — is a page of
 * code. Everything here is plain TypeScript over an injected `IDBFactory`, so the tests can hand
 * each case a fresh in-memory factory and never share a database.
 */

import { DB_NAME, MIGRATIONS } from './schema';
import type { Migration, StoreName, StoreRecords } from './schema';

export interface OpenOptions {
  factory?: IDBFactory;
  name?: string;
  /** Defaults to the shipped list. A test appends a future step to prove the harness runs it. */
  migrations?: readonly Migration[];
}

/**
 * Open the database at the version the migration list implies, upgrading it on the way.
 *
 * `blocked` (another tab holds the old version open) rejects rather than hanging: the caller shows
 * an error and the other tab's `versionchange` handler closes its connection, so a retry works.
 */
export function openDatabase(options: OpenOptions = {}): Promise<IDBDatabase> {
  const factory = options.factory ?? globalThis.indexedDB;
  const migrations = options.migrations ?? MIGRATIONS;
  const name = options.name ?? DB_NAME;
  if (factory === undefined) {
    return Promise.reject(new Error('This browser has no IndexedDB, so nothing can be saved.'));
  }

  return new Promise((resolve, reject) => {
    const request = factory.open(name, migrations.length);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;
      if (transaction === null) return;
      const from = event.oldVersion;
      const to = event.newVersion ?? migrations.length;
      for (let version = from; version < to; version++) {
        const migrate = migrations[version];
        if (migrate === undefined) {
          transaction.abort();
          return;
        }
        migrate(db, transaction);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      // A newer tab wants to upgrade: get out of its way instead of blocking it forever.
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
    request.onerror = () => {
      reject(request.error ?? new Error(`Could not open ${name}`));
    };
    request.onblocked = () => {
      reject(new Error('The game data is open in another tab that has not upgraded yet.'));
    };
  });
}

/** Resolve a request. */
export function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

/** Resolve when a transaction has committed — the only point at which a write is durable. */
export function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    };
  });
}

export async function getRecord<S extends StoreName>(
  db: IDBDatabase,
  store: S,
  key: IDBValidKey,
): Promise<StoreRecords[S] | undefined> {
  const transaction = db.transaction(store, 'readonly');
  return (await done(transaction.objectStore(store).get(key))) as StoreRecords[S] | undefined;
}

export async function putRecord<S extends StoreName>(
  db: IDBDatabase,
  store: S,
  record: StoreRecords[S],
): Promise<void> {
  const transaction = db.transaction(store, 'readwrite');
  transaction.objectStore(store).put(record);
  await committed(transaction);
}

export async function deleteRecord(
  db: IDBDatabase,
  store: StoreName,
  key: IDBValidKey,
): Promise<void> {
  const transaction = db.transaction(store, 'readwrite');
  transaction.objectStore(store).delete(key);
  await committed(transaction);
}

export async function allRecords<S extends StoreName>(
  db: IDBDatabase,
  store: S,
  index?: string,
  query?: IDBValidKey | IDBKeyRange,
): Promise<StoreRecords[S][]> {
  const transaction = db.transaction(store, 'readonly');
  const source =
    index === undefined
      ? transaction.objectStore(store)
      : transaction.objectStore(store).index(index);
  return (await done(source.getAll(query))) as StoreRecords[S][];
}
