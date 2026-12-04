/**
 * **[S10, L.8, `SPEC.md` A34, AC-D9]** A drill session comes back where it was left: Back from
 * another page (Settings, from a Claude failure, or any other page) stands on the same problem with the
 * same score, a graded answer shows its result again, and nothing is answered or recorded twice. A
 * fresh visit to the same address, and *Another session*, start at the first problem.
 *
 * The history here is Angular's `SpyLocation` (Back and Forward with each entry's state); the
 * browser's own is `e2e/resume.spec.ts`.
 */

import { Component } from '@angular/core';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { gradeDrill } from '@coach/drill-grade.js';
import type { DrillAnswer, DrillResult } from '@coach/drill-grade.js';
import type { Problem } from '@coach/drill.js';
import { position } from '@coach/testkit.js';

import { DATA_EPOCH_KEY } from '@core/storage/data-replaced';

import { DrillSessionComponent } from './drill-session.component';
import { EPOCH_STORAGE, RUN_STORAGE } from './drill-run';
import { DrillService } from './drill.service';
import type { Recorded, SessionItem } from './drill.service';

@Component({ template: '' })
class BlankComponent {}

/** A tenpai 13-tile hand (nobetan) as a waits problem: *Not tenpai* is wrong. */
function waits(id: string): Problem {
  return {
    id,
    type: 'waits',
    difficulty: 'normal',
    position: position({ hand: '1234m567p234678s', seat: 1, dora: ['3z'] }),
  };
}

const P = [waits('kept-0:40:1:waits'), waits('kept-1:40:1:waits'), waits('kept-2:40:1:waits')];

function curated(n: number): SessionItem[] {
  return P.slice(0, n).map((problem, i) => ({
    key: `item-${String(i)}`,
    question: { type: problem.type, position: problem.position },
    ref: `curated:tricky:${String(i)}`,
    problemId: null,
    difficulty: null,
    card: null,
    curated: {
      setId: 'tricky',
      setTitle: 'Tricky waits',
      item: { id: String(i), title: `Item ${String(i + 1)}` },
    },
  })) as unknown as SessionItem[];
}

function fakeDrills(overrides: Partial<Record<keyof DrillService, unknown>> = {}): DrillService {
  return {
    generate: vi.fn(),
    prefetch: vi.fn(),
    problem: vi.fn(() => Promise.resolve(P[0])),
    grade: vi.fn((question: SessionItem['question'], answer: DrillAnswer) =>
      Promise.resolve<DrillResult>(gradeDrill(question, answer)),
    ),
    due: vi.fn(() => Promise.resolve([])),
    curatedItems: vi.fn(() => Promise.resolve({ title: 'Tricky waits', items: curated(3) })),
    record: vi.fn(() =>
      Promise.resolve({ attempt: {}, card: { id: 'drill:x' } } as unknown as Recorded),
    ),
    snapshot: vi.fn(() => Promise.resolve([])),
    ...overrides,
  } as unknown as DrillService;
}

/** A `Storage` over a map. */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (key: string) => map.delete(key),
    setItem: (key: string, value: string) => map.set(key, value),
  } as Storage;
}

const CURATED = '/drills/play?source=curated&set=tricky';

