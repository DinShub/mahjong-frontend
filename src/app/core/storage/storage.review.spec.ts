import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import type { DecisionRecord, GameRecord, SrsCardRecord } from './schema';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from './storage.service';

/**
 * S06 regression review — `StorageService.recordDecision` / `takeBack` / `deleteGame` /
 * `decisionsFor` (M4.2, M4.4, M4.6) over fake IndexedDB.
 */

function decision(gameId: string, actionIndex: number): DecisionRecord {
  return {
    id: `${gameId}:${String(actionIndex)}`,
    gameId,
    actionIndex,
    kind: 'discard',
    choice: { type: 'discard', tile: '1m' },
    verdicts: [],
    verdict: null,
    at: actionIndex,
  };
}

function game(id: string): GameRecord {
  return {
    id,
    seed: id,
    config: { length: 'one-hand', botLevel: 'normal', coachMode: 'flag-live', fastBots: true },
    humanSeat: 0,
    status: 'in_progress',
    createdAt: 1,
    updatedAt: 1,
    actions: [],
    takebacks: 0,
  };
}

describe('StorageService decisions (review)', () => {
  let storage: StorageService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: IDB_FACTORY, useValue: new IDBFactory() },
        {
          provide: STORAGE_MANAGER,
          useValue: { persist: () => Promise.resolve(true) } as unknown as StorageManager,
        },
      ],
    });
    storage = TestBed.inject(StorageService);
  });

  it('GUARD: a card update that throws stores neither the decision nor the card, and rethrows', async () => {
    const failure = new Error('bad card');
    await expect(
      storage.recordDecision({
        decision: decision('g', 3),
        card: {
          id: 'game:g:3',
          update: (): SrsCardRecord => {
            throw failure;
          },
        },
      }),
    ).rejects.toBe(failure);
    expect(await storage.decisionsFor('g')).toEqual([]);
    expect(await storage.allCards()).toEqual([]);
  });

  it("GUARD: takeBack forgets exactly this game's decisions from the index on, in order, and writes the cut game", async () => {
    await storage.putGame(game('g'));
    await storage.putGame(game('g2'));
    // Written out of order, and with ids that sort as strings ("g:10" < "g:2").
    for (const index of [10, 2, 7, 1, 12])
      await storage.recordDecision({ decision: decision('g', index) });
    for (const index of [1, 7, 12])
      await storage.recordDecision({ decision: decision('g2', index) });
    expect((await storage.decisionsFor('g')).map((d) => d.actionIndex)).toEqual([1, 2, 7, 10, 12]);

    await storage.takeBack({ ...game('g'), takebacks: 1, actions: [] }, 7);

    expect((await storage.decisionsFor('g')).map((d) => d.actionIndex)).toEqual([1, 2]);
    expect((await storage.decisionsFor('g2')).map((d) => d.actionIndex)).toEqual([1, 7, 12]);
    expect((await storage.getGame('g'))?.takebacks).toBe(1);
  });
});
