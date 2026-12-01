/**
 * M2.1 — `Position`: notation round-trips, and a lossless round trip through `PlayerView` over a
 * thousand views taken from real self-play decisions (`TASKS.md` M2.1, `SPEC.md` §5.4).
 */

import { beforeAll, describe, expect, it } from 'vitest';

import type { DiscardWire, MeldWire } from '@contracts/actions.js';
import type { PlayerView } from '@contracts/views.js';

import {
  formatMeld,
  formatMelds,
  formatPond,
  formatTiles,
  parseMelds,
  parsePond,
  parseTiles,
} from './notation.js';
import { positionFromView, positionProblems, positionToText, positionToView } from './position.js';
import type { WinSpec } from './position.js';
import { selfPlayAsync } from './selfplay.js';
import { position } from './testkit.js';

describe('notation', () => {
  it('writes tiles by suit, red fives as 0, sorted, and reads them back', () => {
    expect(formatTiles(['1z', '5p', '0p', '3m', '1m', '9s'])).toBe('13m05p9s1z');
    expect(parseTiles('13m05p9s1z')).toEqual(['1m', '3m', '0p', '5p', '9s', '1z']);
    expect(formatTiles([])).toBe('');
  });

  it('round-trips every meld type, keeping tile order, the called tile and its source', () => {
    const melds: MeldWire[] = [
      { type: 'chi', tiles: ['4p', '0p', '6p'], calledTile: '0p', from: 3, calledIndex: 1 },
      { type: 'pon', tiles: ['7z', '7z', '7z'], calledTile: '7z', from: 2, calledIndex: 0 },
      {
        type: 'daiminkan',
        tiles: ['2s', '2s', '2s', '2s'],
        calledTile: '2s',
        from: 1,
        calledIndex: 3,
      },
      {
        type: 'shouminkan',
        tiles: ['0m', '5m', '5m', '5m'],
        calledTile: '5m',
        from: 1,
        calledIndex: 2,
      },
      {
        type: 'ankan',
        tiles: ['1z', '1z', '1z', '1z'],
        calledTile: null,
        from: null,
        calledIndex: null,
      },
    ];
    expect(formatMeld(melds[0]!)).toBe('[chi:40*6p@3]');
    expect(formatMeld(melds[4]!)).toBe('<1111z>');
    expect(parseMelds(formatMelds(melds))).toEqual(melds);
    expect(parseMelds('')).toEqual([]);
  });

  it("round-trips a pond with tsumogiri ('), riichi (r) and called (>n) marks", () => {
    const pond: DiscardWire[] = [
      { tile: '1z', tsumogiri: true, riichiDeclaration: false, calledBy: null },
      { tile: '0s', tsumogiri: false, riichiDeclaration: true, calledBy: null },
      { tile: '5p', tsumogiri: true, riichiDeclaration: false, calledBy: 2 },
    ];
    expect(formatPond(pond)).toBe("1z' 0sr 5p'>2");
    expect(parsePond("1z' 0sr 5p'>2")).toEqual(pond);
    // Flags in any order read the same.
    expect(parsePond("5p>2'")).toEqual([pond[2]]);
  });

  it('refuses what is not notation rather than guessing', () => {
    expect(() => parseTiles('12')).toThrow();
    expect(() => parseTiles('[123m]')).toThrow();
    expect(() => parseMelds('123m')).toThrow();
    expect(() => parsePond('1x')).toThrow();
    expect(() => parsePond("1m''")).toThrow();
  });
});

describe('Position validation', () => {
  it('accepts a well-formed position', () => {
    expect(positionProblems(position({ hand: '123456789m1234p', dora: ['1z'] }))).toEqual([]);
  });

  it('finds a fifth copy across hand, ponds and indicators', () => {
    const p = position({ hand: '111m23456789p11z', dora: ['1m'], seats: { 1: { pond: '1m' } } });
    expect(positionProblems(p)).toContain('5 copies of 1m');
  });

  it('finds a second red five and a hand of the wrong size', () => {
    expect(
      positionProblems(position({ hand: '0m123456789p123s', seats: { 2: { pond: '0m' } } })),
    ).toContain('2 red 5m');
    expect(positionProblems(position({ hand: '123m' })).join()).toContain(
      'the hand holds 3 tiles; with 0 melds it must hold 13 or 14',
    );
  });

  it('finds a fourth plain five: one of each five is the red one (R6)', () => {
    // In notation `5555p` *is* three plain fives and the red one — the engine's reading, the only
    // physical one — so a written hand cannot say four plain fives. A tile named on the wire can:
    // three plain 5p in hand and a ron on a fourth plain one, which does not exist.
    expect(parseTiles('5555p')).toEqual(['0p', '5p', '5p', '5p']);
    expect(positionProblems(position({ hand: '234m5555p678s22s1z' }))).toEqual([]);
    const p = position({
      hand: '234m55567p678s22s',
      win: { tile: '5p', tsumo: false, riichi: 'none', uraIndicators: [] },
    });
    expect(positionProblems(p)).toContain('4 plain 5p: one is red');
  });

  it('does not count a ron tile twice: it is still the last tile of its pond (R5)', () => {
    // South (riichi) waits on 1s/9s; West threw a 1s earlier and East's last discard is the 1s
    // South rons. Four 1s in all: two in hand, West's, East's — which is the winning tile.
    const view = positionToView(
      position({
        hand: '234m567p11s99s456s',
        seat: 1,
        seats: {
          0: { pond: '9m 1s' },
          1: { pond: '1zr', riichi: true },
          2: { pond: '1s' },
          3: { pond: '2z' },
        },
      }),
    );
    expect([view.phase, view.turn]).toEqual(['awaiting-calls', 0]);
    const win: WinSpec = { tile: '1s', tsumo: false, riichi: 'riichi', uraIndicators: [] };
    expect(positionProblems({ ...positionFromView(view), win })).toEqual([]);
  });

  it('does not count a chankan tile twice: it is the fourth tile of the kan (R4)', () => {
    const view = positionToView(
      position({ hand: '46m789p456678s11z', seats: { 1: { melds: '[shouminkan:555*5m@2]' } } }),
    );
    const win: WinSpec = {
      tile: '5m',
      tsumo: false,
      riichi: 'none',
      chankan: true,
      uraIndicators: [],
    };
    expect(positionProblems({ ...positionFromView(view), win })).toEqual([]);
  });
});

