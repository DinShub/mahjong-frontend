/**
 * S07 regression review (docs/review/S07/regression.md): the Claude panel inside a real drill
 * session. Suspected: the panel resets — conversation gone, stream aborted — when the session's
 * computed `claudeSubject` re-emits because something unrelated changed right after the result
 * appears (the attempt's save landing and `saved` flipping; the rest of a generated session
 * arriving). **Guard**: it does not, because `claudeSubject` reads only `current`, `result` and
 * `lastAnswer`, and `current` keeps the same item object when the rest is appended.
 *
 * Drill service stood in for as in `drill-session.component.spec.ts`; Claude is the fake SDK
 * (**MOCKED**).
 */

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { gradeDrill } from '@coach/drill-grade.js';
import type { DrillAnswer, DrillResult } from '@coach/drill-grade.js';
import type { Problem } from '@coach/drill.js';
import { position } from '@coach/testkit.js';

import { ANTHROPIC_SDK } from '@core/claude/claude-coach.service';
import { ClaudeKeyService } from '@core/claude/claude-key.service';
import { fakeSdk } from '@core/claude/claude.testkit';
import type { FakeSdk } from '@core/claude/claude.testkit';

import { DrillSessionComponent } from './drill-session.component';
import { DrillService } from './drill.service';
import type { Recorded, SessionItem } from './drill.service';

@Component({ template: '' })
class BlankComponent {}

const WAITS: Problem = {
  id: 'rev-0:40:1:waits',
  type: 'waits',
  difficulty: 'normal',
  position: position({ hand: '1234m567p234678s', seat: 1, dora: ['3z'] }),
};
const WAITS_2: Problem = { ...WAITS, id: 'rev-0:41:1:waits' };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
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

describe('DrillSessionComponent with Claude, S07 regression review', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('guard: the conversation survives the save landing and the rest of the session arriving; Next ends it', async () => {
    const saved = deferred<Recorded>();
    const rest = deferred<Problem[]>();
    const drills = {
      generate: vi.fn((_s: string, _t: string, _d: string, count: number) =>
        count === 1 ? Promise.resolve([WAITS]) : rest.promise,
      ),
      prefetch: vi.fn(),
      problem: vi.fn(),
      grade: vi.fn((question: SessionItem['question'], answer: DrillAnswer) =>
        Promise.resolve<DrillResult>(gradeDrill(question, answer)),
      ),
      due: vi.fn(() => Promise.resolve([])),
      curatedItems: vi.fn(() => Promise.resolve(null)),
      record: vi.fn(() => saved.promise),
      snapshot: vi.fn(() => Promise.resolve([])),
    } as unknown as DrillService;

    const fake: FakeSdk = fakeSdk();
    fake.replies.push({ hang: true });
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
        { provide: ANTHROPIC_SDK, useValue: () => Promise.resolve(fake.module) },
      ],
    });
    TestBed.inject(ClaudeKeyService).set('sk-ant-review-4444');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      '/drills/play?source=generated&type=waits&difficulty=normal&length=10&seed=rev',
    );
    await settle(harness);

    el(harness, 'not-tenpai')!.click();
    harness.detectChanges();
    el(harness, 'check-waits')!.click();
    await settle(harness);
    expect(el(harness, 'drill-result')?.dataset['saved']).toBe('false');

    (el(harness, 'claude-explain') as HTMLButtonElement).click();
    await settle(harness);
    expect(el(harness, 'claude-streaming')).not.toBeNull();
    const signal = fake.streams[0]?.signal;
    expect(signal?.aborted).toBe(false);

    // The attempt's save lands: `saved` flips, `answered` is rewritten.
    saved.resolve({ attempt: {}, card: null } as unknown as Recorded);
    await settle(harness);
    expect(el(harness, 'drill-result')?.dataset['saved']).toBe('true');
    expect(signal?.aborted).toBe(false);
    expect(el(harness, 'claude-streaming')).not.toBeNull();

    // The other nine problems arrive: `items` is a new array.
    rest.resolve([WAITS, WAITS_2]);
    await settle(harness);
    expect(signal?.aborted).toBe(false);
    expect(el(harness, 'claude-streaming')).not.toBeNull();

    // The next problem is a new subject: what was in flight is aborted and the panel goes.
    el(harness, 'drill-next')!.click();
    await settle(harness);
    expect(signal?.aborted).toBe(true);
    expect(el(harness, 'claude-coach')).toBeNull();
  });
});
