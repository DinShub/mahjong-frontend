/**
 * M2.6 — defense tiers (`SPEC.md` §6.4, A16) on hand-checked positions.
 *
 * Every fixture is a real turn order: the dealer (seat 0, East, the learner unless noted) threw
 * first, then South, West, North in turn, and it is the learner's turn again. West (seat 2) is in
 * riichi; "passed" tiles are the ones thrown after West's declaration.
 */

import { describe, expect, it } from 'vitest';

import { analyzeDefense, gradeDefense } from './defense.js';
import { viewOf } from './testkit.js';
import type { PositionSpec } from './testkit.js';
import type { DefenseRow, DefenseTable } from './verdict.js';

function row(table: DefenseTable, tile: string): DefenseRow {
  const found = table.rows.find((r) => r.tile === tile);
  if (found === undefined) throw new Error(`no row for ${tile}`);
  return found;
}

/** West declared on its third discard; North's third (2s) came after it. */
const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

describe('analyzeDefense', () => {
  it('T0: genbutsu in West’s pond, and a tile passed after West’s riichi', () => {
    const table = analyzeDefense(
      viewOf({ hand: '239m567p456s5577z', drawn: '2s', seats: westRiichi }),
    );
    expect(table.threats).toEqual([2]);
    expect(row(table, '9m')).toMatchObject({
      tier: 0,
      reasons: ["genbutsu vs West: in West's pond"],
    });
    expect(row(table, '2s')).toMatchObject({
      tier: 0,
      reasons: ["genbutsu vs West: passed after West's riichi"],
    });
    // Safest first.
    expect(table.rows.slice(0, 2).map((r) => r.tile)).toEqual(['9m', '2s']);
  });

  it('suji: 1/9 is T1, 3–7 is T3, nakasuji needs both sides, half suji stays T4', () => {
    // West's genbutsu: 2p 8p 4p 3p (own pond) and 3z (passed by North).
    //  1p: suji of 4p, terminal → T1.   7p: suji of 4p → T3.   5p: 2p and 8p both → T3.
    //  6p: 3p only (9p is live) → half suji → T4.   9p: 6p is live → non-suji terminal → T3.
    const table = analyzeDefense(
      viewOf({
        hand: '234m678m15679p33s',
        drawn: '8s',
        seats: {
          0: { pond: '9s 9s 1s 1s' },
          1: { pond: '6z 6z 7z 7z' },
          2: { pond: '2p 8p 4p 3pr', riichi: true },
          3: { pond: '5z 5z 6z 3z' },
        },
      }),
    );
    expect(row(table, '1p')).toMatchObject({
      tier: 1,
      reasons: ["suji vs West: 4p in West's pond"],
    });
    expect(row(table, '7p')).toMatchObject({
      tier: 3,
      reasons: ["suji vs West: 4p in West's pond"],
    });
    expect(row(table, '5p')).toMatchObject({
      tier: 3,
      reasons: ["suji vs West: 2p in West's pond and 8p in West's pond"],
    });
    expect(row(table, '6p')).toMatchObject({
      tier: 4,
      reasons: ['half suji only vs West: one ryanmen is still live'],
    });
    expect(row(table, '9p')).toMatchObject({ tier: 3, reasons: ['terminal, not suji vs West'] });
    expect(row(table, '3m')).toMatchObject({ tier: 4, reasons: ['not suji vs West'] });
  });

  it('no-chance: every 2s is visible, so no ryanmen can wait on 1s', () => {
    // 2s: one in hand, two in South's pond, one in North's. 1s can only be caught by a ryanmen
    // on 2s3s, so it is T1; 3s still has 4s5s behind it, so it is not.
    const table = analyzeDefense(
      viewOf({
        hand: '567m45699p123s11z',
        drawn: '7p',
        seats: {
          0: { pond: '9m 9m 8m' },
          1: { pond: '2s 2s 7z' },
          2: { pond: '1z 2z 3zr', riichi: true },
          3: { pond: '2s 6z 6z' },
        },
      }),
    );
    expect(row(table, '1s')).toMatchObject({
      tier: 1,
      reasons: ['no-chance: no 2s left, so no ryanmen can wait on it'],
    });
    expect(row(table, '3s').tier).toBe(4);
  });

  it('one-chance: three 8p visible leaves one ryanmen chance on 9p', () => {
    // 8p: one in hand, two in South's pond. 9p is caught only by 7p8p: at most one 8p is left.
    const table = analyzeDefense(
      viewOf({
        hand: '234m5678p9p23456s',
        drawn: '1z',
        seats: {
          0: { pond: '9m 9m 8m' },
          1: { pond: '8p 8p 7z' },
          2: { pond: '1z 2z 3zr', riichi: true },
          3: { pond: '4z 6z 6z' },
        },
      }),
    );
    expect(row(table, '9p')).toMatchObject({
      tier: 2,
      reasons: ['one-chance: at most one 8p left for a ryanmen'],
    });
  });

  it('honours: by how many copies are visible', () => {
    // 5z: one in hand, two in South's pond → 3 visible → T1 (tanki only).
    // 7z: two in hand, two in North's pond → 4 visible → T1 (kokushi only).
    // 6z: one in hand, none elsewhere → T2 (a shanpon or tanki).
    const table = analyzeDefense(
      viewOf({
        hand: '234m567p23s56z77z9s',
        drawn: '1s',
        seats: {
          0: { pond: '9m 9m 8m' },
          1: { pond: '5z 5z 1m' },
          2: { pond: '1z 2z 3zr', riichi: true },
          3: { pond: '7z 7z 4z' },
        },
      }),
    );
    expect(row(table, '5z')).toMatchObject({
      tier: 1,
      reasons: ['3 of 4 5z visible: only a tanki waits on it'],
    });
    expect(row(table, '7z')).toMatchObject({
      tier: 1,
      reasons: ['all 4 7z visible: only a kokushi waits on it'],
    });
    expect(row(table, '6z')).toMatchObject({
      tier: 2,
      reasons: ['1 of 4 6z visible: a shanpon or tanki can wait on it'],
    });
  });

  it('dora that is not genbutsu is T4, and a red five is its own row', () => {
    // West's 2p and 8p make 5p nakasuji (T3) — but the indicator 4p makes 5p dora: T4. The red
    // 0p is T4 too, as a red five.
    const seats: PositionSpec['seats'] = {
      0: { pond: '9s 9s 1s' },
      1: { pond: '6z 6z 7z' },
      2: { pond: '2p 8p 1zr', riichi: true },
      3: { pond: '5z 5z 6z' },
    };
    const plain = analyzeDefense(
      viewOf({ hand: '1234m0567p23456s', drawn: '9p', seats, dora: ['1m'] }),
    );
    expect(row(plain, '5p').tier).toBe(3);
    expect(row(plain, '0p').tier).toBe(4);
    expect(row(plain, '0p').reasons.at(-1)).toBe('red five: dealing in with it costs more');

    const dora = analyzeDefense(
      viewOf({ hand: '1234m0567p23456s', drawn: '9p', seats, dora: ['4p'] }),
    );
    expect(row(dora, '5p')).toMatchObject({ tier: 4 });
    expect(row(dora, '5p').reasons).toContain('dora: dealing in with it costs more');
  });

  it('two threats: a tile takes its most dangerous tier', () => {
    // South declared on its second discard, West on its second. 5p is in West's own pond (safe vs
    // West) but was thrown before South's riichi and is not suji vs South: T4.
    const table = analyzeDefense(
      viewOf({
        hand: '1234m5p789p23456s',
        drawn: '9m',
        seats: {
          0: { pond: '9s 9s' },
          1: { pond: '1z 3mr', riichi: true },
          2: { pond: '5p 2zr', riichi: true },
          3: { pond: '3z 4z' },
        },
      }),
    );
    expect(table.threats).toEqual([1, 2]);
    const fivePin = row(table, '5p');
    expect(fivePin.tier).toBe(4);
    expect(fivePin.perThreat.map((t) => [t.seat, t.tier])).toEqual([
      [1, 4],
      [2, 0],
    ]);
  });

  it('genbutsu across a call (RUL-06): what came before the riichi is not passed', () => {
    // In time order: E 1z — North pons it — N 2z, E 3z, S 4z, W 5z, N 6z, E 7z, S 1m, W 9p riichi,
    // N 9s, E 2p, and now South (the learner) has drawn. North's 6z and East's 7z were thrown
    // before the riichi: not genbutsu. North's 9s and East's 2p came after it: passed.
    const table = analyzeDefense(
      viewOf({
        seat: 1,
        hand: '234m567m345p88p67z',
        drawn: '9s',
        seats: {
          0: { pond: '1z>3 3z 7z 2p' },
          1: { pond: '4z 1m' },
          2: { pond: '5z 9pr', riichi: true },
          3: { pond: '2z 6z 9s', melds: '[pon:1*11z@0]' },
        },
      }),
    );
    expect(row(table, '9s').tier).toBe(0);
    expect(row(table, '6z').tier).toBe(2);
    expect(row(table, '7z').tier).toBe(2);
  });

  it('no-chance on a 3: every 4m visible kills the only ryanmen on 3m (R2)', () => {
    // The ryanmen that waits on 3m is 45m (3-6m); 12m waits on 3m alone, a penchan. All four 4m are
    // in the ponds, so 3m is no-chance: T1, the safest tile here (7p suji of 4p is T3, 9s T3, the
    // rest T4) — and cutting it is best. The bot counts 12m as a ryanmen and would call it T4.
    const table = analyzeDefense(
      viewOf({
        hand: '3m56778p3456889s',
        drawn: '2p',
        seats: {
          0: { pond: '4m 9s 1p' },
          1: { pond: '4m 2z 7z' },
          2: { pond: '4m 9m 4pr', riichi: true },
          3: { pond: '4m 6z 2s' },
        },
      }),
    );
    expect(row(table, '3m')).toMatchObject({
      tier: 1,
      reasons: ['no-chance: no 4m left, so no ryanmen can wait on it'],
    });
    expect(gradeDefense(table, '3m').grade).toBe('best');
  });

  it('refuses a position with nobody in riichi', () => {
    expect(() => analyzeDefense(viewOf({ hand: '239m567p456s5577z', drawn: '2s' }))).toThrow(
      /riichi/,
    );
  });
});

describe('gradeDefense', () => {
  const table = analyzeDefense(
    viewOf({ hand: '239m567p456s5577z', drawn: '2s', seats: westRiichi }),
  );

  it('best when nothing strictly safer was in hand', () => {
    expect(gradeDefense(table, '9m')).toMatchObject({
      kind: 'defense',
      basis: 'heuristic',
      grade: 'best',
    });
  });

  it('a mistake when a safer tier was there, naming the safest tiles', () => {
    const verdict = gradeDefense(table, '6p');
    expect(verdict.grade).toBe('mistake');
    expect(verdict.better).toEqual(['9m', '2s']);
    expect(verdict.reasons[0]).toBe('6p is T4 high; 9m, 2s are T0 safe');
  });
});
