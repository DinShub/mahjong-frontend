import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Verdict } from '@coach/verdict.js';

import { putRecord } from '@core/storage/database';
import type { AttemptRecord } from '@core/storage/schema';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';

import { HomeComponent } from '@features/home/home.component';

import { ProgressComponent } from './progress.component';
import { FIXTURE_POSITION } from './progress.fixture';

/**
 * **[M6.1, S08 review]** One learner, one set of answers, two screens: the same percentage.
 *
 * M6.1 moved Progress and *What next* to `percentOf(correct, answered)` because
 * `Math.round(ratio * 100)` rounds a true .5 down when the ratio is not exact in binary
 * (`study.ts`: "0.575 * 100 is 57.49999…, which would round to 57"). Home's skill snapshot shows the
 * same number — accuracy per drill type over the last 50 answers — and once rounded
 * the ratio (`home.component.ts → percent`), so with 23 of 40 right the two screens disagreed.
 */

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/**
 * Turns of the event loop until `ready` matches: fake-indexeddb answers on timers, so a fixed
 * number of turns would pass today and break on a larger fixture (S08 review). At most 1,000.
 */
async function settle<T>(fixture: ComponentFixture<T>, ready: string): Promise<void> {
  for (let turn = 0; turn < 1_000; turn++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    if ((fixture.nativeElement as HTMLElement).querySelector(ready) !== null) return;
  }
  throw new Error(`nothing matched ${ready} after 1,000 turns`);
}

/** 40 efficiency answers, the newest 23 right. */
function answers(now: number): AttemptRecord[] {
  return Array.from({ length: 40 }, (_unused, i) => {
    const correct = i >= 17;
    return {
      id: `s08-percent-${String(i)}`,
      drillType: 'efficiency',
      source: 'generated',
      problemId: `s08-percent-${String(i)}:0:0:efficiency`,
      position: FIXTURE_POSITION,
      answer: { type: 'efficiency', tile: '5z' },
      verdict: {
        kind: 'efficiency',
        basis: 'exact',
        grade: correct ? 'best' : 'mistake',
        chosen: '5z',
        table: [],
        reasons: [],
      } as unknown as Verdict,
      correct,
      at: now - (40 - i) * 60_000,
    };
  });
}

describe('S08 review: the same accuracy on Home and on Progress', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [HomeComponent, ProgressComponent],
      providers: [
        provideRouter([]),
        { provide: IDB_FACTORY, useValue: new IDBFactory() },
        { provide: STORAGE_MANAGER, useValue: undefined },
      ],
    });
    const db = await TestBed.inject(StorageService).db();
    for (const record of answers(Date.now())) await putRecord(db, 'attempts', record);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('23 of 40 right reads as one percentage on both screens', async () => {
    const progress = TestBed.createComponent(ProgressComponent);
    progress.detectChanges();
    await settle(progress, '[data-testid="accuracy-efficiency"] [data-testid="last50"] b');
    const progressCell = (progress.nativeElement as HTMLElement).querySelector(
      '[data-testid="accuracy-efficiency"] [data-testid="last50"] b',
    );

    const home = TestBed.createComponent(HomeComponent);
    home.detectChanges();
    await settle(home, '[data-testid="skill-efficiency"] b');
    const homeLine = (home.nativeElement as HTMLElement).querySelector(
      '[data-testid="skill-efficiency"] b',
    );

    // Both are over the same 40 answers: the counts beside each agree.
    expect(text(progressCell?.parentElement)).toContain('23 of 40');
    expect(text(homeLine?.parentElement)).toContain('23 of 40');
    expect(text(homeLine), 'Home').toBe(text(progressCell));
  });
});
