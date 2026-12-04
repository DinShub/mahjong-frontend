import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { analyzeDefense, gradeDefense } from '@coach/defense.js';
import { analyzeEfficiency, gradeEfficiency } from '@coach/efficiency.js';
import { explain } from '@coach/templates.js';
import { viewOf } from '@coach/testkit.js';
import type { Verdict } from '@coach/verdict.js';
import { voiceLine } from '@coach/voice.js';
import { analyzeWaits, gradeWaits } from '@coach/waits.js';

import { CoachBubbleComponent } from './coach-bubble.component';
import { GLOSSARY } from './glossary';

/**
 * D.10 — the coach bubble: the tile-faced coach, the speech bubble (grade tag, voice line, *In
 * numbers*), and the cut chips with `best` and `yours` in words. One verdict in, all of it out.
 */

const oneShanten = { hand: '34m46p89s11122z55z', drawn: '5z' as const };
const efficiency = analyzeEfficiency(viewOf(oneShanten));

/** A host that projects buttons the way M4.4 will. */
@Component({
  imports: [CoachBubbleComponent],
  template: `
    <mj-coach-bubble [verdict]="verdict()">
      <div mjCoachActions>
        <button type="button" data-testid="take-back">Take it back</button>
        <button type="button" data-testid="keep-playing">Keep playing</button>
      </div>
      <p class="note">Taking it back turns this into a practice game.</p>
    </mj-coach-bubble>
  `,
})
class HostComponent {
  readonly verdict = input.required<Verdict>();
}