/** Everything a position carries, read off a view. */
function carried(view: PlayerView): unknown {
  return {
    round: view.round,
    kyoku: view.kyoku,
    honba: view.honba,
    riichiSticks: view.riichiSticks,
    dealer: view.dealer,
    mySeat: view.mySeat,
    scores: view.scores,
    wallRemaining: view.wallRemaining,
    doraIndicators: view.doraIndicators,
    // A chankan window is the one decision a position does not name: it reads as a call window.
    phase: view.phase === 'awaiting-chankan' ? 'awaiting-calls' : view.phase,
    turn: view.turn,
    players: view.players.map((p) => ({
      seat: p.seat,
      handSize: p.handSize,
      hand: p.seat === view.mySeat ? p.hand : null,
      drawn: p.seat === view.mySeat ? p.drawn : null,
      melds: p.melds,
      discards: p.discards,
      riichi: p.riichi === null ? null : { ippatsu: p.riichi.ippatsu },
    })),
  };
}

describe('Position ↔ PlayerView over self-play', () => {
  // Every other decision of a few tonpuusen games, until a thousand views: own turns, call windows,
  // riichi, kans and late-wall positions all turn up. Collected once, yielding between hands so a
  // slow CI runner's vitest worker can still answer its RPC.
  const views: PlayerView[] = [];
  beforeAll(async () => {
    for (let game = 0; views.length < 1_000; game++) {
      let n = 0;
      await selfPlayAsync({
        seed: `position-roundtrip-${String(game)}`,
        onDecision: ({ view }) => {
          if (n++ % 2 === 0 && views.length < 1_000) views.push(structuredClone(view));
        },
      });
    }
  }, 300_000);

  it('collected a thousand views with calls, riichi and chankan-free call windows among them', () => {
    expect(views).toHaveLength(1_000);
    expect(views.some((v) => v.players.some((p) => p.melds.length > 0))).toBe(true);
    expect(views.some((v) => v.players.some((p) => p.riichi !== null))).toBe(true);
    expect(views.some((v) => v.phase === 'awaiting-calls')).toBe(true);
  });

  it('position → view → position is the identity', () => {
    for (const view of views) {
      const p = positionFromView(view);
      expect(positionProblems(p)).toEqual([]);
      expect(positionFromView(positionToView(p))).toEqual(p);
    }
  });

  it('view → position → view keeps every field a position carries', () => {
    for (const view of views) {
      expect(carried(positionToView(positionFromView(view)))).toEqual(carried(view));
    }
  });

  it('survives JSON, as IndexedDB and a curated-set file store it', () => {
    for (const view of views.slice(0, 50)) {
      const p = positionFromView(view);
      expect(JSON.parse(JSON.stringify(p))).toEqual(p);
    }
  });
});

describe('positionToText', () => {
  it('names seats by wind, marks the learner, and spells out the dora', () => {
    const text = positionToText(
      position({
        hand: '123m456p789s1122z',
        drawn: '3z',
        seat: 2,
        dealer: 1,
        dora: ['9m'],
        seats: { 3: { riichi: true, pond: '1z 9pr', melds: '' }, 1: { melds: '[pon:7*77z@2]' } },
      }),
    );
    expect(text).toContain('You sit South.');
    expect(text).toContain('Dora indicators: 9m (dora 1m)');
    expect(text).toContain('Your hand: 123m456p789s1122z, drew 3z');
    expect(text).toContain('South (seat 2, you)');
    expect(text).toContain('West (seat 3): 25000 points; in riichi; pond 1z 9pr.');
    expect(text).toContain('East (seat 1): 25000 points; melds [pon:7*77z@2]');
  });
});
