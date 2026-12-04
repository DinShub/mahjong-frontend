/**
 * S06 regression review — `hintFor` (M4.3) and `gradeGameDecision` (M4.5) edge cases.
 */

import { describe, expect, it } from 'vitest';

import type { Action } from '@contracts/actions.js';
import { tileStrToKind } from '@contracts/tiles.js';
import type { TileStr } from '@contracts/tiles.js';

import { analyzeDecision } from '@coach/decisions.js';
import { hintFor } from '@coach/game.js';
import { viewOf } from '@coach/testkit.js';
import type { PositionSpec } from '@coach/testkit.js';

function handTiles(spec: PositionSpec): TileStr[] {
  const me = viewOf(spec).players[spec.seat ?? 0]!;
  return [...me.hand!, ...(me.drawn === null ? [] : [me.drawn])];
}

function discards(tiles: readonly TileStr[]): Action[] {
  return [...new Set(tiles)].map((tile): Action => ({ type: 'discard', tile }));
}

/** West in riichi (the fixture `src/coach/game.spec.ts` uses). */
const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

describe('hintFor (review)', () => {
  it('does not recommend an ungraded kan over every discard in a push/fold spot', () => {
    // 1-shanten (111m 234p 567s + 78s, 1m and 9p loose), West in riichi: §6.5's push/fold row, so
    // every discard is graded `dominated-discard`, whose best grade is `good` (weight 3). The ankan
    // of 1m is not graded at all and so "weighs as correct" (2): it wins the hint outright, for
    // every hand like this, whatever the discards are. The coach has no opinion on the kan; it
    // should not be the move it recommends during an opponent's riichi.
    const spec: PositionSpec = { hand: '1111m2349p56778s', drawn: '5z', seats: westRiichi };
    const view = viewOf(spec);
    const ankan: Action = { type: 'ankan', kind: tileStrToKind('1m') };
    const options: Action[] = [...discards(handTiles(spec)), ankan];

    // The premise: the discards are push/fold-graded and none of them can be `best`.
    const graded = discards(handTiles(spec)).map(
      (chosen) => analyzeDecision({ view, options, chosen })[0]!,
    );
    expect(graded.every((verdict) => verdict.kind === 'dominated-discard')).toBe(true);
    expect(graded.some((verdict) => verdict.grade === 'good')).toBe(true);
    expect(analyzeDecision({ view, options, chosen: ankan })).toEqual([]);

    const hint = hintFor({ view, options });
    expect(hint.best?.type).toBe('discard');
  });
});
