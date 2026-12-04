import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import { gradeGameDecision } from '@coach/game.js';
import { createCoachHandlers } from '@coach/protocol.js';
import type { CoachMethod } from '@coach/protocol.js';
import { isFault } from '@coach/verdict.js';
import type { ClientAction } from '@contracts/actions';
import type { Prompt } from '@contracts/views';

import { CoachService } from '@core/coach/coach.service';
import { STORAGE_KEY } from '@core/settings/settings.service';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';
import { SCHEDULER, createTestScheduler } from '@core/time/scheduler';

import { PlayService } from './play.service';
import { GameStore } from './state/game.store';

/**
 * S06 regression review — `PlayService`'s coach paths (M4.2–M4.4) when the worker fails, a table
 * disposed while it is held, and an answer that ends the game while it is held (C2). Booted exactly
 * as `play.service.spec.ts` boots it.
 */
const handlers = createCoachHandlers({ now: () => performance.now() });

type Call = (method: CoachMethod, params: unknown) => Promise<unknown>;

const inProcess: Call = (method, params) =>
  Promise.resolve().then(() => (handlers[method] as (p: unknown) => unknown)(params));

describe('PlayService (review)', () => {
  let factory: IDBFactory;
  let scheduler: ReturnType<typeof createTestScheduler>;

  function boot(call: Call = inProcess): {
    play: PlayService;
    store: GameStore;
    storage: StorageService;
  } {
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
        { provide: CoachService, useValue: { call } },
      ],
    });
    return {
      play: TestBed.inject(PlayService),
      store: TestBed.inject(GameStore),
      storage: TestBed.inject(StorageService),
    };
  }

  async function until(done: () => boolean, label: string): Promise<void> {
    for (let tick = 0; tick < 2_000; tick++) {
      scheduler.flush();
      if (done()) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  function passOrFirstDiscard(prompt: Prompt): ClientAction {
    return (prompt.options.find((option) => option.type === 'pass') ??
      prompt.options.find((option) => option.type === 'discard')) as ClientAction;
  }

  beforeEach(() => {
    factory = new IDBFactory();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ fastBots: true }));
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('clears "the coach could not grade that move" once the coach grades again (and says nothing in silent)', async () => {
    // The worker fails once — a hiccup — and then works.
    let calls = 0;
    const flaky: Call = (method, params) => {
      if (method === 'gameDecision' && ++calls === 1) {
        return Promise.reject(new Error('worker restarted'));
      }
      return inProcess(method, params);
    };
    const { play, store, storage } = boot(flaky);
    await play.open({ seed: 'review-flaky', setup: { coachMode: 'silent' } });

    for (let turn = 0; turn < 4; turn++) {
      await until(() => store.prompt() !== null, `prompt ${String(turn)}`);
      expect(await store.submit(passOrFirstDiscard(store.prompt()!))).toBeNull();
      await play.graded();
    }
    await until(() => store.prompt() !== null, 'the next prompt');
    await play.graded();
    // Every later decision was graded and stored…
    expect((await storage.decisionsFor(play.gameId()!)).length).toBeGreaterThanOrEqual(3);
    // …yet the error about "that move" is still on screen, three moves later, in *silent* mode
    // (AC-G3: no coach UI during play).
    expect(play.coachError()).toBeNull();
    play.close();
  });

  it('GUARD: a coach that cannot grade never leaves a flag-live table held', async () => {
    const broken: Call = (method, params) =>
      method === 'gameDecision'
        ? Promise.reject(new Error('no worker'))
        : inProcess(method, params);
    const { play, store } = boot(broken);
    await play.open({ seed: 'review-broken-coach', setup: { coachMode: 'flag-live' } });
    for (let turn = 0; turn < 5; turn++) {
      await until(
        () => store.prompt() !== null || store.gameEnd() !== null,
        `prompt ${String(turn)}`,
      );
      if (store.gameEnd() !== null) break;
      expect(await store.submit(passOrFirstDiscard(store.prompt()!))).toBeNull();
    }
    await until(() => store.prompt() !== null || store.gameEnd() !== null, 'play to go on');
    expect(play.flag()).toBeNull();
    expect(play.coachError()).toMatch(/could not grade/);
    play.close();
  });

  it('GUARD: closing while a flag holds the table, then resuming, carries on with the answer standing', async () => {
    const first = boot();
    await first.play.open({ seed: 'play-flag', setup: { coachMode: 'flag-live' } });
    let flaggedAt = -1;
    for (let turn = 0; turn < 40 && flaggedAt < 0; turn++) {
      await until(() => first.store.prompt() !== null, `prompt ${String(turn)}`);
      const prompt = first.store.prompt()!;
      const view = first.store.view()!;
      const bad = prompt.options.find(
        (option) =>
          option.type === 'discard' &&
          isFault(
            gradeGameDecision({ view, options: prompt.options, chosen: option }).verdicts[0]
              ?.grade ?? 'best',
          ),
      );
      await first.store.submit((bad ?? passOrFirstDiscard(prompt)) as ClientAction);
      if (bad === undefined) continue;
      await until(() => first.play.flag() !== null || first.store.prompt() !== null, 'the flag');
      if (first.play.flag() !== null) flaggedAt = first.play.flag()!.actionIndex;
    }
    expect(flaggedAt).toBeGreaterThanOrEqual(0);
    await first.play.flushed();
    await first.play.graded();
    const id = first.play.gameId()!;
    first.play.close();

    const second = boot();
    await second.play.open();
    expect(second.play.gameId()).toBe(id);
    expect(second.play.flag()).toBeNull();
    await until(() => second.store.prompt() !== null || second.store.gameEnd() !== null, 'resume');
    const saved = (await second.storage.getGame(id))!;
    expect(saved.actions.length).toBeGreaterThan(flaggedAt + 1);
    expect(saved.takebacks).toBe(0);
    const decision = (await second.storage.decisionsFor(id)).find(
      (d) => d.actionIndex === flaggedAt,
    );
    expect(decision?.verdict?.grade).toMatch(/inaccuracy|mistake/);
    second.play.close();
  });

  it('raises no flag for an answer that ended the game, and records the game as finished (C2)', async () => {
    // c2-89, one hand, this policy: the player's last discard is haitei, nobody can call it, and it
    // is an efficiency inaccuracy. The engine ends the game inside that answer, so its result is on
    // the table while the grade is still out. A flag there sat under the result overlays, out of
    // reach, and the game was never recorded as over.
    const { play, store, storage } = boot();
    await play.open({ seed: 'c2-89', setup: { coachMode: 'flag-live', length: 'one-hand' } });
    const id = play.gameId()!;
    for (let turn = 0; turn < 300 && store.gameEnd() === null; turn++) {
      await until(
        () => store.prompt() !== null || store.gameEnd() !== null || play.flag() !== null,
        `turn ${String(turn)}`,
      );
      if (play.flag() !== null) {
        play.keepPlaying();
        continue;
      }
      if (store.gameEnd() !== null) break;
      expect(await store.submit(passOrFirstDiscard(store.prompt()!))).toBeNull();
    }
    expect(store.gameEnd()).not.toBeNull();
    await play.graded();

    let status: string | undefined;
    for (let tick = 0; tick < 200 && status !== 'finished'; tick++) {
      scheduler.flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await play.flushed();
      status = (await storage.getGame(id))?.status;
    }
    expect(play.flag()).toBeNull();
    expect(status).toBe('finished');
    // The slip is still graded and stored: review shows it.
    const last = (await storage.decisionsFor(id)).at(-1);
    expect(last?.verdict?.grade).toMatch(/inaccuracy|mistake/);
    play.close();
  });

  it('knows whether there is a game to resume: a bare /play goes to setup without one (C1)', async () => {
    const { play } = boot();
    expect(await play.hasUnfinished()).toBe(false);
    await play.open({ seed: 'c1-resume' });
    await play.flushed();
    expect(await play.hasUnfinished()).toBe(true);
    play.close();
  });
});
