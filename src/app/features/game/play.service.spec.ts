import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import type { ClientAction } from '@contracts/actions';

import { STORAGE_KEY } from '@core/settings/settings.service';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';
import { SCHEDULER, createTestScheduler } from '@core/time/scheduler';

import { PlayService, seatFor } from './play.service';
import { GameStore } from './state/game.store';

/**
 * `PlayService` (M0.14): every action is saved, and a reload resumes the game where it stopped.
 *
 * A "reload" here is what a reload is to the app: a fresh injector — a new service, a new store, a
 * new table — over the same browser storage.
 */
function sorted(tiles: readonly string[] | null | undefined): string[] {
  return [...(tiles ?? [])].sort();
}

describe('PlayService', () => {
  let factory: IDBFactory;
  let scheduler: ReturnType<typeof createTestScheduler>;

  function boot(): { play: PlayService; store: GameStore; storage: StorageService } {
    TestBed.resetTestingModule();
    scheduler = createTestScheduler();
    TestBed.configureTestingModule({
      providers: [
        { provide: IDB_FACTORY, useValue: factory },
        {
          provide: STORAGE_MANAGER,
          useValue: { persist: () => Promise.resolve(true) } as unknown as StorageManager,
        },
        { provide: SCHEDULER, useValue: scheduler },
      ],
    });
    return {
      play: TestBed.inject(PlayService),
      store: TestBed.inject(GameStore),
      storage: TestBed.inject(StorageService),
    };
  }

  /** Let the bots and IndexedDB run, and the board catch up, until `done()` or a timeout. */
  async function until(done: () => boolean, label: string): Promise<void> {
    for (let tick = 0; tick < 2_000; tick++) {
      scheduler.flush();
      if (done()) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  function answer(store: GameStore): Promise<string | null> {
    const prompt = store.prompt()!;
    const choice: ClientAction =
      (prompt.options.find((option) => option.type === 'pass') as ClientAction | undefined) ??
      (prompt.options.find((option) => option.type === 'discard') as ClientAction);
    return store.submit(choice);
  }

  beforeEach(() => {
    factory = new IDBFactory();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ fastBots: true }));
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('deals a new game, saves every action, and resumes it after a reload', async () => {
    const first = boot();
    await first.play.open({ seed: 'play-resume' });
    expect(first.play.status()).toBe('playing');

    for (let turn = 0; turn < 6; turn++) {
      await until(() => first.store.prompt() !== null, `prompt ${String(turn)}`);
      expect(await answer(first.store)).toBeNull();
    }
    await until(() => first.store.prompt() !== null, 'the seventh prompt');
    await first.play.flushed();

    const before = first.store.view()!;
    const gameId = first.play.gameId();
    const saved = await first.storage.getGame(gameId!);
    expect(saved?.status).toBe('in_progress');
    expect(saved?.seed).toBe('play-resume');
    expect(saved?.humanSeat).toBe(seatFor('play-resume'));
    expect(saved?.actions.length).toBeGreaterThan(6);

    // Reload.
    first.play.close();
    const second = boot();
    await second.play.open();
    await until(() => second.store.prompt() !== null, 'the prompt after the reload');

    expect(second.play.gameId()).toBe(gameId);
    const after = second.store.view()!;
    const seat = before.mySeat!;
    expect(after.mySeat).toBe(seat);
    // The same tiles. Not the same order: the live board appends each draw where it lands and the
    // engine's view is sorted, and the hand is drawn sorted either way.
    expect(sorted(after.players[seat]?.hand)).toEqual(sorted(before.players[seat]?.hand));
    expect(after.players[seat]?.drawn).toEqual(before.players[seat]?.drawn);
    expect(after.players.map((player) => player.discards)).toEqual(
      before.players.map((player) => player.discards),
    );
    expect(after.scores).toEqual(before.scores);
    expect(after.wallRemaining).toBe(before.wallRemaining);
    second.play.close();
  });

  it('asks the browser to keep the data when the first game starts', async () => {
    const { play, storage } = boot();
    await play.open({ seed: 'play-persist' });
    expect((await storage.ensurePersistence())?.granted).toBe(true);
    play.close();
  });

  it('abandons the unfinished game when a new one is asked for', async () => {
    const first = boot();
    await first.play.open({ seed: 'play-old' });
    const oldId = first.play.gameId()!;
    await first.play.open({ fresh: true });
    const newId = first.play.gameId()!;

    expect(newId).not.toBe(oldId);
    expect((await first.storage.getGame(oldId))?.status).toBe('abandoned');
    expect((await first.storage.unfinishedGame())?.id).toBe(newId);
    first.play.close();
  });

  it('reports a saved game the engine cannot replay instead of showing a broken board', async () => {
    const { play, storage } = boot();
    await storage.putGame({
      id: 'broken',
      seed: 'play-broken',
      config: { length: 'tonpuusen', botLevel: 'normal', coachMode: 'silent', fastBots: true },
      humanSeat: 0,
      status: 'in_progress',
      createdAt: 1,
      updatedAt: 1,
      actions: [{ seat: 3, action: { type: 'tsumo' } }],
      takebacks: 0,
    });
    await play.open();
    expect(play.status()).toBe('failed');
    expect(play.error()).toMatch(/cannot be replayed/);
  });
});
