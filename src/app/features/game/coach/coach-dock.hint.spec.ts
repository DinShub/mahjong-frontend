import { describe, expect, it } from 'vitest';

import type { Hint } from '@coach/game.js';
import { tileStrToKind } from '@contracts/tiles';
import type { Action } from '@contracts/actions';

import { hintSentence } from './coach-dock.component';

/**
 * Mochi's line for a hint (M4.3, the S06 review's S8): it says the move, or why there is none,
 * and never claims a grading that did not happen.
 */

function hint(overrides: Partial<Hint>): Hint {
  return { best: null, verdicts: [], explanation: null, ties: [], avoid: [], ...overrides };
}

const cut = (tile: string): Action => ({ type: 'discard', tile }) as Action;

describe('hintSentence', () => {
  it('names the cut', () => {
    expect(hintSentence(hint({ best: cut('5p') }), 'western')).toBe("I'd cut the 5 of circles.");
  });

  it('names the discards it grades the same, so one pick is not read as the only one', () => {
    expect(hintSentence(hint({ best: cut('1m'), ties: [cut('9p'), cut('2z')] }), 'western')).toBe(
      "I'd cut the 1 of characters. The 9 of circles and the South wind grade the same.",
    );
  });

  it('says it does not grade a choice it does not grade, rather than that it grades them all alike', () => {
    const line = hintSentence(hint({}), 'western');
    expect(line).toBe("I don't grade this choice: any of these is yours to make.");
    expect(line).not.toMatch(/the same/);
  });

  it('names what it would avoid when that is its only opinion', () => {
    const line = hintSentence(
      hint({ avoid: [{ type: 'pon', tiles: ['5s', '5s'] } as Action] }),
      'western',
    );
    expect(line).toBe("I'd avoid calling pon. I don't grade the rest, so that choice is yours.");
  });

  it('writes a kan or the nine-terminal draw out in words', () => {
    expect(
      hintSentence(hint({ best: { type: 'ankan', kind: tileStrToKind('1m') } }), 'western'),
    ).toBe("I'd go for a closed kan.");
    expect(hintSentence(hint({ best: { type: 'kyuushu' } as Action }), 'western')).toBe(
      "I'd go for the nine-terminal draw.",
    );
  });
});
