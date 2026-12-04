/**
 * M4.2–M4.5 — the coach in a game: the graded decision, the card a mistake makes, and the hint.
 */

import { describe, expect, it } from 'vitest';

import type { Action } from '@contracts/actions.js';
import { tileStrToKind } from '@contracts/tiles.js';
import type { TileStr } from '@contracts/tiles.js';

import { analyzeDecision } from './decisions.js';
import { gradeDrill, modelAnswer } from './drill-grade.js';
import { gradeGameDecision, hintFor } from './game.js';
import { viewOf } from './testkit.js';
import type { PositionSpec } from './testkit.js';

function discards(tiles: readonly TileStr[], riichi: readonly TileStr[] = []): Action[] {
  const plain = [...new Set(tiles)].map((tile): Action => ({ type: 'discard', tile }));
  return [...plain, ...riichi.map((tile): Action => ({ type: 'discard', tile, riichi: true }))];
}

function handTiles(spec: PositionSpec): TileStr[] {
  const me = viewOf(spec).players[spec.seat ?? 0]!;
  return [...me.hand!, ...(me.drawn === null ? [] : [me.drawn])];
}

const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

/** Nobody in riichi; 3m is an inaccuracy (the M2.7 fixture). */
const EFFICIENCY: PositionSpec = { hand: '34m46p89s11122z55z', drawn: '5z' };
/** West in riichi, the learner far from tenpai: 4m is a defense mistake, 9m and 1z are safe. */
const DEFENSE: PositionSpec = { hand: '1479m258p369s123z', drawn: '5z', seats: westRiichi };

describe('gradeGameDecision', () => {
  it('stores what analyzeDecision says, with its explanation', () => {
    const view = viewOf(EFFICIENCY);
    const options = discards(handTiles(EFFICIENCY));
    const chosen: Action = { type: 'discard', tile: '3m' };
    const result = gradeGameDecision({ view, options, chosen });
    expect(result.verdicts).toEqual(analyzeDecision({ view, options, chosen }));
    expect(result.explanation).toEqual(expect.any(String));
    expect(result.explanation!.length).toBeGreaterThan(10);
  });

  it('makes an efficiency card from an efficiency fault, which the drill marks wrong the same way', () => {
    const view = viewOf(EFFICIENCY);
    const result = gradeGameDecision({
      view,
      options: discards(handTiles(EFFICIENCY)),
      chosen: { type: 'discard', tile: '3m' },
    });
    expect(result.verdicts[0]?.grade).toBe('inaccuracy');
    expect(result.card?.type).toBe('efficiency');
    // The card is the position the learner met: asked again, the same cut is wrong again.
    const again = gradeDrill(result.card!, { type: 'efficiency', tile: '3m' });
    expect(again.correct).toBe(false);
    expect(again.verdict).toMatchObject({ kind: 'efficiency', grade: 'inaccuracy' });
  });

  it('makes a defense card from a defense mistake', () => {
    const result = gradeGameDecision({
      view: viewOf(DEFENSE),
      options: discards(handTiles(DEFENSE)),
      chosen: { type: 'discard', tile: '4m' },
    });
    expect(result.verdicts[0]).toMatchObject({ kind: 'defense', grade: 'mistake' });
    expect(result.card?.type).toBe('defense');
    expect(gradeDrill(result.card!, modelAnswer(result.card!)).correct).toBe(true);
  });

  it('makes no card from a good move', () => {
    const view = viewOf(EFFICIENCY);
    const options = discards(handTiles(EFFICIENCY));
    const best = hintFor({ view, options }).best!;
    const result = gradeGameDecision({ view, options, chosen: best });
    expect(result.verdicts[0]?.grade).toBe('best');
    expect(result.card).toBeNull();
  });

  it('makes no card when the game did not offer every tile (kuikae)', () => {
    // The same fault, but 4p was not a legal discard: a drill on the whole hand asks something else.
    const view = viewOf(EFFICIENCY);
    const options = discards(handTiles(EFFICIENCY).filter((tile) => tile !== '4p'));
    const result = gradeGameDecision({ view, options, chosen: { type: 'discard', tile: '3m' } });
    expect(result.verdicts[0] !== undefined && result.verdicts[0].grade !== 'best').toBe(true);
    expect(result.card).toBeNull();
  });

  it('makes no card from a missed win: no drill asks whether to win', () => {
    const spec: PositionSpec = { hand: '23499m567p23456s', drawn: '1s', seat: 1 };
    const result = gradeGameDecision({
      view: viewOf(spec),
      options: [{ type: 'tsumo' }, ...discards(handTiles(spec))],
      chosen: { type: 'discard', tile: '1s' },
    });
    expect(result.verdicts[0]).toMatchObject({ kind: 'missed-win', grade: 'mistake' });
    expect(result.card).toBeNull();
  });

  it('grades nothing, and makes nothing, for a pass with no win on offer', () => {
    const spec: PositionSpec = { hand: '123m11789p5568s2z', seat: 1, seats: { 0: { pond: '5s' } } };
    const result = gradeGameDecision({
      view: viewOf(spec),
      options: [{ type: 'pon', tiles: ['5s', '5s'] }, { type: 'pass' }],
      chosen: { type: 'pass' },
    });
    expect(result).toEqual({ verdicts: [], explanation: null, card: null });
  });
});

