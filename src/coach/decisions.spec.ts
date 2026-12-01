/**
 * M2.7 — coached-game decisions (`SPEC.md` §6.5): a fixture that produces each verdict kind, and
 * the cases that must produce none.
 */

import { describe, expect, it } from 'vitest';

import type { Action } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';

import { analyzeDecision } from './decisions.js';
import { viewOf } from './testkit.js';
import type { PositionSpec } from './testkit.js';

/** A discard of every tile in hand, plus riichi on the ones named. */
function discards(tiles: readonly TileStr[], riichi: readonly TileStr[] = []): Action[] {
  const plain = [...new Set(tiles)].map((tile): Action => ({ type: 'discard', tile }));
  return [...plain, ...riichi.map((tile): Action => ({ type: 'discard', tile, riichi: true }))];
}

function handTiles(spec: PositionSpec): TileStr[] {
  const view = viewOf(spec);
  const me = view.players[view.mySeat!]!;
  return [...me.hand!, ...(me.drawn === null ? [] : [me.drawn])];
}

/** West declared on its third discard. */
const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

describe('analyzeDecision', () => {
  it('efficiency: a discard with nobody in riichi', () => {
    const spec: PositionSpec = { hand: '34m46p89s11122z55z', drawn: '5z' };
    const [verdict, ...rest] = analyzeDecision({
      view: viewOf(spec),
      options: discards(handTiles(spec)),
      chosen: { type: 'discard', tile: '3m' },
    });
    expect(rest).toEqual([]);
    expect(verdict).toMatchObject({ kind: 'efficiency', basis: 'exact', grade: 'inaccuracy' });
  });

  it('defense: a riichi on the table and a hand two or more from tenpai', () => {
    // 147m 258p 369s 1234z + 5z: nowhere near tenpai. 9m is genbutsu; 5m is not.
    const spec: PositionSpec = { hand: '1479m258p369s123z', drawn: '5z', seats: westRiichi };
    const [verdict] = analyzeDecision({
      view: viewOf(spec),
      options: discards(handTiles(spec)),
      chosen: { type: 'discard', tile: '4m' },
    });
    expect(verdict).toMatchObject({ kind: 'defense', basis: 'heuristic', grade: 'mistake' });
    expect(verdict?.kind === 'defense' && verdict.better).toEqual(['9m', '1z']);
  });

  it('dominated-discard: at 1-shanten, flag a tile another beats on both speed and safety', () => {
    // 234m 567p 456s 22s + 8m 3z 4z, West in riichi with 3z in its pond. Every cut of a single is
    // 1-shanten. Cutting 3z (genbutsu, T0) keeps 8m and 4z: more tiles than cutting 4z, which
    // keeps 3z with one copy already gone. So 4z is dominated by 3z; 3z itself is not.
    const seats: PositionSpec['seats'] = {
      0: { pond: '9s 9p' },
      1: { pond: '1z 2z' },
      2: { pond: '3z 7zr', riichi: true },
      3: { pond: '6z 5z' },
    };
    const spec: PositionSpec = { hand: '2348m567p22456s3z', drawn: '4z', seats };
    const view = viewOf(spec);
    const options = discards(handTiles(spec));
    const [dominated] = analyzeDecision({ view, options, chosen: { type: 'discard', tile: '4z' } });
    expect(dominated).toMatchObject({
      kind: 'dominated-discard',
      basis: 'exact',
      grade: 'mistake',
    });
    expect(dominated?.kind === 'dominated-discard' && dominated.better).toContain('3z');
    const [fine] = analyzeDecision({ view, options, chosen: { type: 'discard', tile: '3z' } });
    expect(fine).toMatchObject({ kind: 'dominated-discard', grade: 'good' });
  });

  it('missed-win: a tsumo offered and a discard chosen', () => {
    const spec: PositionSpec = { hand: '23499m567p23456s', drawn: '1s', seat: 1 };
    const [verdict] = analyzeDecision({
      view: viewOf(spec),
      options: [{ type: 'tsumo' }, ...discards(handTiles(spec))],
      chosen: { type: 'discard', tile: '1s' },
    });
    expect(verdict).toMatchObject({
      kind: 'missed-win',
      basis: 'exact',
      grade: 'mistake',
      better: { type: 'tsumo' },
      table: { tile: '1s', by: 'tsumo' },
    });
  });

  it('missed-win: a ron on the last discard, passed', () => {
    // East (dealer) has thrown 1s; South waits on 1s/4s.
    const spec: PositionSpec = { hand: '23499m567p23456s', seat: 1, seats: { 0: { pond: '1s' } } };
    const [verdict] = analyzeDecision({
      view: viewOf(spec),
      options: [{ type: 'ron' }, { type: 'pass' }],
      chosen: { type: 'pass' },
    });
    expect(verdict).toMatchObject({ kind: 'missed-win', table: { tile: '1s', by: 'ron' } });
  });

  it('yakuless-call: a pon that leaves no yaku to build', () => {
    // South holds 123m 11p 789p 55s 68s 2z and pons East's 5s. After it: terminals in three
    // suits (no tanyao), no suit near honitsu, one pair (no toitoi), a single South wind (no
    // yakuhai). The coach sees no yaku.
    const spec: PositionSpec = { hand: '123m11789p5568s2z', seat: 1, seats: { 0: { pond: '5s' } } };
    const [verdict] = analyzeDecision({
      view: viewOf(spec),
      options: [{ type: 'pon', tiles: ['5s', '5s'] }, { type: 'pass' }],
      chosen: { type: 'pon', tiles: ['5s', '5s'] },
    });
    expect(verdict).toMatchObject({
      kind: 'yakuless-call',
      basis: 'heuristic',
      grade: 'mistake',
      better: { type: 'pass' },
    });
  });

  it('no verdict for a call that keeps a yaku: a pon of a value honour', () => {
    // East (dealer, East round) pons a 1z: double East is the yaku.
    // The same junk as the yakuless pon above, but the pair is East and North threw the third.
    const spec: PositionSpec = {
      hand: '123m11789p68s11z2z',
      seats: { 0: { pond: '9s' }, 1: { pond: '9p' }, 2: { pond: '8p' }, 3: { pond: '1z' } },
    };
    const view = viewOf(spec);
    // Not vacuous: this is a call window on North's 1z.
    expect([view.phase, view.turn]).toEqual(['awaiting-calls', 3]);
    const pon = (tile: TileStr): Action => ({ type: 'pon', tiles: [tile, tile] });
    expect(
      analyzeDecision({ view, options: [pon('1z'), { type: 'pass' }], chosen: pon('1z') }),
    ).toEqual([]);
  });

  it('yakuless-dama: closed tenpai with no yaku, riichi offered and not taken', () => {
    // 123m 789p 456s 11s 79s + 2z: cutting 2z is tenpai on 8s (kanchan) with no yaku — terminals
    // in it (no tanyao), a kanchan (no pinfu). Riichi on 2z was offered.
    const spec: PositionSpec = { hand: '123m789p1145679s', drawn: '2z' };
    const verdicts = analyzeDecision({
      view: viewOf(spec),
      options: discards(handTiles(spec), ['2z']),
      chosen: { type: 'discard', tile: '2z' },
    });
    // Worst grade first: the cut itself was the best one, but the decision is the dama mistake.
    expect(verdicts.map((v) => [v.kind, v.grade])).toEqual([
      ['yakuless-dama', 'mistake'],
      ['efficiency', 'best'],
    ]);
    expect(verdicts[0]).toMatchObject({
      better: { type: 'discard', tile: '2z', riichi: true },
      table: { waits: [{ tile: '8s', left: 4 }], yaku: [] },
    });
  });

  describe('dama is only judged when riichi could have changed something (S04 review)', () => {
    const graded = (spec: PositionSpec, riichiOn: TileStr, cut: TileStr): string[] =>
      analyzeDecision({
        view: viewOf(spec),
        options: discards(handTiles(spec), [riichiOn]),
        chosen: { type: 'discard', tile: cut },
      }).map((v) => `${v.kind}:${v.grade}`);

    it('every wait dead: a hand with tanyao and nothing left to win on is no dama mistake (R3)', () => {
      // The riichi-note hand below, with all four 7s in the ponds (real turn order, East to cut).
      const spec: PositionSpec = {
        hand: '234m567p2245668s',
        drawn: '1z',
        seats: {
          0: { pond: '9m 1m' },
          1: { pond: '7s 7s' },
          2: { pond: '7s 9p' },
          3: { pond: '7s 1p' },
        },
      };
      expect(graded(spec, '1z', '1z')).toEqual(['efficiency:best']);
    });

    it('karaten: a tanki on a face the hand holds four of has nothing to win on', () => {
      // 4444m 123p 456p 789p + 1z: cutting 1z waits on a fifth 4m. (As efficiency it is a mistake —
      // cutting a 4m leaves a live 1z tanki — but no dama verdict: riichi would change nothing.)
      expect(graded({ hand: '4444m123456789p', drawn: '1z' }, '1z', '1z')).toEqual([
        'efficiency:mistake',
      ]);
    });

    it('furiten: riichi cannot bring a ron back, so staying dama is not a yakuless-dama mistake', () => {
      // The yakuless-dama hand above, with its 8s wait already in East's own pond.
      const spec: PositionSpec = {
        hand: '123m789p1145679s',
        drawn: '2z',
        seats: { 0: { pond: '8s' }, 1: { pond: '1z' }, 2: { pond: '9m' }, 3: { pond: '3z' } },
      };
      expect(graded(spec, '2z', '2z')).toEqual(['efficiency:best']);
    });
  });

  it('missed-win in a chankan window names the kan being robbed, not the last meld (R1)', () => {
    // South pon'd 5m, then chi'd 234p, and now adds the fourth 5m. The engine turns the pon into
    // the shouminkan where it stood, so the kan is South's first meld. East waits on 5m (46m) and
    // passes the ron. Phase and turn are what the engine's view shows in that window.
    const view = viewOf({
      hand: '46m789p456678s11z',
      seats: { 1: { melds: '[shouminkan:555*5m@2] [chi:3*24p@0]' } },
    });
    view.phase = 'awaiting-chankan';
    view.turn = 1;
    const [verdict] = analyzeDecision({
      view,
      options: [{ type: 'ron' }, { type: 'pass' }],
      chosen: { type: 'pass' },
    });
    expect(verdict).toMatchObject({ kind: 'missed-win', table: { tile: '5m', by: 'ron' } });
  });

  it('no yakuless-call for a chi that builds ittsuu, a yaku the bot does not plan for', () => {
    // South holds 12m 456m 789m 13p 59s 1z and chis East's 3m: 123m 456m 789m is ittsuu. The bot's
    // plans (yakuhai, tanyao, honitsu, chinitsu, toitoi) see nothing; the coach must not call it
    // yakuless.
    const spec: PositionSpec = {
      hand: '12456789m13p59s1z',
      seat: 1,
      seats: { 0: { pond: '3m' } },
    };
    const chi: Action = { type: 'chi', tiles: ['1m', '2m'] };
    expect(
      analyzeDecision({ view: viewOf(spec), options: [chi, { type: 'pass' }], chosen: chi }),
    ).toEqual([]);
  });

  it('riichi-note: closed tenpai with a yaku, dama — a note, never a mistake', () => {
    // 234m 567p 22s 456s 68s + 1z: cutting 1z is tenpai on 7s with tanyao.
    const spec: PositionSpec = { hand: '234m567p2245668s', drawn: '1z' };
    const verdicts = analyzeDecision({
      view: viewOf(spec),
      options: discards(handTiles(spec), ['1z']),
      chosen: { type: 'discard', tile: '1z' },
    });
    expect(verdicts[1]).toMatchObject({
      kind: 'riichi-note',
      basis: 'heuristic',
      grade: 'note',
      table: { waits: [{ tile: '7s', left: 4 }], yaku: ['tanyao'] },
    });
  });

  it('no verdict for a forced move, a kan, or a pass with no win on offer', () => {
    const spec: PositionSpec = { hand: '34m46p89s11122z55z', drawn: '5z' };
    const view = viewOf(spec);
    expect(
      analyzeDecision({
        view,
        options: [{ type: 'discard', tile: '5z' }],
        chosen: { type: 'discard', tile: '5z' },
      }),
    ).toEqual([]);
    expect(
      analyzeDecision({
        view,
        options: [{ type: 'ankan', kind: 31 }, ...discards(handTiles(spec))],
        chosen: { type: 'ankan', kind: 31 },
      }),
    ).toEqual([]);
    expect(
      analyzeDecision({ view, options: [{ type: 'pass' }], chosen: { type: 'pass' } }),
    ).toEqual([]);
  });
});
