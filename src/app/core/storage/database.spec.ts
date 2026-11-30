import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import { allRecords, done, getRecord, openDatabase, putRecord } from './database';
import { DB_NAME, DB_VERSION, MIGRATIONS, STORE_NAMES } from './schema';
import type { GameRecord, Migration } from './schema';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from './storage.service';

/**
 * The storage layer (M0.13): the v1 schema, the migration harness, and the persistence request.
 *
 * Every case gets its own in-memory `IDBFactory`, so no test can see another's database.
 */

function game(id: string, overrides: Partial<GameRecord> = {}): GameRecord {
  return {
    id,
    seed: `seed-${id}`,
    config: { length: 'tonpuusen', botLevel: 'normal', coachMode: 'silent', fastBots: false },
    humanSeat: 0,
    status: 'in_progress',
    createdAt: 1,
    updatedAt: 1,
    actions: [{ seat: 0, action: { type: 'draw' } }],
    takebacks: 0,
    ...overrides,
  };
}

describe('mahjong-trainer schema v1', () => {
  it('creates the six stores of SPEC §5.4 with their keys', async () => {
    const db = await openDatabase({ factory: new IDBFactory() });

    expect(db.name).toBe(DB_NAME);
    expect(db.version).toBe(1);
    expect(DB_VERSION).toBe(1);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());

    const transaction = db.transaction([...STORE_NAMES], 'readonly');
    expect(transaction.objectStore('games').keyPath).toBe('id');
    expect([...transaction.objectStore('games').indexNames].sort()).toEqual([
      'createdAt',
      'status',
    ]);
    expect(transaction.objectStore('decisions').keyPath).toBe('id');
    expect([...transaction.objectStore('decisions').indexNames]).toEqual(['gameId']);
    expect(transaction.objectStore('attempts').keyPath).toBe('id');
    expect(transaction.objectStore('srsCards').keyPath).toBe('id');
    expect([...transaction.objectStore('srsCards').indexNames]).toEqual(['dueAt']);
    expect(transaction.objectStore('curatedProgress').keyPath).toEqual(['setId', 'itemId']);
    expect(transaction.objectStore('meta').keyPath).toBe('key');

    // The migration stamps when this browser's database was made.
    const created = await getRecord(db, 'meta', 'createdAt');
    expect(typeof created?.value).toBe('number');
    db.close();
  });

  it('round-trips a game record', async () => {
    const db = await openDatabase({ factory: new IDBFactory() });
    await putRecord(db, 'games', game('g1'));
    expect(await getRecord(db, 'games', 'g1')).toEqual(game('g1'));
    expect(await allRecords(db, 'games', 'status', 'in_progress')).toHaveLength(1);
    db.close();
  });
});

describe('the migration harness', () => {
  /** A future v2, of the kind a real one would be: a new index and a field rewritten in place. */
  const toV2: Migration = (_db, transaction) => {
    const games = transaction.objectStore('games');
    games.createIndex('finishedAt', 'finishedAt');
    const cursor = games.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (current === null) return;
      const record = current.value as GameRecord & { migrated?: number };
      current.update({ ...record, migrated: 2 });
      current.continue();
    };
  };

  it('upgrades a fixture database from v1, keeping its data', async () => {
    const factory = new IDBFactory();
    // The fixture: a v1 database with two games in it, made by the shipped code.
    const v1 = await openDatabase({ factory });
    await putRecord(v1, 'games', game('a'));
    await putRecord(v1, 'games', game('b', { status: 'finished', finishedAt: 5 }));
    v1.close();

    const v2 = await openDatabase({ factory, migrations: [...MIGRATIONS, toV2] });
    expect(v2.version).toBe(2);
    const games = await allRecords(v2, 'games');
    expect(games.map((record) => record.id).sort()).toEqual(['a', 'b']);
    expect(games.every((record) => (record as { migrated?: number }).migrated === 2)).toBe(true);
    const finished = await done(
      v2.transaction('games').objectStore('games').index('finishedAt').getAll(),
    );
    expect(finished.map((record) => (record as GameRecord).id)).toEqual(['b']);
    v2.close();
  });

  it('walks a fresh browser up every step, in order', async () => {
    const seen: number[] = [];
    const step =
      (n: number): Migration =>
      (db, transaction) => {
        seen.push(n);
        MIGRATIONS[n]?.(db, transaction);
      };
    const db = await openDatabase({ factory: new IDBFactory(), migrations: [step(0), step(1)] });
    expect(seen).toEqual([0, 1]);
    expect(db.version).toBe(2);
    db.close();
  });

  it('leaves the old version and its data alone when a step throws', async () => {
    const factory = new IDBFactory();
    const v1 = await openDatabase({ factory });
    await putRecord(v1, 'games', game('kept'));
    v1.close();

    const broken: Migration = () => {
      throw new Error('a bad migration');
    };
    await expect(openDatabase({ factory, migrations: [...MIGRATIONS, broken] })).rejects.toThrow();

    const again = await openDatabase({ factory });
    expect(again.version).toBe(1);
    expect(await getRecord(again, 'games', 'kept')).toEqual(game('kept'));
    again.close();
  });
});

describe('StorageService', () => {
  function setup(persist: () => Promise<boolean>): StorageService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: IDB_FACTORY, useValue: factory },
        { provide: STORAGE_MANAGER, useValue: { persist } as unknown as StorageManager },
      ],
    });
    return TestBed.inject(StorageService);
  }

  let factory: IDBFactory;
  beforeEach(() => {
    factory = new IDBFactory();
  });

  it('asks the browser to keep the data exactly once, across reloads', async () => {
    const persist = vi.fn(() => Promise.resolve(true));

    const first = setup(persist);
    expect(await first.ensurePersistence()).toEqual({ askedAt: expect.any(Number), granted: true });
    await first.ensurePersistence();
    (await first.db()).close();

    // A reload: a new service over the same browser storage.
    const second = setup(persist);
    expect((await second.ensurePersistence())?.granted).toBe(true);

    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('records a refusal, and does not ask again after one', async () => {
    const persist = vi.fn(() => Promise.resolve(false));
    const service = setup(persist);
    expect((await service.ensurePersistence())?.granted).toBe(false);
    (await service.db()).close();
    await setup(persist).ensurePersistence();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('finds the most recently played unfinished game', async () => {
    const service = setup(() => Promise.resolve(true));
    await service.putGame(game('old', { updatedAt: 1 }));
    await service.putGame(game('new', { updatedAt: 9 }));
    await service.putGame(game('done', { status: 'finished', updatedAt: 20 }));

    expect((await service.unfinishedGame())?.id).toBe('new');
    expect((await service.listGames()).map((record) => record.id)).toHaveLength(3);
    await service.deleteGame('new');
    expect((await service.unfinishedGame())?.id).toBe('old');
  });
});
