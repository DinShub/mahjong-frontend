import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDBFactory } from 'fake-indexeddb';

import { gradeGameDecision } from '@coach/game.js';
import { createCoachHandlers } from '@coach/protocol.js';
import type { CoachMethod } from '@coach/protocol.js';
import { isFault } from '@coach/verdict.js';

import { CoachService } from '@core/coach/coach.service';
import { decisionId } from '@core/storage/schema';
import type { GameRecord } from '@core/storage/schema';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';
import { SCHEDULER, createTestScheduler } from '@core/time/scheduler';

import { playCareless } from '@features/game/table/testkit';
import type { PlayedGame } from '@features/game/table/testkit';
import { ReplayStore } from '@features/replay/replay.store';

import { REVIEW_STATE_KEY, ReviewComponent, reviewPlaceFor } from './review.component';
import { cursorBefore } from './review-summary';

/**
 * The review screen (M4.7) over a real game in fake IndexedDB: what it shows for a game it cannot
 * review, and for one it can — the summary, the timeline and its filter, the board at a decision
 * and *Show all hands*. Played end to end in the browser by `e2e/review.spec.ts`.
 */

const handlers = createCoachHandlers({ now: () => performance.now() });
const SEED = 'review-spec';
const HUMAN = 2;

function game(played: PlayedGame, status: GameRecord['status']): GameRecord {
  return {
    id: 'reviewed',
    seed: SEED,
    config: { length: 'one-hand', botLevel: 'normal', coachMode: 'silent', fastBots: true },
    humanSeat: HUMAN,
    status,
    createdAt: Date.UTC(2026, 11, 4, 9, 30),
    updatedAt: Date.UTC(2026, 11, 4, 9, 40),
    actions: played.actions,
    takebacks: 0,
  };
}

