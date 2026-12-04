import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import { gradeGameDecision } from '@coach/game.js';
import { createCoachHandlers } from '@coach/protocol.js';
import type { CoachMethod } from '@coach/protocol.js';
import { isFault } from '@coach/verdict.js';
import type { Action, ClientAction } from '@contracts/actions';
import type { Prompt } from '@contracts/views';

import { CoachService } from '@core/coach/coach.service';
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
const handlers = createCoachHandlers({ now: () => performance.now() });

vi.setConfig({ testTimeout: 60_000 });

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
        // The coach's own handlers, in-process: the worker is only the place they run.
        {
          provide: CoachService,
          useValue: {
            call: (method: CoachMethod, params: unknown) =>
              Promise.resolve().then(() => (handlers[method] as (p: unknown) => unknown)(params)),
          },
        },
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

  /** A pass if offered, else the coach's own best move: never a fault. */
  function passOrBest(prompt: Prompt): Action {
    return (
      prompt.options.find((option) => option.type === 'pass') ??
      prompt.options.find((option) => option.type === 'discard')!
    );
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

  describe('the game setup (M4.1)', () => {
    it('stores what setup chose, and takes the rest from Settings', async () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ fastBots: true, botLevel: 'easy', coachMode: 'hint-on-request' }),
      );
      const { play, storage } = boot();
      await play.open({
        seed: 'play-setup',
        setup: { length: 'one-hand', coachMode: 'flag-live' },
      });
      const saved = await storage.getGame(play.gameId()!);
      expect(saved?.config).toEqual({
        length: 'one-hand',
        botLevel: 'easy',
        coachMode: 'flag-live',
        fastBots: true,
      });
      expect(play.coachMode()).toBe('flag-live');
      play.close();
    });

    it('plays a one-hand game to its end', async () => {
      const { play, store, storage } = boot();
      await play.open({ seed: 'play-one-hand', setup: { length: 'one-hand' } });
      await until(() => {
        if (store.gameEnd() !== null) return true;
        if (store.prompt() !== null && !store.holding()) void answer(store);
        return false;
      }, 'the end of the hand');
      await play.flushed();
      const saved = await storage.getGame(play.gameId()!);
      expect(saved?.status).toBe('finished');
      expect(saved?.result?.placements).toHaveLength(4);
      play.close();
    });
  });

  describe('the coach (M4.2–M4.4)', () => {
    it('grades and stores every human decision, in every mode (silent here)', async () => {
      const { play, store, storage } = boot();
      await play.open({ seed: 'play-graded', setup: { coachMode: 'silent' } });
      for (let turn = 0; turn < 8; turn++) {
        await until(() => store.prompt() !== null, `prompt ${String(turn)}`);
        expect(await answer(store)).toBeNull();
      }
      await play.flushed();
      await play.graded();
      const saved = (await storage.getGame(play.gameId()!))!;
      const human = saved.actions
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => entry.seat === saved.humanSeat && entry.action.type !== 'draw');
      const decisions = await storage.decisionsFor(saved.id);
      expect(decisions.map((d) => d.actionIndex)).toEqual(human.map(({ index }) => index));
      // Silent: graded, but nothing on screen.
      expect(play.flag()).toBeNull();
      expect(decisions.every((d) => Array.isArray(d.verdicts))).toBe(true);
      play.close();
    });

    it('hints on request, and records the hint on the decision', async () => {
      const { play, store, storage } = boot();
      await play.open({ seed: 'play-hint', setup: { coachMode: 'hint-on-request' } });
      let hinted: Action | null = null;
      for (let turn = 0; turn < 12 && hinted === null; turn++) {
        await until(() => store.prompt() !== null, `prompt ${String(turn)}`);
        const prompt = store.prompt()!;
        if (prompt.options.some((o) => o.type === 'discard')) {
          await play.requestHint();
          const state = play.hint();
          expect(state).toMatchObject({ status: 'ready', promptId: prompt.promptId });
          if (state?.status === 'ready' && state.hint.best !== null) {
            hinted = state.hint.best;
            expect(await store.submit(hinted as ClientAction)).toBeNull();
            break;
          }
        }
        expect(await answer(store)).toBeNull();
      }
      expect(hinted).not.toBeNull();
      await play.graded();
      const decisions = await storage.decisionsFor(play.gameId()!);
      const last = decisions.at(-1)!;
      expect(last.hint).toEqual(hinted);
      expect(last.choice).toEqual(hinted);
      // AC-G4: the move the hint named is graded as the hint said.
      expect(isFault(last.verdict?.grade ?? 'best')).toBe(false);
      play.close();
    });

    it('flags a bad discard before any bot acts; Take it back restores it and marks practice', async () => {
      const { play, store, storage } = boot();
      await play.open({ seed: 'play-flag', setup: { coachMode: 'flag-live' } });

      let flaggedAt = -1;
      for (let turn = 0; turn < 40 && flaggedAt < 0; turn++) {
        await until(
          () => store.prompt() !== null || play.flag() !== null,
          `prompt ${String(turn)}`,
        );
        const prompt = store.prompt()!;
        const view = store.view()!;
        const bad = prompt.options.find(
          (option) =>
            option.type === 'discard' &&
            isFault(
              gradeGameDecision({ view, options: prompt.options, chosen: option }).verdicts[0]
                ?.grade ?? 'best',
            ),
        );
        expect(await store.submit((bad ?? passOrBest(prompt)) as ClientAction)).toBeNull();
        if (bad === undefined) continue;
        await until(() => play.flag() !== null || store.prompt() !== null, 'the flag');
        if (play.flag() === null) continue;
        flaggedAt = play.flag()!.actionIndex;
      }
      expect(flaggedAt, 'no bad discard was flagged').toBeGreaterThanOrEqual(0);

      // Before the next bot acts: the human's discard is the last thing in the log, and stays so.
      await play.flushed();
      const id = play.gameId()!;
      const held = (await storage.getGame(id))!;
      expect(held.actions).toHaveLength(flaggedAt + 1);
      expect(held.actions.at(-1)?.seat).toBe(held.humanSeat);
      for (let tick = 0; tick < 20; tick++) {
        scheduler.flush();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await play.flushed();
      expect((await storage.getGame(id))!.actions).toHaveLength(flaggedAt + 1);
      expect(play.flag()?.verdict.grade).toMatch(/inaccuracy|mistake/);

      const cards = await storage.allCards();
      await play.takeBack();
      expect(play.status()).toBe('playing');
      await until(() => store.prompt() !== null, 'the prompt again');
      const after = (await storage.getGame(id))!;
      expect(after.actions).toHaveLength(flaggedAt);
      expect(after.takebacks).toBe(1);
      expect(play.practice()).toBe(true);
      expect(play.flag()).toBeNull();
      // The decision is forgotten; any card it made is kept.
      expect((await storage.decisionsFor(id)).some((d) => d.actionIndex >= flaggedAt)).toBe(false);
      expect(await storage.allCards()).toEqual(cards);
      play.close();
    });

    it('Keep playing lets the table go on', async () => {
      const { play, store } = boot();
      await play.open({ seed: 'play-keep', setup: { coachMode: 'flag-live' } });
      let flagged = false;
      for (let turn = 0; turn < 40 && !flagged; turn++) {
        await until(() => store.prompt() !== null, `prompt ${String(turn)}`);
        const prompt = store.prompt()!;
        const view = store.view()!;
        const bad = prompt.options.find(
          (option) =>
            option.type === 'discard' &&
            isFault(
              gradeGameDecision({ view, options: prompt.options, chosen: option }).verdicts[0]
                ?.grade ?? 'best',
            ),
        );
        await store.submit((bad ?? passOrBest(prompt)) as ClientAction);
        if (bad === undefined) continue;
        await until(() => play.flag() !== null || store.prompt() !== null, 'the flag');
        flagged = play.flag() !== null;
      }
      expect(flagged).toBe(true);
      play.keepPlaying();
      expect(play.flag()).toBeNull();
      await until(() => store.prompt() !== null || store.gameEnd() !== null, 'play to go on');
      expect(play.practice()).toBe(false);
      play.close();
    });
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
