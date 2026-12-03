/**
 * M2.5 — the scoring analyzer (`SPEC.md` §6.3) on hand-scored wins, and its per-part grading.
 *
 * Each fixture's comment adds the han and fu up by hand; the payment is from the standard table
 * (`docs/01-ruleset.md` §12). Honba and riichi sticks are never included.
 */

import { describe, expect, it } from 'vitest';

import type { WinSpec } from './position.js';
import { analyzeScoring, gradeScoring, yakuLabel } from './scoring.js';
import { viewOf } from './testkit.js';
import type { PositionSpec } from './testkit.js';

function score(spec: PositionSpec, win: WinSpec) {
  return analyzeScoring(viewOf({ ...spec, win }), win);
}

const tsumo = (tile: WinSpec['tile']): WinSpec => ({
  tile,
  tsumo: true,
  riichi: 'none',
  uraIndicators: [],
});

describe('analyzeScoring', () => {
  it('pinfu tsumo, non-dealer: 2 han 20 fu, 400/700', () => {
    // 234m 99m 567p 23456s, tsumo 1s: 123s 456s, a ryanmen on 23s, a plain pair. Menzen tsumo 1 +
    // pinfu 1 = 2 han. Pinfu tsumo is a flat 20 fu (no tsumo fu). Base 20 × 2⁴ = 320: the dealer
    // pays 640 → 700, each other player 320 → 400.
    const table = score({ hand: '23499m567p23456s', seat: 1, dora: ['1z'] }, tsumo('1s'));
    expect(table.yaku.map((y) => y.name).sort()).toEqual(['menzen_tsumo', 'pinfu']);
    expect(table).toMatchObject({
      han: 2,
      fu: 20,
      fuRaw: 20,
      fuParts: [{ label: 'base', fu: 20 }],
      payments: { dealer: 700, nonDealer: 400, total: 1500 },
      dealer: false,
      tsumo: true,
      limitName: null,
      fuMatters: true,
    });
  });

  it('reads a tsumo view that still holds the drawn winning tile the same way', () => {
    const table = analyzeScoring(
      viewOf({ hand: '23499m567p23456s', drawn: '1s', seat: 1, dora: ['1z'] }),
      tsumo('1s'),
    );
    expect(table).toMatchObject({ han: 2, fu: 20, payments: { total: 1500 } });
  });

  it('closed ron on a kanchan with riichi: 1 han 40 fu, 1300', () => {
    // 13m 456789p 234s 88s, ron 2m after riichi. Only riichi: 1 han. Fu 20 + menzen ron 10 +
    // kanchan 2 = 32 → 40. Base 40 × 2³ = 320 × 4 = 1280 → 1300. The ura indicator 3z points at
    // 4z, which the hand does not hold.
    const table = score(
      { hand: '13m456789p23488s', seat: 1, dora: ['1z'] },
      { tile: '2m', tsumo: false, riichi: 'riichi', uraIndicators: ['3z'] },
    );
    expect(table.yaku).toEqual([{ name: 'riichi', han: 1 }]);
    expect(table).toMatchObject({
      han: 1,
      fu: 40,
      fuRaw: 32,
      fuParts: [
        { label: 'base', fu: 20 },
        { label: 'menzen ron', fu: 10 },
        { label: 'kanchan wait', fu: 2 },
      ],
      uraDora: 0,
      payments: { ron: 1300, total: 1300 },
    });
  });

  it('two kans and a tanki, dealer ron: 2 han 70 fu, 6800', () => {
    // East is dealer and it is the East round, so the East ankan is seat wind + round wind: 2 han.
    // Fu: 20 + closed honour kan 32 + open simple kan 8 + tanki 2 = 62 → 70. The daiminkan opens
    // the hand: no menzen-ron fu. Base 70 × 2⁴ = 1120 × 6 = 6720 → 6800.
    const table = score(
      {
        hand: '345m6789s',
        dora: ['5z', '6z', '3s'],
        seats: { 0: { melds: '<1111z> [daiminkan:2222p@2]' } },
      },
      { tile: '9s', tsumo: false, riichi: 'none', uraIndicators: [] },
    );
    expect(table.yaku.map((y) => y.name).sort()).toEqual([
      'yakuhai_round_wind',
      'yakuhai_seat_wind',
    ]);
    expect(table).toMatchObject({
      han: 2,
      fu: 70,
      fuRaw: 62,
      fuParts: [
        { label: 'base', fu: 20 },
        { label: 'closed kantsu', fu: 32 },
        { label: 'open kantsu', fu: 8 },
        { label: 'tanki wait', fu: 2 },
      ],
      payments: { ron: 6800, total: 6800 },
      dealer: true,
    });
  });

  it('suuankou by tsumo on a shanpon: a yakuman, 8000/16000', () => {
    // 111m 333p 555s 22z 77z, tsumo 7z: four concealed triplets. Non-dealer yakuman tsumo: the
    // dealer pays 16 000, the others 8 000 each. Fu is not scored for a yakuman.
    const table = score({ hand: '111m333p555s2277z', seat: 2 }, tsumo('7z'));
    expect(table).toMatchObject({
      yaku: [],
      yakuman: ['suuankou'],
      han: 13,
      fu: 0,
      fuParts: [],
      limitName: 'yakuman',
      payments: { dealer: 16_000, nonDealer: 8_000, total: 32_000 },
      fuMatters: false,
    });
  });

  it('dealer chiitoitsu tsumo with a red five and dora: haneman, 6000 all', () => {
    // 11m 05p 77p 22s 99s 44z 6z, tsumo 6z. Menzen tsumo 1 + chiitoitsu 2 + dora 2 (indicator 1s:
    // two 2s) + red 1 = 6 han: haneman. Chiitoitsu is 25 fu, which does not matter at 6 han.
    const table = score({ hand: '11m0577p2299s446z', dora: ['1s'] }, tsumo('6z'));
    expect(table.yaku.map((y) => y.name).sort()).toEqual(['chiitoitsu', 'menzen_tsumo']);
    expect(table).toMatchObject({
      han: 6,
      fu: 25,
      dora: 2,
      redDora: 1,
      limitName: 'haneman',
      payments: { nonDealer: 6000, total: 18_000 },
      fuMatters: false,
    });
  });

  it('scores the drawn red five even when the win names its plain face (R7)', () => {
    // 234m 99m 46p 234s 567s, South draws the red 0p: tsumo on the 5p kanchan. The tile scored is
    // the one in hand, so the red five counts: menzen tsumo 1 + red 1 = 2 han.
    const table = analyzeScoring(
      viewOf({ hand: '23499m46p234567s', drawn: '0p', seat: 1 }),
      tsumo('5p'),
    );
    expect(table).toMatchObject({ redDora: 1, han: 2 });
  });

  it('two kans and rinshan kaihou, dealer: 4 han 70 fu, mangan 4000 all', () => {
    // Daiminkan of 5z (haku) and an East ankan; 23m 456p 99s, rinshan tsumo on 1m. Haku 1 + double
    // East 2 (seat and round wind) + rinshan 1 = 4 han. Fu: 20 + tsumo 2 + open honour kan 16 +
    // closed honour kan 32 = 70. 4 han 70 fu is mangan: 4000 from each.
    const table = analyzeScoring(
      viewOf({
        hand: '23m456p99s',
        drawn: '1m',
        seats: { 0: { melds: '[daiminkan:5555z@2] <1111z>' } },
      }),
      { tile: '1m', tsumo: true, riichi: 'none', rinshan: true, uraIndicators: [] },
    );
    expect(table).toMatchObject({
      han: 4,
      fu: 70,
      limitName: 'mangan',
      payments: { nonDealer: 4000, total: 12_000 },
    });
  });

  it('refuses tiles that are not a win', () => {
    expect(() => score({ hand: '13m456789p23488s', seat: 1 }, tsumo('9m'))).toThrow(
      /not a winning hand/,
    );
  });
});

