/**
 * **[S10 regression review]** L.8 (A34, AC-D9) on the drill session page, for the paths the
 * shipped specs do not walk: a browser that refuses storage access, and an answer whose save is
 * still in flight when the learner leaves.
 *
 * Same harness as `drill-session.component.resume.spec.ts`: the real router with `SpyLocation`
 * (Back and Forward with each entry's state), the page's real `DrillRunStore`, a fake
 * `DrillService`.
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

import { DrillSessionComponent } from './drill-session.component';
import { EPOCH_STORAGE, RUN_STORAGE } from './drill-run';
import { DrillService } from './drill.service';
import type { Recorded, SessionItem } from './drill.service';

@Component({ template: '' })
class BlankComponent {}

function waits(id: string): Problem {
  return {
    id,
    type: 'waits',
    difficulty: 'normal',
    position: position({ hand: '1234m567p234678s', seat: 1, dora: ['3z'] }),
  };
}

const P = [waits('reg-0:40:1:waits'), waits('reg-1:40:1:waits'), waits('reg-2:40:1:waits')];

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

const RECORDED = { attempt: {}, card: { id: 'drill:x' } } as unknown as Recorded;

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
    record: vi.fn(() => Promise.resolve(RECORDED)),
    snapshot: vi.fn(() => Promise.resolve([])),
    ...overrides,
  } as unknown as DrillService;
}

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

/** Make both storage getters throw as a browser with site data blocked does; returns the undo. */
function refuseStorage(): () => void {
  const saved = (['localStorage', 'sessionStorage'] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name] of saved) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new DOMException(
          `Failed to read the '${name}' property from 'Window': Access is denied for this document.`,
          'SecurityError',
        );
      },
    });
  }
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor === undefined) delete (globalThis as Record<string, unknown>)[name];
      else Object.defineProperty(globalThis, name, descriptor);
    }
  };
}

const CURATED = '/drills/play?source=curated&set=tricky';

describe('[regression] DrillSessionComponent, L.8', () => {
  let tab: Storage;
  let local: Storage;
  let undo: (() => void) | null = null;

  async function open(
    drills: DrillService,
    url: string,
    { defaultStorage = false } = {},
  ): Promise<RouterTestingHarness> {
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
        ...(defaultStorage
          ? []
          : [
              { provide: RUN_STORAGE, useValue: () => tab },
              { provide: EPOCH_STORAGE, useValue: () => local },
            ]),
      ],
    });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(Router).setUpLocationChangeListener();
    await harness.navigateByUrl(url);
    await settle(harness);
    return harness;
  }

  beforeEach(() => {
    tab = memoryStorage();
    local = memoryStorage();
  });

  afterEach(() => {
    undo?.();
    undo = null;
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

  // Reproduces: DrillRunStore.start() (drill-run.ts:205, and :220 in save()) reads the storage
  // getters outside any try. begin() (drill-session.component.ts:753) calls it inside load()'s try,
  // so the catch at :712 turns a session that S09 dealt normally into the error page, with the
  // SecurityError as its message. Keeping the place is optional (A34: "a session simply does not
  // come back"); dealing the problems is not.
  it('a fresh visit still deals problem 1 when the browser refuses storage access', async () => {
    undo = refuseStorage();
    const harness = await open(fakeDrills(), CURATED, { defaultStorage: true });
    expect(text(harness, 'drill-error')).toBe('');
    expect(page(harness)?.getAttribute('data-phase')).toBe('answering');
    expect(text(harness, 'drill-progress')).toBe('Problem 1 of 3');
  });

  // Reproduces: submit() (drill-session.component.ts:903-913) persists the graded place *before*
  // the save, then drops the save's outcome when the page has gone (`token !== this.token` at :905
  // and :910 return before `answered[slot].carded`, `saved` and the final persist()). The record
  // did land, but the kept place says it did not: on Back the result is `data-saved="false"` and
  // the summary under-counts the cards made ("The 2 you missed" for 3 wrong answers, all carded).
  it('an answer saved after the learner left comes back saved, and its card is counted', async () => {
    let land!: (value: Recorded) => void;
    const record = vi
      .fn<() => Promise<Recorded>>()
      .mockImplementationOnce(
        () =>
          new Promise<Recorded>((resolve) => {
            land = resolve;
          }),
      )
      .mockImplementation(() => Promise.resolve(RECORDED));
    const harness = await open(fakeDrills({ record }), CURATED);
    await answerNotTenpai(harness);
    expect(el(harness, 'drill-result')!.getAttribute('data-saved')).toBe('false');

    // The learner leaves (Claude's *Open Settings*, or any other page) while IndexedDB is writing.
    await away(harness);
    land(RECORDED);
    await settle(harness);
    await back(harness);

    expect(page(harness)?.getAttribute('data-resumed')).toBe('true');
    expect.soft(el(harness, 'drill-result')!.getAttribute('data-saved')).toBe('true');
    await next(harness);
    await answerNotTenpai(harness);
    await next(harness);
    await answerNotTenpai(harness);
    await next(harness);
    expect(text(harness, 'drill-score')).toContain('0 of 3 right');
    expect(text(harness, 'drill-score')).toContain('The 3 you missed are in My mistakes');
  });

  // Reproduces: the same early return (drill-session.component.ts:910) for a save that *fails*
  // after the page has gone. The kept place still says graded with no save error, so on Back the
  // learner sees an ordinary result and goes on, never told the answer (and its card) were lost.
  // Before L.8 Back dealt the session again, so the problem was asked again.
  it('an answer whose save failed after the learner left says so on Back', async () => {
    let refuse!: (error: Error) => void;
    const record = vi
      .fn<() => Promise<Recorded>>()
      .mockImplementationOnce(
        () =>
          new Promise<Recorded>((_resolve, reject) => {
            refuse = reject;
          }),
      )
      .mockImplementation(() => Promise.resolve(RECORDED));
    const harness = await open(fakeDrills({ record }), CURATED);
    await answerNotTenpai(harness);

    await away(harness);
    refuse(new Error('QuotaExceededError'));
    await settle(harness);
    await back(harness);

    expect(page(harness)?.getAttribute('data-phase')).toBe('graded');
    expect(text(harness, 'drill-save-error')).toContain('could not be saved');
  });
});
