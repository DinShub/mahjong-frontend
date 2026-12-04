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
 * M5.5–M5.6: the Claude panel under a verdict, against a fake SDK (**MOCKED**). What it shows with
 * and without a key, streaming, failures, the chat and its reset on a new subject.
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

function render(withKey: boolean): ComponentFixture<HostComponent> {
  fake = fakeSdk();
  TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      provideRouter([]),
      { provide: ANTHROPIC_SDK, useValue: () => Promise.resolve(fake.module) },
    ],
  });
  if (withKey) TestBed.inject(ClaudeKeyService).set('sk-ant-test-3333');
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

describe('ClaudeCoachComponent', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('renders nothing at all without a key (§8.1)', () => {
    const fixture = render(false);
    expect(q(fixture, 'claude-coach')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });

  it('Explain streams Claude’s text in as text, then the button goes', async () => {
    const fixture = render(true);
    fake.replies.push({ deltas: ['<b>The 3m</b> ', 'is slower.'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);

    const answer = q(fixture, 'claude-answer');
    expect(answer?.textContent).toBe('<b>The 3m</b> is slower.');
    // Shown as text: Claude's markup is never parsed into elements.
    expect(answer?.querySelector('b')).toBeNull();
    expect(q(fixture, 'claude-explain')).toBeNull();
    expect(q(fixture, 'claude-live')?.textContent?.trim()).toBe("Claude's explanation is ready.");

    const content = fake.streams[0]?.params.messages[0]?.content as string;
    expect(content).toContain('<choice>The learner discarded 3m.</choice>');
  });

  it('a follow-up question carries the conversation so far, text only', async () => {
    const fixture = render(true);
    fake.replies.push({ deltas: ['First.'] }, { deltas: ['Second.'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    ask(fixture, 'Why not the 9s?');
    await settle(fixture);

    const messages = fake.streams[1]?.params.messages ?? [];
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[1]?.content).toBe('First.');
    expect(messages[2]?.content).toBe('<request>The learner asks: Why not the 9s?</request>');
    expect(all(fixture, 'claude-asked').map((e) => e.textContent?.trim())).toEqual([
      'You: Why not the 9s?',
    ]);
    expect(all(fixture, 'claude-answer').map((e) => e.textContent)).toEqual(['First.', 'Second.']);
  });

  it('a failure shows its sentence with role=alert and a Settings link, and joins no history', async () => {
    const fixture = render(true);
    fake.replies.push({ error: apiError(401, 'authentication_error') }, { deltas: ['ok'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);

    const error = q(fixture, 'claude-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.dataset['kind']).toBe('auth');
    expect(error?.textContent).toMatch(/rejected this key/);
    expect(q(fixture, 'claude-settings-link')?.getAttribute('href')).toBe('/settings');
    // Explain is still there to try again, and the failed turn is not sent back.
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    expect(fake.streams[1]?.params.messages).toHaveLength(1);
  });

  it('an empty reply is a failure, joins no history, and the next question still works (S07 C6)', async () => {
    const fixture = render(true);
    fake.replies.push({ deltas: [] }, { deltas: ['Second.'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'claude-error')?.textContent).toContain('came back empty');
    ask(fixture, 'Why?');
    await settle(fixture);
    const messages = fake.streams[1]?.params.messages ?? [];
    expect(messages.map((m) => m.role)).toEqual(['user']);
    expect(messages[0]?.content).toContain('<position>');
    expect(all(fixture, 'claude-answer').map((e) => e.textContent)).toEqual(['Second.']);
  });

  it('a 400 shows a copyable detail', async () => {
    const fixture = render(true);
    fake.replies.push({ error: apiError(400, 'invalid_request_error', 'bad field') });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'claude-error-detail')?.textContent).toContain('bad field');
  });

  it('Stop aborts the request and drops the partial turn', async () => {
    const fixture = render(true);
    fake.replies.push({ hang: true });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    expect(q(fixture, 'claude-streaming')).not.toBeNull();
    expect(fake.streams[0]?.signal?.aborted).toBe(false);

    (q(fixture, 'claude-stop') as HTMLButtonElement).click();
    await settle(fixture);
    expect(fake.streams[0]?.signal?.aborted).toBe(true);
    expect(all(fixture, 'claude-turn')).toHaveLength(0);
    expect(q(fixture, 'claude-explain')).not.toBeNull();
  });

  it('a new subject aborts what is in flight and starts a new, empty conversation (§8.3)', async () => {
    const fixture = render(true);
    fake.replies.push({ deltas: ['About the 3m.'] }, { hang: true }, { deltas: ['About the 4p.'] });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    ask(fixture, 'And then?');
    await settle(fixture);
    expect(fake.streams[1]?.signal?.aborted).toBe(false);

    fixture.componentInstance.subject.set(second);
    fixture.detectChanges();
    await settle(fixture);
    expect(fake.streams[1]?.signal?.aborted).toBe(true);
    expect(all(fixture, 'claude-turn')).toHaveLength(0);

    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    const messages = fake.streams[2]?.params.messages ?? [];
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toContain('discarded 4p');
  });

  it('leaving the screen aborts a request in flight', async () => {
    const fixture = render(true);
    fake.replies.push({ hang: true });
    (q(fixture, 'claude-explain') as HTMLButtonElement).click();
    await settle(fixture);
    fixture.destroy();
    expect(fake.streams[0]?.signal?.aborted).toBe(true);
  });
});