function render(verdict: Verdict): HTMLElement {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentRef.setInput('verdict', verdict);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const text = (root: HTMLElement, id: string): string =>
  root.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('CoachBubbleComponent', () => {
  it('shows the grade in words with its basis, the voice line, and the template under it', () => {
    const verdict = gradeEfficiency(efficiency, '3m');
    expect(verdict.grade).toBe('inaccuracy');
    const root = render(verdict);

    expect(text(root, 'coach-grade')).toBe('Inaccuracy exact');
    expect(text(root, 'coach-say')).toBe(voiceLine(verdict));
    expect(text(root, 'coach-say')).toMatch(/^Nearly! (4p|6p|8s|9s) keeps more tiles in play\.$/);
    // In numbers: the §6.6 template, unchanged and always there.
    expect(text(root, 'coach-in-numbers')).toBe(`In numbers: ${explain(verdict)}`);
    // The plain sentence restates the verdict's two counts.
    expect(text(root, 'coach-detail')).toContain('After 3m, 8 tiles help you.');
    // The coach itself is decoration; the words are the bubble.
    expect(root.querySelector('mj-coach-face')?.getAttribute('aria-hidden')).toBe('true');
    // The section is named by the voice line.
    const section = root.querySelector('section.coach');
    const say = root.querySelector('[data-testid="coach-say"]');
    expect(section?.getAttribute('aria-labelledby')).toBe(say?.id);
  });

  it('labels the best cut and your cut in words, not only in colour', () => {
    const root = render(gradeEfficiency(efficiency, '3m'));
    const cuts = root.querySelector('[data-testid="coach-cuts"]');
    expect(cuts).not.toBeNull();

    const yours = root.querySelector('[data-testid="cut-3m"]');
    expect(yours?.classList.contains('is-you')).toBe(true);
    expect(yours?.querySelector('.label')?.textContent?.trim()).toBe('yours');
    expect(yours?.querySelector('b')?.textContent?.trim()).toBe('8');

    const best = root.querySelectorAll('li.is-best');
    expect(best.length).toBeGreaterThan(0);
    for (const chip of best) {
      expect(chip.querySelector('.label')?.textContent?.trim()).toBe('best');
      expect(chip.querySelector('b')?.textContent?.trim()).toBe('12');
    }
    // A cut that goes back a step is drawn fainter, and still named by its shanten.
    const back = root.querySelector('[data-testid="cut-1z"]');
    expect(back?.classList.contains('drop')).toBe(true);
    expect(back?.querySelector('.label')?.textContent?.trim()).toBe('2-shanten');
  });

  it('shows your cut against the better one when you were short of best', () => {
    const root = render(gradeEfficiency(efficiency, '3m'));
    const trade = root.querySelector('[data-testid="coach-trade"]');
    expect(trade?.textContent).toContain('8');
    expect(trade?.textContent).toContain('12');
    expect(trade?.querySelectorAll('mj-tile')).toHaveLength(2);
  });

  it('shows no trade for a best cut, and tags it in jade', () => {
    const best = render(gradeEfficiency(efficiency, '8s'));
    expect(best.querySelector('[data-testid="coach-trade"]')).toBeNull();
    expect(text(best, 'coach-grade')).toBe('Best exact');
    expect(best.querySelector('[data-testid="coach-grade"]')?.getAttribute('data-tone')).toBe(
      'good',
    );
  });

  it('projects the caller’s buttons and note into the bubble', () => {
    const root = render(gradeEfficiency(efficiency, '1z'));
    const bubble = root.querySelector('.bubble');
    expect(bubble?.querySelector('[data-testid="take-back"]')?.textContent).toBe('Take it back');
    expect(bubble?.querySelector('[data-testid="keep-playing"]')?.textContent).toBe('Keep playing');
    expect(bubble?.querySelector('.note')).not.toBeNull();
    expect(root.querySelector('[data-testid="coach-grade"]')?.getAttribute('data-tone')).toBe(
      'slip',
    );
  });

  it('badges a defense verdict heuristic, and chips each cut by its tier', () => {
    const spec = {
      hand: '239m567p456s5577z',
      drawn: '2s' as const,
      seats: {
        0: { pond: '9s 8s 1p' },
        1: { pond: '2z 7m 3s' },
        2: { pond: '1z 9m 4pr', riichi: true },
        3: { pond: '4z 6m 2s' },
      },
    };
    const verdict = gradeDefense(analyzeDefense(viewOf(spec)), '6p');
    const root = render(verdict);
    expect(text(root, 'coach-grade')).toBe('Mistake heuristic');
    expect(text(root, 'coach-say')).toMatch(/^Careful! (9m|2s) was a safer tile here\.$/);
    expect(root.querySelector('[data-testid="cut-6p"] b')?.textContent?.trim()).toBe('T4');
    expect(root.querySelector('[data-testid="cut-6p"] .label')?.textContent?.trim()).toBe('yours');
    expect(root.querySelector('[data-testid="cut-9m"] .label')?.textContent?.trim()).toBe('best');
  });

  it('draws no chips for a kind with no table of cuts', () => {
    const table = analyzeWaits(viewOf({ hand: '33345m678p789s11z' }));
    const root = render(gradeWaits(table, ['6m']));
    expect(root.querySelector('[data-testid="coach-cuts"]')).toBeNull();
    expect(text(root, 'coach-grade')).toBe('Not quite exact');
    expect(text(root, 'coach-say')).toBe("Let's check: this hand waits on 3m, 6m and 1z.");
  });

  // M6.4 (SPEC.md §10.1): every verdict card carries the glossary, a native popover.
  it('carries the seven glossary terms behind a Terms button that controls them', () => {
    const root = render(gradeEfficiency(efficiency, '3m'));
    const button = root.querySelector('[data-testid="coach-terms"]');
    const glossary = root.querySelector<HTMLElement>('[data-testid="coach-glossary"]');
    expect(button?.textContent?.trim()).toBe('Terms');
    expect(glossary).not.toBeNull();
    expect(glossary?.hasAttribute('popover')).toBe(true);
    expect(button?.getAttribute('popovertarget')).toBe(glossary?.id);
    expect(button?.getAttribute('aria-controls')).toBe(glossary?.id);
    expect(glossary?.getAttribute('role')).toBe('dialog');
    expect(document.getElementById(glossary?.getAttribute('aria-labelledby') ?? '')).not.toBeNull();
    const terms = [...(glossary?.querySelectorAll('dt') ?? [])].map((dt) => dt.textContent?.trim());
    expect(terms).toEqual(GLOSSARY.map((entry) => entry.term));
    expect(terms).toEqual(['Shanten', 'Ukeire', 'Genbutsu', 'Suji', 'Kabe', 'One-chance', 'Fu']);
    for (const dd of glossary?.querySelectorAll('dd') ?? []) {
      expect(dd.textContent?.trim().length).toBeGreaterThan(40);
    }
  });

  it('gives two bubbles on one page their own glossary ids', () => {
    const first = render(gradeEfficiency(efficiency, '3m'));
    const second = TestBed.createComponent(HostComponent);
    second.componentRef.setInput('verdict', gradeEfficiency(efficiency, '4p'));
    second.detectChanges();
    const id = (root: HTMLElement) =>
      root.querySelector('[data-testid="coach-glossary"]')?.id ?? '';
    expect(id(first)).not.toBe(id(second.nativeElement as HTMLElement));
  });
});
