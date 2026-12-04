import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';

import { putRecord } from '@core/storage/database';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';

import { ProgressComponent } from './progress.component';
import { progressFixture } from './progress.fixture';

/**
 * AC-P1: Progress's numbers match a hand count over a fixture database. The real storage service
 * on an in-memory IndexedDB, the real component; the hand count is in `progress.fixture.ts`. The
 * same fixture is written into a real browser's database by `e2e/progress.spec.ts`.
 */

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/**
 * Turns of the event loop until the screen has drawn everything it read: the boxes, and no
 * "Counting your answers…" left. fake-indexeddb answers on timers, so a fixed number of turns
 * would pass today and break on a larger fixture (S08 review). At most 1,000.
 */
async function settle(fixture: ComponentFixture<ProgressComponent>): Promise<void> {
  const root = fixture.nativeElement as HTMLElement;
  for (let turn = 0; turn < 1_000; turn++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const boxes = root.querySelector('[data-testid="boxes"], [data-testid="boxes-empty"]');
    const counting = root.querySelector('[data-testid="what-next-loading"]');
    if (boxes !== null && counting === null) return;
  }
  throw new Error('Progress was still loading after 1,000 turns');
}

async function render(now: number, seed: boolean): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    imports: [ProgressComponent],
    providers: [
      provideRouter([]),
      { provide: IDB_FACTORY, useValue: new IDBFactory() },
      { provide: STORAGE_MANAGER, useValue: undefined },
    ],
  });
  if (seed) {
    const data = progressFixture(now);
    const db = await TestBed.inject(StorageService).db();
    for (const record of data.attempts) await putRecord(db, 'attempts', record);
    for (const record of data.decisions) await putRecord(db, 'decisions', record);
    for (const record of data.cards) await putRecord(db, 'srsCards', record);
  }
  const fixture = TestBed.createComponent(ProgressComponent);
  fixture.detectChanges();
  await settle(fixture);
  return fixture.nativeElement as HTMLElement;
}

describe('Progress numbers (M6.1, AC-P1)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('match the hand count over the fixture database', async () => {
    const now = Date.now();
    const root = await render(now, true);
    const { expected } = progressFixture(now);

    for (const [skill, want] of Object.entries(expected.skills)) {
      const row = root.querySelector(`[data-testid="accuracy-${skill}"]`);
      expect(row, skill).not.toBeNull();
      expect(text(row?.querySelector('[data-testid="last50"]')), `${skill}, last 50`).toBe(
        want.last50 ?? 'none yet',
      );
      expect(text(row?.querySelector('[data-testid="last200"]')), `${skill}, last 200`).toBe(
        want.last200 ?? 'none yet',
      );
    }

    expected.boxes.forEach((count, index) => {
      expect(text(root.querySelector(`[data-testid="box-${String(index + 1)}"] b`))).toBe(
        String(count),
      );
    });
    expect(text(root.querySelector('[data-testid="box-mastered"] b'))).toBe(
      String(expected.mastered),
    );
    expect(text(root.querySelector('[data-testid="boxes-due"]'))).toBe(
      `${String(expected.due)} cards are due now, of ${String(expected.total)} in all.`,
    );
    // The review button takes exactly the cards due.
    expect(root.querySelector('[data-testid="boxes-review"]')?.getAttribute('href')).toBe(
      `/drills/play?source=mistakes&type=mixed&length=${String(expected.due)}`,
    );

    // What next reads the same numbers: waits is the weakest at 3 of 7.
    expect(text(root.querySelector('[data-testid="rule-reason"]'))).toBe(
      'Waits is your weakest skill: 3 of 7 right (43%) over your last 7 answers.',
    );
  });

  it('an empty database shows every zero state', async () => {
    const root = await render(Date.now(), false);
    for (const skill of ['efficiency', 'waits', 'scoring', 'defense', 'game']) {
      const row = root.querySelector(`[data-testid="accuracy-${skill}"]`);
      expect(text(row?.querySelector('[data-testid="last50"]'))).toBe('none yet');
      expect(text(row?.querySelector('[data-testid="last200"]'))).toBe('none yet');
    }
    expect(root.querySelector('[data-testid="boxes-empty"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="rule-start"]')).not.toBeNull();
  });
});