describe('DrillSessionComponent, coming back (L.8)', () => {
  let tab: Storage;
  let local: Storage;

  async function open(drills: DrillService, url: string): Promise<RouterTestingHarness> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'drills/play', component: DrillSessionComponent },
            { path: 'drills', component: BlankComponent },
            { path: 'settings', component: BlankComponent },
            { path: '', component: BlankComponent },
          ],
          withComponentInputBinding(),
        ),
        provideLocationMocks(),
        { provide: DrillService, useValue: drills },
        { provide: RUN_STORAGE, useValue: () => tab },
        { provide: EPOCH_STORAGE, useValue: () => local },
      ],
    });
    const harness = await RouterTestingHarness.create();
    // The app's bootstrap does this (`initialNavigation`); the harness does not. Without it the
    // router never hears Back.
    TestBed.inject(Router).setUpLocationChangeListener();
    await harness.navigateByUrl(url);
    await settle(harness);
    return harness;
  }

  beforeEach(() => {
    tab = memoryStorage();
    local = memoryStorage();
  });

  async function settle(harness: RouterTestingHarness): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  function el(harness: RouterTestingHarness, testId: string): HTMLElement | null {
    return (
      (harness.routeNativeElement as HTMLElement | null)?.querySelector<HTMLElement>(
        `[data-testid="${testId}"]`,
      ) ?? null
    );
  }

  /** The page's own element, which carries `data-phase` and `data-resumed`. */
  function page(harness: RouterTestingHarness): HTMLElement | null {
    return harness.routeNativeElement as HTMLElement | null;
  }

  function text(harness: RouterTestingHarness, testId: string): string {
    return el(harness, testId)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  async function answerNotTenpai(harness: RouterTestingHarness): Promise<void> {
    el(harness, 'not-tenpai')!.click();
    harness.detectChanges();
    el(harness, 'check-waits')!.click();
    await settle(harness);
  }

  async function next(harness: RouterTestingHarness): Promise<void> {
    el(harness, 'drill-next')!.click();
    await settle(harness);
  }

  async function away(harness: RouterTestingHarness): Promise<void> {
    await harness.navigateByUrl('/settings');
    await settle(harness);
    expect(el(harness, 'drill-problem')).toBeNull();
  }

  async function back(harness: RouterTestingHarness): Promise<void> {
    TestBed.inject(Location).back();
    await settle(harness);
  }

  it('Back stands on the same graded problem, with its result and the score so far', async () => {
    const drills = fakeDrills();
    const harness = await open(drills, CURATED);
    expect(page(harness)?.getAttribute('data-resumed')).toBe('false');
    await answerNotTenpai(harness);
    await next(harness);
    await answerNotTenpai(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 2 of 3');
    expect(el(harness, 'drill-result')).not.toBeNull();
    expect(drills.record).toHaveBeenCalledTimes(2);

    await away(harness);
    await back(harness);

    expect(page(harness)?.getAttribute('data-resumed')).toBe('true');
    expect(page(harness)?.getAttribute('data-phase')).toBe('graded');
    expect(text(harness, 'drill-progress')).toBe('Problem 2 of 3');
    expect(text(harness, 'drill-result-heading')).toBe('Not quite');
    expect(el(harness, 'drill-result')!.getAttribute('data-saved')).toBe('true');
    // Nothing new happened: no announcement, no second grade, no second record.
    expect(text(harness, 'drill-live')).toBe('');
    expect(drills.grade).toHaveBeenCalledTimes(2);
    expect(drills.record).toHaveBeenCalledTimes(2);
    // The set was not asked for again: the problems are the ones dealt.
    expect(drills.curatedItems).toHaveBeenCalledTimes(1);
    expect(text(harness, 'drill-title')).toBe('Tricky waits');

    // And it carries on from there to the summary, with both answers counted.
    await next(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 3 of 3');
    await answerNotTenpai(harness);
    await next(harness);
    expect(text(harness, 'drill-score')).toContain('0 of 3 right');
    expect(text(harness, 'drill-score')).toContain('The 3 you missed are in My mistakes');
  });

  it('an unanswered problem comes back unanswered, and Forward and Back keep their places', async () => {
    const harness = await open(fakeDrills(), CURATED);
    await answerNotTenpai(harness);
    await next(harness);
    expect(page(harness)?.getAttribute('data-phase')).toBe('answering');
    // A half-made answer is not kept (A34).
    el(harness, 'not-tenpai')!.click();
    harness.detectChanges();

    await away(harness);
    await back(harness);
    expect(page(harness)?.getAttribute('data-phase')).toBe('answering');
    expect(text(harness, 'drill-progress')).toBe('Problem 2 of 3');
    expect(el(harness, 'drill-result')).toBeNull();
    expect(el(harness, 'not-tenpai')!.getAttribute('aria-pressed')).not.toBe('true');

    TestBed.inject(Location).forward();
    await settle(harness);
    expect(el(harness, 'drill-problem')).toBeNull();
    await back(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 2 of 3');
  });

  it('a fresh visit to the same address starts at the first problem', async () => {
    const drills = fakeDrills();
    const harness = await open(drills, CURATED);
    await answerNotTenpai(harness);
    await next(harness);
    await away(harness);
    // A link, Home, the Drills page, a typed address: a new history entry, not Back.
    await harness.navigateByUrl(CURATED);
    await settle(harness);
    expect(page(harness)?.getAttribute('data-resumed')).toBe('false');
    expect(text(harness, 'drill-progress')).toBe('Problem 1 of 3');
    expect(drills.curatedItems).toHaveBeenCalledTimes(2);

    // That new entry has its own run; the old entry keeps the old one.
    await back(harness);
    await back(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 2 of 3');
  });

  it('the summary comes back on Back; Another session lets it go and starts fresh', async () => {
    const harness = await open(fakeDrills(), CURATED);
    for (let i = 0; i < 3; i++) {
      await answerNotTenpai(harness);
      await next(harness);
    }
    expect(el(harness, 'drill-summary')).not.toBeNull();
    await away(harness);
    await back(harness);
    expect(el(harness, 'drill-summary')).not.toBeNull();
    expect(text(harness, 'drill-score')).toContain('0 of 3 right');

    el(harness, 'drill-again')!.click();
    await settle(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 1 of 3');
    await away(harness);
    await back(harness);
    // The new run, not the summary of the old one.
    expect(el(harness, 'drill-summary')).toBeNull();
    expect(text(harness, 'drill-progress')).toBe('Problem 1 of 3');
  });

  it('a generated session left before its rest came makes the rest again on Back', async () => {
    let calls = 0;
    const generate = vi.fn((_seed: string, _type: string, _difficulty: string, count: number) => {
      if (count === 1) return Promise.resolve([P[0]]);
      calls++;
      // The first page left before the rest came; the second gets it.
      return calls === 1 ? new Promise<Problem[]>(() => undefined) : Promise.resolve(P);
    });
    const harness = await open(
      fakeDrills({ generate }),
      '/drills/play?source=generated&type=waits&difficulty=normal&length=3&seed=kept',
    );
    await answerNotTenpai(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 1 of 3');
    await away(harness);
    await back(harness);
    expect(page(harness)?.getAttribute('data-resumed')).toBe('true');
    expect(page(harness)?.getAttribute('data-phase')).toBe('graded');
    expect(generate).toHaveBeenLastCalledWith('kept', 'waits', 'normal', 3);
    await next(harness);
    expect(text(harness, 'drill-progress')).toBe('Problem 2 of 3');
    expect(el(harness, 'drill-problem')!.getAttribute('data-problem-id')).toBe(P[1]!.id);
  });

  it('after an Import or a Reset (a new data epoch), Back starts the session fresh', async () => {
    const harness = await open(fakeDrills(), CURATED);
    await answerNotTenpai(harness);
    await next(harness);
    await away(harness);
    local.setItem(DATA_EPOCH_KEY, '1765000000000');
    await back(harness);
    expect(page(harness)?.getAttribute('data-resumed')).toBe('false');
    expect(text(harness, 'drill-progress')).toBe('Problem 1 of 3');
  });
});
