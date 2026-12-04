import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';

import { ANTHROPIC_SDK } from '@core/claude/claude-coach.service';
import type { AnthropicSdk } from '@core/claude/claude-coach.service';
import { ClaudeKeyService } from '@core/claude/claude-key.service';
import { SoundService } from '@core/sound/sound.service';

import { SettingsComponent } from './settings.component';

/**
 * S07 regression review (docs/review/S07/regression.md): Settings → Claude coach, *Test key*,
 * against a fake SDK whose Models API answers only when the test says so (**MOCKED**).
 */

let retrieved: string[];
let answer: (() => void) | null;

/** A stand-in SDK whose `models.retrieve` waits for `answer()`. */
function heldSdk(): AnthropicSdk {
  class HeldAnthropic {
    readonly models = {
      retrieve: (id: string) => {
        retrieved.push(id);
        return new Promise((resolve) => {
          answer = () => resolve({ id, type: 'model' });
        });
      },
    };
  }
  return { Anthropic: HeldAnthropic, default: HeldAnthropic } as unknown as AnthropicSdk;
}

function render(): ComponentFixture<SettingsComponent> {
  retrieved = [];
  answer = null;
  const sdk = heldSdk();
  TestBed.configureTestingModule({
    imports: [SettingsComponent],
    providers: [
      provideRouter([]),
      { provide: ANTHROPIC_SDK, useValue: () => Promise.resolve(sdk) },
      { provide: SoundService, useValue: { hasVoice: () => false } },
    ],
  });
  TestBed.inject(ClaudeKeyService).set('sk-ant-review-5555');
  const fixture = TestBed.createComponent(SettingsComponent);
  fixture.detectChanges();
  return fixture;
}

const q = (fixture: ComponentFixture<SettingsComponent>, id: string): HTMLElement | null =>
  (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`);

async function settle(fixture: ComponentFixture<SettingsComponent>): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  fixture.detectChanges();
}

describe('SettingsComponent → Claude coach, S07 regression review', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('R4: a Test key that was running when the model changed does not report the new model as working', async () => {
    const fixture = render();
    (q(fixture, 'claude-test-key') as HTMLButtonElement).click();
    await settle(fixture);
    expect(retrieved).toEqual(['claude-opus-5-5']);

    // While Opus is being checked, the learner picks Haiku: the result line clears…
    (q(fixture, 'claude-model-claude-haiku-5-5') as HTMLButtonElement).click();
    fixture.detectChanges();
    answer?.();
    await settle(fixture);

    // …and then the Opus answer comes back labelled with the model selected *now*.
    expect(retrieved).toEqual(['claude-opus-5-5']);
    expect(q(fixture, 'claude-test-result')?.textContent ?? '').not.toContain('Haiku');
  });

  it('R4: a Test key that was running when the key was forgotten does not overwrite "forgotten" with "works"', async () => {
    const fixture = render();
    (q(fixture, 'claude-test-key') as HTMLButtonElement).click();
    await settle(fixture);
    (q(fixture, 'claude-forget-key') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(q(fixture, 'claude-test-result')?.textContent?.trim()).toBe(
      'The key is forgotten in this browser.',
    );

    answer?.();
    await settle(fixture);
    expect(TestBed.inject(ClaudeKeyService).hasKey()).toBe(false);
    expect(q(fixture, 'claude-test-result')?.textContent?.trim()).toBe(
      'The key is forgotten in this browser.',
    );
  });
});