describe('gradeScoring', () => {
  const kanchan = score(
    { hand: '13m456789p23488s', seat: 1, dora: ['1z'] },
    { tile: '2m', tsumo: false, riichi: 'riichi', uraIndicators: ['3z'] },
  );

  it('right on every part', () => {
    const verdict = gradeScoring(kanchan, {
      yaku: ['riichi'],
      han: 1,
      fu: 40,
      payments: { ron: 1300 },
    });
    expect(verdict).toMatchObject({
      kind: 'scoring',
      basis: 'exact',
      grade: 'correct',
      parts: { yaku: true, han: true, fu: true, points: true },
      reasons: [],
    });
    expect(verdict.better).toBeUndefined();
  });

  it('grades each part on its own and names what is wrong', () => {
    const verdict = gradeScoring(kanchan, {
      yaku: ['riichi', 'pinfu'],
      han: 2,
      fu: 30,
      payments: { ron: 2000 },
    });
    expect(verdict.grade).toBe('wrong');
    expect(verdict.parts).toEqual({ yaku: false, han: false, fu: false, points: false });
    expect(verdict.reasons).toEqual([
      'yaku: pinfu does not apply',
      'han: 1, not 2',
      'fu: 40, not 30',
      'points: 1300, not 2000',
    ]);
    expect(verdict.better).toEqual({ yaku: ['riichi'], han: 1, fu: 40, payments: { ron: 1300 } });
  });

  it('names yaku as words in what it says, never as ids', () => {
    expect(yakuLabel('yakuhai_chun')).toBe('chun');
    expect(yakuLabel('menzen_tsumo')).toBe('menzen tsumo');
    expect(yakuLabel('riichi')).toBe('riichi');
    const verdict = gradeScoring(kanchan, {
      yaku: ['yakuhai_chun', 'menzen_tsumo'],
      payments: { ron: 1300 },
    });
    expect(verdict.reasons).toEqual([
      'yaku: missed riichi',
      'yaku: chun, menzen tsumo do not apply',
    ]);
  });

  it('counts the answer right when the points are, even with a wrong part', () => {
    const pinfu = score({ hand: '23499m567p23456s', seat: 1, dora: ['1z'] }, tsumo('1s'));
    const verdict = gradeScoring(pinfu, { fu: 30, payments: { dealer: 700, nonDealer: 400 } });
    expect(verdict.grade).toBe('correct');
    expect(verdict.parts).toEqual({ yaku: null, han: null, fu: false, points: true });
    expect(verdict.better).toBeDefined();
  });

  it('does not grade fu when it cannot change the payout', () => {
    const haneman = score({ hand: '11m0577p2299s446z', dora: ['1s'] }, tsumo('6z'));
    const verdict = gradeScoring(haneman, { fu: 30, payments: { nonDealer: 6000 } });
    expect(verdict.grade).toBe('correct');
    expect(verdict.parts.fu).toBeNull();
  });
});
