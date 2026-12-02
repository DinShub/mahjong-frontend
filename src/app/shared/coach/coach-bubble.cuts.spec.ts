import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { analyzeDecision } from '@coach/decisions.js';
import { analyzeEfficiency, gradeEfficiency } from '@coach/efficiency.js';
import { viewOf } from '@coach/testkit.js';
import type { PositionSpec } from '@coach/testkit.js';
import type { Verdict } from '@coach/verdict.js';
import type { Action } from '@contracts/actions';
import type { TileStr } from '@contracts/tiles';

import { CoachBubbleComponent } from './coach-bubble.component';

/**
 * Regression review (S04a, milestone D, D.10): the coach bubble's cut chips and trade row, fed
 * real analyzer verdicts.
 */

function render(verdict: Verdict): HTMLElement {
  TestBed.configureTestingModule({ imports: [CoachBubbleComponent] });
  const fixture = TestBed.createComponent(CoachBubbleComponent);
  fixture.componentRef.setInput('verdict', verdict);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const label = (chip: Element): string => chip.querySelector('.label')?.textContent?.trim() ?? '';

describe('CoachBubbleComponent, cut chips and trade row (review R2, R3)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('dominated discard: labels exactly one chip "yours" when the hand holds 0p and 5p', () => {
    // Push/fold (West in riichi, learner tenpai-ish). Defense keeps red fives as rows of their
    // own, so the push/fold table has a `0p` row *and* a `5p` row. The learner cut the plain 5p.
    const push: PositionSpec = {
      hand: '234m067p55p456s33z',
      drawn: '4z',
      seats: {
        0: { pond: '9s 9p' },
        1: { pond: '1z 2z' },
        2: { pond: '3z 7zr', riichi: true },
        3: { pond: '6z 5z' },
      },
    };
    const view = viewOf(push);
    const me = view.players[view.mySeat!]!;
    const tiles = [...new Set([...me.hand!, me.drawn!])] as TileStr[];
    const verdict = analyzeDecision({
      view,
      options: tiles.map((tile): Action => ({ type: 'discard', tile })),
      chosen: { type: 'discard', tile: '5p' },
    }).find((v) => v.kind === 'dominated-discard');
    expect(verdict?.kind).toBe('dominated-discard');
    if (verdict?.kind !== 'dominated-discard') return;
    expect(verdict.table.map((row) => row.tile)).toEqual(expect.arrayContaining(['0p', '5p']));

    const root = render(verdict);
    const yours = [...root.querySelectorAll('[data-testid="coach-cuts"] li')].filter(
      (chip) => label(chip) === 'yours',
    );
    // The learner cut one tile. Only its chip may say so.
    expect(yours.map((chip) => chip.getAttribute('data-testid'))).toEqual(['cut-5p']);
    expect(root.querySelector('[data-testid="cut-0p"]')?.classList.contains('is-you')).toBe(false);
  });

  it('trade row: never shows your cut with more "tiles that help" than the better one', () => {
    // The dev showcase's own "Mistake" verdict (mochi-showcase.component.ts): from the 1-shanten
    // hand, cutting 1z goes back to 2-shanten. At 2-shanten more tiles "help" (19) than the best
    // cut's 12 at 1-shanten, so the trade row reads "1z 19 to 4p 12 tiles that help" — the better
    // cut looks worse, under a voice line that says it is better.
    const verdict = gradeEfficiency(
      analyzeEfficiency(viewOf({ hand: '34m46p89s11122z55z', drawn: '5z' })),
      '1z',
    );
    expect(verdict.grade).toBe('mistake');

    const root = render(verdict);
    // Tiles that help are not comparable across shanten: the row is not drawn for a step back.
    expect(root.querySelector('[data-testid="coach-trade"]')).toBeNull();
    // …and the chip for that cut keeps its words at full strength: only its tile fades.
    const mine = root.querySelector('[data-testid="cut-1z"]');
    expect(mine?.classList.contains('drop')).toBe(true);
    expect(mine?.querySelector('.label')?.textContent?.trim()).toBe('yours');
  });

  it('labels a cut that is both best and yours with both words', () => {
    const verdict = gradeEfficiency(
      analyzeEfficiency(viewOf({ hand: '34m46p89s11122z55z', drawn: '5z' })),
      '8s',
    );
    expect(verdict.grade).toBe('best');
    const root = render(verdict);
    expect(label(root.querySelector('[data-testid="cut-8s"]')!)).toBe('best, yours');
  });
});
