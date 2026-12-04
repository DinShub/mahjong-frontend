import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';

import { analyzeEfficiency, gradeEfficiency } from '@coach/efficiency.js';
import { position, viewOf } from '@coach/testkit.js';

import { ANTHROPIC_SDK } from '@core/claude/claude-coach.service';
import { ClaudeKeyService } from '@core/claude/claude-key.service';
import { apiError, fakeSdk } from '@core/claude/claude.testkit';
import type { FakeSdk } from '@core/claude/claude.testkit';
import type { CoachSubject } from '@core/claude/prompt';

import { ClaudeCoachComponent } from './claude-coach.component';

/**
 * S07 regression review (docs/review/S07/regression.md): the Claude panel, hosted as in its own
 * spec, against the fake SDK (**MOCKED**).
 */

const spec = { hand: '34m46p89s11122z55z', drawn: '5z' as const };
const verdict = gradeEfficiency(analyzeEfficiency(viewOf(spec)), '3m');
const first: CoachSubject = {
  context: 'drill',
  drillType: 'efficiency',
  position: position(spec),
  choice: 'discarded 3m',
  verdicts: [verdict],
};
const second: CoachSubject = { ...first, choice: 'discarded 4p' };

@Component({
  imports: [ClaudeCoachComponent],
  template: `<mj-claude-coach [subject]="subject()" />`,
})
class HostComponent {
  readonly subject = signal<CoachSubject>(first);
}

let fake: FakeSdk;

function render(): ComponentFixture<HostComponent> {
  fake = fakeSdk();
  TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      provideRouter([]),
      { provide: ANTHROPIC_SDK, useValue: () => Promise.resolve(fake.module) },
    ],
  });
  TestBed.inject(ClaudeKeyService).set('sk-ant-review-3333');
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  return fixture;
}

const q = (fixture: ComponentFixture<HostComponent>, id: string): HTMLElement | null =>
  (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`);
const all = (fixture: ComponentFixture<HostComponent>, id: string): HTMLElement[] => [
  ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(`[data-testid="${id}"]`),
];

async function settle(fixture: ComponentFixture<HostComponent>): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  fixture.detectChanges();
}

function ask(fixture: ComponentFixture<HostComponent>, text: string): void {
  const input = q(fixture, 'claude-question') as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  (q(fixture, 'claude-ask') as HTMLButtonElement).click();
}

describe('ClaudeCoachComponent, S07 regression review', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('R5: Explain after the learner opened with a question does not send the position and verdict again', async () => {
    // §4.8: "The first user turn of a conversation is <position>, <choice>, <verdict> and
    // <request>; a follow-up is only the learner's question." Opening with a question already sent
    // the decision; Explain is still offered (explained() looks only for a done Explain turn), and
    // clicking it sends the whole decision block — position text and verdict JSON — a second time.
    const fixture = render();
    fake.replies.push({ deltas: ['Because of the 9s.'] }, { deltas: ['The 3m is slower.'] });
    ask(fixture, 'Why not the 9s?');
    await settle(fixture);
    expect(fake.streams[0]?.params.messages[0]?.content).toContain('<position>');

    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    const messages = fake.streams[1]?.params.messages ?? [];
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[2]?.content).not.toContain('<position>');
    expect(messages[2]?.content).not.toContain('<verdict>');
  });

  it('R6: once a retry succeeds, the earlier failure is no longer on screen as an alert', async () => {
    // A 529 on Explain, then Explain again, which works. The "Claude is busy" alert stays above the
    // explanation for as long as the panel lives.
    const fixture = render();
    fake.replies.push(
      { error: apiError(529, 'overloaded_error') },
      { deltas: ['The 3m is slower.'] },
    );
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'claude-error')?.dataset['kind']).toBe('busy');

    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    expect(all(fixture, 'claude-answer').map((e) => e.textContent)).toEqual(['The 3m is slower.']);
    expect(q(fixture, 'claude-error')).toBeNull();
  });

  it('guard: a reply that completes after the subject changed is dropped, and joins no history', async () => {
    // The fake's scripted reply does not stop on abort, so this is the "stale outcome" path: the
    // old request finishes OK after the learner moved on.
    const fixture = render();
    fake.replies.push({ deltas: ['About ', 'the 3m.'] }, { deltas: ['About the 4p.'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    fixture.componentInstance.subject.set(second);
    fixture.detectChanges();
    await settle(fixture);
    expect(fake.streams[0]?.signal?.aborted).toBe(true);
    expect(all(fixture, 'claude-turn')).toHaveLength(0);
    expect(q(fixture, 'claude-explain')).not.toBeNull();

    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    const messages = fake.streams[1]?.params.messages ?? [];
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toContain('discarded 4p');
    expect(all(fixture, 'claude-answer').map((e) => e.textContent)).toEqual(['About the 4p.']);
  });

  it('guard: the same subject object set again keeps the conversation', async () => {
    const fixture = render();
    fake.replies.push({ deltas: ['About the 3m.'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    fixture.componentInstance.subject.set(first);
    fixture.detectChanges();
    await settle(fixture);
    expect(all(fixture, 'claude-answer').map((e) => e.textContent)).toEqual(['About the 3m.']);
  });
});
