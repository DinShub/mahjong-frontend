import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';

import { ANTHROPIC_SDK } from '@core/claude/claude-coach.service';
import { ClaudeKeyService } from '@core/claude/claude-key.service';
import { apiError, fakeSdk } from '@core/claude/claude.testkit';
import type { FakeSdk } from '@core/claude/claude.testkit';
import { StorageService } from '@core/storage/storage.service';

import { ProgressComponent } from './progress.component';

/**
 * S07 regression review (docs/review/S07/regression.md): Progress with a key — asking twice,
 * leaving mid-request, a failure then a retry. Storage is an empty stand-in; Claude is the fake SDK
 * (**MOCKED**). All guards: each suspected path behaves.
 */

let fake: FakeSdk;

const PLAN = {
  summary: 'Start with waits.',
  focus: [{ drillType: 'waits', source: 'generated', difficulty: 'easy', reason: 'Untried.' }],
};

async function render(): Promise<ComponentFixture<ProgressComponent>> {
  fake = fakeSdk();
  TestBed.configureTestingModule({
    imports: [ProgressComponent],
    providers: [
      provideRouter([]),
      { provide: ANTHROPIC_SDK, useValue: () => Promise.resolve(fake.module) },
      {
        provide: StorageService,
        useValue: {
          listAttempts: () => Promise.resolve([]),
          allDecisions: () => Promise.resolve([]),
          allCards: () => Promise.resolve([]),
        },
      },
    ],
  });
  TestBed.inject(ClaudeKeyService).set('sk-ant-review-6666');
  const fixture = TestBed.createComponent(ProgressComponent);
  fixture.detectChanges();
  await settle(fixture);
  return fixture;
}

const q = (fixture: ComponentFixture<ProgressComponent>, id: string): HTMLElement | null =>
  (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`);

async function settle(fixture: ComponentFixture<ProgressComponent>): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  fixture.detectChanges();
}

describe('ProgressComponent with a key, S07 regression review', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('guard: two clicks on Ask before the page re-renders send one request', async () => {
    const fixture = await render();
    fake.replies.push({ deltas: [JSON.stringify(PLAN)] }, { deltas: [JSON.stringify(PLAN)] });
    const button = q(fixture, 'study-ask') as HTMLButtonElement;
    button.click();
    button.click();
    await settle(fixture);
    expect(fake.streams).toHaveLength(1);
    expect(q(fixture, 'study-summary')?.textContent).toBe('Start with waits.');
  });

  it('guard: leaving the page mid-request aborts the request', async () => {
    const fixture = await render();
    fake.replies.push({ hang: true });
    (q(fixture, 'study-ask') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'study-loading')).not.toBeNull();
    // The rule stays on screen while Claude reads (§4.8).
    expect(q(fixture, 'rule-start')).not.toBeNull();
    expect(fake.streams[0]?.signal?.aborted).toBe(false);
    fixture.destroy();
    expect(fake.streams[0]?.signal?.aborted).toBe(true);
  });

  it('guard: a failure keeps the rule and its button; a retry then shows the plan', async () => {
    const fixture = await render();
    fake.replies.push(
      { error: apiError(529, 'overloaded_error') },
      { deltas: [JSON.stringify(PLAN)] },
    );
    (q(fixture, 'study-ask') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'study-error')?.textContent).toMatch(/Claude is busy/);
    expect(q(fixture, 'rule-start')).not.toBeNull();

    (q(fixture, 'study-ask') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'study-error')).toBeNull();
    expect(q(fixture, 'study-summary')?.textContent).toBe('Start with waits.');
    const start = q(fixture, 'study-start') as HTMLAnchorElement;
    expect(start.getAttribute('href')).toBe(
      '/drills/play?source=generated&type=waits&difficulty=easy&length=10',
    );
    expect(q(fixture, 'study-ask')?.textContent?.trim()).toBe('Ask Claude again');
  });

  it('C9: a plan Claude gave earlier comes back on a return visit, marked as earlier, with no new request', async () => {
    const first = await render();
    fake.replies.push({ deltas: [JSON.stringify(PLAN)] });
    (q(first, 'study-ask') as HTMLButtonElement).click();
    await settle(first);
    expect(q(first, 'study-by')?.textContent).toMatch(/from your drill and game record/);
    first.destroy();

    // Back to Progress in the same page: the root service, and its kept plan, are still there.
    const again = TestBed.createComponent(ProgressComponent);
    again.detectChanges();
    await settle(again);
    expect(fake.streams).toHaveLength(1);
    expect(q(again, 'study-summary')?.textContent).toBe('Start with waits.');
    expect(q(again, 'study-by')?.textContent).toMatch(/asked earlier in this session/);
  });

  it('C9: a kept plan is not shown once the key is forgotten', async () => {
    const first = await render();
    fake.replies.push({ deltas: [JSON.stringify(PLAN)] });
    (q(first, 'study-ask') as HTMLButtonElement).click();
    await settle(first);
    first.destroy();
    TestBed.inject(ClaudeKeyService).forget();

    const again = TestBed.createComponent(ProgressComponent);
    again.detectChanges();
    await settle(again);
    expect(q(again, 'study-summary')).toBeNull();
    expect(q(again, 'rule-start')).not.toBeNull();
  });
});