describe('hintFor', () => {
  it('points at a discard the review would grade best', () => {
    const view = viewOf(EFFICIENCY);
    const options = discards(handTiles(EFFICIENCY));
    const hint = hintFor({ view, options });
    expect(hint.best?.type).toBe('discard');
    // AC-G4: what the hint says the move gets is what grading the move gives.
    expect(hint.verdicts).toEqual(analyzeDecision({ view, options, chosen: hint.best! }));
    expect(hint.verdicts[0]?.grade).toBe('best');
    // And it is among the discards a mistake's verdict calls better.
    const wrong = analyzeDecision({ view, options, chosen: { type: 'discard', tile: '3m' } })[0];
    expect(wrong?.kind === 'efficiency' && wrong.better).toContain(
      hint.best?.type === 'discard' ? hint.best.tile : null,
    );
  });

  it('points at the safe tile when a riichi is on the table and the hand is far away', () => {
    const view = viewOf(DEFENSE);
    const options = discards(handTiles(DEFENSE));
    const hint = hintFor({ view, options });
    expect(hint.verdicts[0]).toMatchObject({ kind: 'defense', grade: 'best' });
    expect(['9m', '1z']).toContain(hint.best?.type === 'discard' ? hint.best.tile : null);
  });

  it('declares riichi when staying dama would be a yakuless-dama mistake', () => {
    // 123m 789p 11s 456s 79s + 2z: tenpai on 8s by kanchan with no yaku once 2z goes.
    const spec: PositionSpec = { hand: '123m789p1145679s', drawn: '2z' };
    const view = viewOf(spec);
    const options = discards(handTiles(spec), ['2z']);
    const hint = hintFor({ view, options });
    expect(hint.best).toEqual({ type: 'discard', tile: '2z', riichi: true });
    expect(hint.verdicts.every((verdict) => verdict.grade !== 'mistake')).toBe(true);
  });

  it('always says win when a win is offered', () => {
    const spec: PositionSpec = { hand: '23499m567p23456s', drawn: '1s', seat: 1 };
    const hint = hintFor({
      view: viewOf(spec),
      options: [...discards(handTiles(spec)), { type: 'tsumo' }],
    });
    expect(hint.best).toEqual({ type: 'tsumo' });
  });

  it('says pass rather than a call that leaves no yaku', () => {
    const spec: PositionSpec = { hand: '123m11789p5568s2z', seat: 1, seats: { 0: { pond: '5s' } } };
    const hint = hintFor({
      view: viewOf(spec),
      options: [{ type: 'pon', tiles: ['5s', '5s'] }, { type: 'pass' }],
    });
    expect(hint.best).toEqual({ type: 'pass' });
  });

  it('has no opinion when nothing offered is graded apart', () => {
    // A pon of a value honour keeps a yaku: pon and pass are both ungraded.
    const spec: PositionSpec = {
      hand: '11z234m567p23s789s',
      seat: 1,
      seats: { 0: { pond: '1z' } },
    };
    const hint = hintFor({
      view: viewOf(spec),
      options: [{ type: 'pon', tiles: ['1z', '1z'] }, { type: 'pass' }],
    });
    expect(hint).toEqual({ best: null, verdicts: [], explanation: null, ties: [], avoid: [] });
  });
});

/** West in riichi, the learner 1-shanten with an ankan on offer: §6.5's push/fold row. */
const PUSH: PositionSpec = { hand: '1111m2349p56778s', drawn: '5z', seats: westRiichi };

describe('the S06 review fixes', () => {
  it('makes no card from a push/fold slip: the defense drill would grade it by the fold standard (S6)', () => {
    const view = viewOf(PUSH);
    const options = discards(handTiles(PUSH));
    const slips = options
      .map((chosen) => gradeGameDecision({ view, options, chosen }))
      .filter((result) => result.verdicts[0]?.grade === 'mistake');
    expect(slips.length).toBeGreaterThan(0);
    for (const slip of slips) {
      expect(slip.verdicts[0]?.kind).toBe('dominated-discard');
      expect(slip.card).toBeNull();
    }
  });

  it('ranks a move it does not grade behind every move it grades sound (S1)', () => {
    const view = viewOf(PUSH);
    const options: Action[] = [
      { type: 'ankan', kind: tileStrToKind('1m') },
      ...discards(handTiles(PUSH)),
    ];
    const hint = hintFor({ view, options });
    expect(hint.best?.type).toBe('discard');
    expect(hint.verdicts[0]).toMatchObject({ kind: 'dominated-discard', grade: 'good' });
  });

  it('names the other discards it grades the same, each once, and never the pick (S8)', () => {
    const view = viewOf(PUSH);
    const options = discards(handTiles(PUSH));
    const hint = hintFor({ view, options });
    const pick = hint.best?.type === 'discard' ? hint.best.tile : null;
    const tiles = hint.ties.map((tie) => (tie.type === 'discard' ? tie.tile : null));
    expect(tiles).not.toContain(pick);
    expect(new Set(tiles).size).toBe(tiles.length);
    for (const tie of hint.ties) {
      expect(analyzeDecision({ view, options, chosen: tie })[0]?.grade).toBe(
        hint.verdicts[0]?.grade,
      );
    }
  });

  it('words its explanation as a proposal: nobody has cut the tile yet (S8)', () => {
    for (const spec of [DEFENSE, PUSH]) {
      const hint = hintFor({ view: viewOf(spec), options: discards(handTiles(spec)) });
      expect(hint.explanation).toMatch(/Cutting /);
      expect(hint.explanation).not.toMatch(/You cut|the choice is yours/);
    }
  });
});