describe('ReviewComponent', () => {
  let played: PlayedGame;
  let storage: StorageService;

  beforeAll(async () => {
    played = await playCareless(SEED, HUMAN);
  });

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideLocationMocks(),
        { provide: IDB_FACTORY, useValue: new IDBFactory() },
        {
          provide: STORAGE_MANAGER,
          useValue: { persist: () => Promise.resolve(true) } as unknown as StorageManager,
        },
        { provide: SCHEDULER, useValue: createTestScheduler() },
        {
          provide: CoachService,
          useValue: {
            call: (method: CoachMethod, params: unknown) =>
              Promise.resolve().then(() => (handlers[method] as (p: unknown) => unknown)(params)),
          },
        },
      ],
    });
    storage = TestBed.inject(StorageService);
  });

  async function open(id: string): Promise<ComponentFixture<ReviewComponent>> {
    const fixture = TestBed.createComponent(ReviewComponent);
    fixture.componentRef.setInput('id', id);
    fixture.detectChanges();
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      if (host.querySelector('[data-testid="review-loading"]') === null) break;
    }
    // Forty ticks and still replaying is a hang, not a slow machine: fail here, not later.
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="review-loading"]'),
    ).toBeNull();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  function all(fixture: ComponentFixture<ReviewComponent>, id: string): HTMLElement[] {
    return [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
        `[data-testid="${id}"]`,
      ),
    ];
  }

  function one(fixture: ComponentFixture<ReviewComponent>, id: string): HTMLElement | null {
    return all(fixture, id)[0] ?? null;
  }

  it('says so when there is no such game', async () => {
    const fixture = await open('nope');
    expect(one(fixture, 'review-missing')).not.toBeNull();
    expect(one(fixture, 'review-summary')).toBeNull();
  });

  it('offers to resume a game still being played, and shows none of it', async () => {
    await storage.putGame(game(played, 'in_progress'));
    const fixture = await open('reviewed');
    expect(one(fixture, 'review-unfinished')).not.toBeNull();
    expect(one(fixture, 'review-summary')).toBeNull();
    expect(one(fixture, 'show-all-hands')).toBeNull();
  });

  it('reviews a finished game: every decision graded and stored, the first slip open (AC-G3, AC-R1)', async () => {
    await storage.putGame(game(played, 'finished'));
    const fixture = await open('reviewed');

    const items = all(fixture, 'timeline-item');
    expect(items).toHaveLength(played.log.decisions.length);
    expect(await storage.decisionsFor('reviewed')).toHaveLength(played.log.decisions.length);
    expect(one(fixture, 'summary-graded')?.textContent).toMatch(
      new RegExp(`of ${String(played.log.decisions.length)} decisions graded`),
    );

    const pressed = items.find((item) => item.getAttribute('aria-pressed') === 'true');
    const firstSlip = items.find((item) => isFault(item.dataset['grade'] as never));
    expect(pressed).toBe(firstSlip ?? items[0]);

    // The board is at the decision: every event before it, none after.
    const store = fixture.debugElement.injector.get(ReplayStore);
    expect(store.cursor()).toBe(cursorBefore(played.log, Number(pressed!.dataset['actionIndex'])));
    expect(store.viewer()).toBe(HUMAN);
  });

  it('shows every verdict of a decision on its card, not only the first (S2)', async () => {
    await storage.putGame(game(played, 'finished'));
    const decision = played.log.decisions.find(
      (candidate) => gradeGameDecision(candidate).verdicts.length > 0,
    )!;
    const [first] = gradeGameDecision(decision).verdicts;
    // Two verdicts on one decision: a dama discard's efficiency grade with its riichi note, say.
    await storage.recordDecision({
      decision: {
        id: decisionId('reviewed', decision.actionIndex),
        gameId: 'reviewed',
        actionIndex: decision.actionIndex,
        kind: decision.chosen.type,
        choice: decision.chosen,
        verdicts: [first!, first!],
        verdict: first!,
        at: 0,
      },
    });
    const fixture = await open('reviewed');
    all(fixture, 'timeline-item')
      .find((item) => Number(item.dataset['actionIndex']) === decision.actionIndex)!
      .click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(one(fixture, 'review-card')!.querySelectorAll('mj-coach-bubble')).toHaveLength(2);
  });

  it('keeps only the slips with Mistakes only (AC-R2), and moves the board with a click', async () => {
    await storage.putGame(game(played, 'finished'));
    const fixture = await open('reviewed');
    const before = all(fixture, 'timeline-item');

    (one(fixture, 'mistakes-only') as HTMLInputElement).click();
    fixture.detectChanges();
    const slips = all(fixture, 'timeline-item');
    expect(slips.every((item) => isFault(item.dataset['grade'] as never))).toBe(true);
    expect(slips.length).toBe(
      before.filter((item) => isFault(item.dataset['grade'] as never)).length,
    );

    (one(fixture, 'mistakes-only') as HTMLInputElement).click();
    fixture.detectChanges();
    const last = all(fixture, 'timeline-item').at(-1)!;
    last.click();
    fixture.detectChanges();
    const store = fixture.debugElement.injector.get(ReplayStore);
    expect(store.cursor()).toBe(cursorBefore(played.log, Number(last.dataset['actionIndex'])));
    expect(last.getAttribute('aria-pressed')).toBe('true');
  });

  it('reveals every hand with Show all hands, and the verdicts do not change (AC-R3)', async () => {
    await storage.putGame(game(played, 'finished'));
    const fixture = await open('reviewed');
    const grades = all(fixture, 'timeline-item').map((item) => item.dataset['grade']);
    const store = fixture.debugElement.injector.get(ReplayStore);

    (one(fixture, 'show-all-hands') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(store.viewer()).toBe('all');
    expect(all(fixture, 'timeline-item').map((item) => item.dataset['grade'])).toEqual(grades);

    (one(fixture, 'show-all-hands') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(store.viewer()).toBe(HUMAN);
  });

  // -------------------------------------------------------------------------------------------
  // [S10, L.8, A34, AC-R6] Back comes back to the decision and the toggles.
  // -------------------------------------------------------------------------------------------

  function keptPlace(): unknown {
    const state = TestBed.inject(Location).getState() as Record<string, unknown> | null;
    return state?.[REVIEW_STATE_KEY];
  }

  it('keeps the decision and both toggles in the history entry, and the router’s keys too', async () => {
    await storage.putGame(game(played, 'finished'));
    const location = TestBed.inject(Location);
    location.replaceState('/review/reviewed', '', { navigationId: 4, ɵrouterPageId: 1 });
    const fixture = await open('reviewed');
    const opened = all(fixture, 'timeline-item').find(
      (item) => item.getAttribute('aria-pressed') === 'true',
    )!;
    // Opening on the first slip is itself kept.
    expect(keptPlace()).toEqual({
      game: 'reviewed',
      decision: Number(opened.dataset['actionIndex']),
      mistakesOnly: false,
      showAll: false,
    });

    const last = all(fixture, 'timeline-item').at(-1)!;
    last.click();
    (one(fixture, 'show-all-hands') as HTMLInputElement).click();
    (one(fixture, 'mistakes-only') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(keptPlace()).toEqual({
      game: 'reviewed',
      decision: Number(last.dataset['actionIndex']),
      mistakesOnly: true,
      showAll: true,
    });
    const state = location.getState() as Record<string, unknown>;
    expect(state['navigationId']).toBe(4);
    expect(state['ɵrouterPageId']).toBe(1);
    expect(location.path()).toBe('/review/reviewed');
  });

  it('opens where the entry says it stood: Back or a reload (AC-R6)', async () => {
    await storage.putGame(game(played, 'finished'));
    const last = played.log.decisions.at(-1)!.actionIndex;
    TestBed.inject(Location).replaceState('/review/reviewed', '', {
      navigationId: 4,
      [REVIEW_STATE_KEY]: { game: 'reviewed', decision: last, mistakesOnly: false, showAll: true },
    });
    const fixture = await open('reviewed');
    const pressed = all(fixture, 'timeline-item').find(
      (item) => item.getAttribute('aria-pressed') === 'true',
    )!;
    expect(Number(pressed.dataset['actionIndex'])).toBe(last);
    const store = fixture.debugElement.injector.get(ReplayStore);
    expect(store.cursor()).toBe(cursorBefore(played.log, last));
    expect(store.viewer()).toBe('all');
    expect((one(fixture, 'show-all-hands') as HTMLInputElement).checked).toBe(true);
    expect((one(fixture, 'mistakes-only') as HTMLInputElement).checked).toBe(false);
  });

  it('keeps Mistakes only on Back, and opens on the first slip for another game’s place or a decision the game lacks', async () => {
    await storage.putGame(game(played, 'finished'));
    const location = TestBed.inject(Location);
    location.replaceState('/review/reviewed', '', {
      [REVIEW_STATE_KEY]: {
        game: 'reviewed',
        decision: 999_999,
        mistakesOnly: true,
        showAll: false,
      },
    });
    let fixture = await open('reviewed');
    expect((one(fixture, 'mistakes-only') as HTMLInputElement).checked).toBe(true);
    const slips = all(fixture, 'timeline-item');
    expect(slips.every((item) => isFault(item.dataset['grade'] as never))).toBe(true);
    const firstSlip = slips[0];
    if (firstSlip !== undefined) expect(firstSlip.getAttribute('aria-pressed')).toBe('true');
    fixture.destroy();

    location.replaceState('/review/reviewed', '', {
      [REVIEW_STATE_KEY]: { game: 'another', decision: 0, mistakesOnly: true, showAll: true },
    });
    fixture = await open('reviewed');
    expect((one(fixture, 'mistakes-only') as HTMLInputElement).checked).toBe(false);
    expect(fixture.debugElement.injector.get(ReplayStore).viewer()).toBe(HUMAN);
  });

  async function ticks(n: number): Promise<void> {
    for (let i = 0; i < n; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('left before the game is read: it stops there, writing nothing into the next entry', async () => {
    await storage.putGame(game(played, 'finished'));
    const location = TestBed.inject(Location);
    location.replaceState('/review/reviewed', '', null);
    const read = vi.spyOn(storage, 'getGame');
    const fixture = TestBed.createComponent(ReviewComponent);
    fixture.componentRef.setInput('id', 'reviewed');
    fixture.detectChanges();
    // The learner leaves at once: the next entry is Settings'.
    location.go('/settings', '', { navigationId: 5 });
    fixture.destroy();
    await read.mock.results[0]!.value;
    await ticks(5);
    // It stopped: nothing was graded, and nothing written.
    expect(await storage.decisionsFor('reviewed')).toHaveLength(0);
    expect(keptPlace()).toBeUndefined();
    expect(location.path()).toBe('/settings');
  });

  it('left while the game is graded: the grades are kept, and nothing goes into the next entry', async () => {
    await storage.putGame(game(played, 'finished'));
    const location = TestBed.inject(Location);
    location.replaceState('/review/reviewed', '', null);
    const read = vi.spyOn(storage, 'getGame');
    const fixture = TestBed.createComponent(ReviewComponent);
    fixture.componentRef.setInput('id', 'reviewed');
    fixture.detectChanges();
    await read.mock.results[0]!.value;
    location.go('/settings', '', { navigationId: 5 });
    fixture.destroy();
    // Wait for the grading to finish: every decision stored.
    let stored = 0;
    for (let i = 0; i < 200 && stored < played.log.decisions.length; i++) {
      await ticks(1);
      stored = (await storage.decisionsFor('reviewed')).length;
    }
    expect(stored).toBe(played.log.decisions.length);
    await ticks(5);
    expect(keptPlace()).toBeUndefined();
    expect(location.path()).toBe('/settings');
  });

  it('reads only a place for this game, with a whole number or no decision', () => {
    const place = { game: 'g', decision: 12, mistakesOnly: true, showAll: false };
    expect(reviewPlaceFor(place, 'g')).toEqual(place);
    expect(reviewPlaceFor({ ...place, decision: null }, 'g')).toEqual({ ...place, decision: null });
    expect(reviewPlaceFor({ game: 'g' }, 'g')).toEqual({
      game: 'g',
      decision: null,
      mistakesOnly: false,
      showAll: false,
    });
    expect(reviewPlaceFor(place, 'other')).toBeNull();
    expect(reviewPlaceFor({ ...place, decision: 1.5 }, 'g')).toBeNull();
    expect(reviewPlaceFor({ ...place, decision: '12' }, 'g')).toBeNull();
    expect(reviewPlaceFor(null, 'g')).toBeNull();
    expect(reviewPlaceFor('g', 'g')).toBeNull();
  });
});
