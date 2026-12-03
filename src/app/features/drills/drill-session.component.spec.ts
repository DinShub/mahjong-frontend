/**
 * The drill session page's own bookkeeping, with the drill service stood in for: what happens when
 * the rest of a session cannot be made, when a save is slow, and when a curated session is run
 * again. Everything else about a session is played end to end in `e2e/drills.spec.ts`.
 *
 * These began as the S05 review's failing tests (`docs/review/S05/regression.md`, R2, R4, R7).
 */

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { gradeDrill } from '@coach/drill-grade.js';
import type { DrillAnswer, DrillResult } from '@coach/drill-grade.js';
import type { Problem } from '@coach/drill.js';
import { position } from '@coach/testkit.js';

import { DrillSessionComponent } from './drill-session.component';
import { DrillService } from './drill.service';
import type { Recorded, SessionItem } from './drill.service';

@Component({ template: '' })
class BlankComponent {}

/** A tenpai 13-tile hand (the tricky-waits nobetan), as a generated waits problem. */
const WAITS: Problem = {
  id: 'rev-0:40:1:waits',
  type: 'waits',
  difficulty: 'normal',
  position: position({ hand: '1234m567p234678s', seat: 1, dora: ['3z'] }),
};

/** A stand-in for the drill service: the real grader, and whatever storage a test wants. */
function fakeDrills(overrides: Partial<Record<keyof DrillService, unknown>> = {}): DrillService {
  return {
    generate: vi.fn(),
    prefetch: vi.fn(),
    problem: vi.fn(() => Promise.resolve(WAITS)),
    grade: vi.fn((question: SessionItem['question'], answer: DrillAnswer) =>
      Promise.resolve<DrillResult>(gradeDrill(question, answer)),
    ),
    due: vi.fn(() => Promise.resolve([])),
    curatedItems: vi.fn(() => Promise.resolve(null)),
    record: vi.fn(() => Promise.resolve({ attempt: {}, card: null } as unknown as Recorded)),
    snapshot: vi.fn(() => Promise.resolve([])),
    ...overrides,
  } as unknown as DrillService;
}

async function openSession(drills: DrillService, url: string): Promise<RouterTestingHarness> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        [
          { path: 'drills/play', component: DrillSessionComponent },
          { path: 'drills', component: BlankComponent },
          { path: '', component: BlankComponent },
        ],
        withComponentInputBinding(),
      ),
      { provide: DrillService, useValue: drills },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  await settle(harness);
  return harness;
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  for (let i = 0; i < 5; i++) {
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

function text(harness: RouterTestingHarness, testId: string): string {
  return el(harness, testId)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

async function answerNotTenpai(harness: RouterTestingHarness): Promise<void> {
  el(harness, 'not-tenpai')!.click();
  harness.detectChanges();
  el(harness, 'check-waits')!.click();
  await settle(harness);
}

describe('DrillSessionComponent', () => {
  it('says so when the rest of a generated session cannot be made, and ends it there', async () => {
    // Problem 1 comes; the run for the other nine fails (a worker that died, a run that threw).
    const drills = fakeDrills({
      generate: vi.fn((_seed: string, _type: string, _difficulty: string, count: number) =>
        count === 1 ? Promise.resolve([WAITS]) : Promise.reject(new Error('worker died')),
      ),
    });
    const harness = await openSession(
      drills,
      '/drills/play?source=generated&type=waits&difficulty=normal&length=10&seed=rev',
    );
    expect(el(harness, 'drill-problem')).not.toBeNull();
    // The learner is told at once, on the problem they are working on.
    expect(text(harness, 'drill-rest-note')).toContain('The rest of the session could not be made');
    expect(el(harness, 'drill-rest-note')!.getAttribute('role')).toBe('alert');

    await answerNotTenpai(harness);
    expect(text(harness, 'drill-next')).toBe('See how you did');
    el(harness, 'drill-next')!.click();
    await settle(harness);
    expect(el(harness, 'drill-summary')).not.toBeNull();
    expect(text(harness, 'drill-score')).toContain('0 of 1 right');
    expect(text(harness, 'drill-live')).toContain('Session done: 0 of 1 right.');
    expect(text(harness, 'drill-live')).toContain('could not be made');
  });

  it('ends with the summary, announced, when the rest comes back short while the learner waits', async () => {
    let rest: (problems: Problem[]) => void = () => undefined;
    const drills = fakeDrills({
      generate: vi.fn((_seed: string, _type: string, _difficulty: string, count: number) =>
        count === 1
          ? Promise.resolve([WAITS])
          : new Promise<Problem[]>((resolve) => {
              rest = resolve;
            }),
      ),
    });
    const harness = await openSession(
      drills,
      '/drills/play?source=generated&type=waits&difficulty=normal&length=3&seed=rev',
    );
    await answerNotTenpai(harness);
    expect(text(harness, 'drill-next')).toBe('Next problem');
    el(harness, 'drill-next')!.click();
    await settle(harness);
    expect(el(harness, 'drill-loading')).not.toBeNull();

    // The generator ran out of hands after the first problem.
    rest([WAITS]);
    await settle(harness);
    expect(el(harness, 'drill-summary')).not.toBeNull();
    expect(text(harness, 'drill-rest-note')).toContain('found 1 of 3 problems');
    expect(text(harness, 'drill-live')).toContain('Session done: 0 of 1 right.');
  });

  it('announces the final count without waiting for the last save', async () => {
    // A save that takes a moment (IndexedDB under load, a slow phone).
    let land: (value: Recorded) => void = () => undefined;
    const drills = fakeDrills({
      record: vi.fn(
        () =>
          new Promise<Recorded>((resolve) => {
            land = resolve;
          }),
      ),
    });
    const harness = await openSession(drills, `/drills/play?problem=${WAITS.id}`);
    await answerNotTenpai(harness);
    // The result is on screen with its button; the learner moves on at once.
    el(harness, 'drill-next')!.click();
    await settle(harness);
    expect(text(harness, 'drill-live')).toBe('Session done: 0 of 1 right.');

    land({ attempt: {}, card: { id: 'drill:x' } } as unknown as Recorded);
    await settle(harness);
    expect(text(harness, 'drill-score')).toContain('0 of 1 right');
    // The card the save made is counted once it lands.
    expect(text(harness, 'drill-score')).toContain('The one you missed is in My mistakes');
  });

  it('runs a curated set again in place: the same URL, a fresh start', async () => {
    const item = {
      key: 'nobetan',
      question: { type: WAITS.type, position: WAITS.position },
      ref: 'curated:tricky-waits:nobetan',
      problemId: null,
      difficulty: null,
      card: null,
      curated: {
        setId: 'tricky-waits',
        setTitle: 'Tricky waits',
        item: { id: 'nobetan', title: 'Nobetan' },
      },
    } as unknown as SessionItem;
    const curatedItems = vi.fn(() => Promise.resolve({ title: 'Tricky waits', items: [item] }));
    const harness = await openSession(
      fakeDrills({ curatedItems }),
      '/drills/play?source=curated&set=tricky-waits',
    );
    await answerNotTenpai(harness);
    el(harness, 'drill-next')!.click();
    await settle(harness);
    expect(el(harness, 'drill-summary')).not.toBeNull();

    const again = el(harness, 'drill-again')!;
    expect(again.tagName).toBe('BUTTON');
    again.click();
    await settle(harness);
    expect(el(harness, 'drill-summary')).toBeNull();
    expect(el(harness, 'drill-problem')).not.toBeNull();
    expect(curatedItems).toHaveBeenCalledTimes(2);
  });
});
