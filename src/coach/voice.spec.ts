/**
 * D.9 — Mochi's voice (`SPEC.md` A22, §10.6). One line per verdict kind and grade, built from the
 * verdict alone, tested like `templates.ts`: it may not claim anything the verdict does not.
 *
 * The verdicts are the analyzers' own output on hand-written fixtures (the same ones the template
 * spec uses, plus a few more), so a tile or a number checked here is one the analyzer produced.
 * For each kind there is a test that the line names only the verdict's tiles and numbers and that
 * every judgement in it is the verdict's: "keeps more tiles" only of a tile the table ranks above
 * the learner's, "safer" only of a tile in a safer tier.
 */

import { describe, expect, it } from 'vitest';

import type { Action } from '@contracts/actions.js';
import { tileStrToKind } from '@contracts/tiles.js';
import type { TileStr } from '@contracts/tiles.js';

import { analyzeDecision } from './decisions.js';
import { analyzeDefense, gradeDefense } from './defense.js';
import { analyzeEfficiency, gradeEfficiency, shantenName } from './efficiency.js';
import { analyzeScoring, gradeScoring, scoringAnswerOf } from './scoring.js';
import { viewOf } from './testkit.js';
import type { PositionSpec } from './testkit.js';
import type { WinSpec } from './position.js';
import type { Grade, Verdict, VerdictKind } from './verdict.js';
import { GRADE_WORDS, gradeTone, voiceDetail, voiceLine } from './voice.js';
import { analyzeWaits, gradeWaits, waitsAnswerOf } from './waits.js';

// --- Fixtures --------------------------------------------------------------------------------

function discardsOf(spec: PositionSpec): TileStr[] {
  const view = viewOf(spec);
  const me = view.players[view.mySeat!]!;
  return [...new Set([...me.hand!, ...(me.drawn === null ? [] : [me.drawn])])];
}

/** Every distinct discard of a few hands, graded for efficiency. */
function efficiencyVerdicts(): Verdict[] {
  const hands: PositionSpec[] = [
    { hand: '34m46p89s11122z55z', drawn: '5z' },
    { hand: '2345m3467p56799s', drawn: '1z' },
    { hand: '13m2469p134578s2z', drawn: '7z' },
    { hand: '1245m68p23457s56z', drawn: '9p' },
    // Cutting 4p here is `good`: the same shanten, within the good band of the best count.
    { hand: '557m468p113357s4z', drawn: '1m' },
    // The trap the review found: cutting 1s is tenpai on a kanchan 6s (`best`, 4 tiles), and
    // cutting 1z goes back to 1-shanten with far more tiles that help. `best` must not claim
    // "the most tiles".
    { hand: '123m456p789s11z57s', drawn: '1s' },
    // A plain and a red five in hand, for the plain-before-red naming.
    { hand: '3p3z4p4s9s6p5s1p7s3m2s0p5p', drawn: '2p' },
  ];
  return hands.flatMap((spec) => {
    const analysis = analyzeEfficiency(viewOf(spec));
    return discardsOf(spec).map((tile) => gradeEfficiency(analysis, tile));
  });
}

function waitsVerdicts(): Verdict[] {
  const tenpai = analyzeWaits(viewOf({ hand: '33345m678p789s11z' }));
  const noten = analyzeWaits(viewOf({ hand: '1357m2468p13579s' }));
  return [
    gradeWaits(tenpai, waitsAnswerOf(tenpai)),
    gradeWaits(tenpai, ['6m']),
    gradeWaits(tenpai, 'not-tenpai'),
    gradeWaits(noten, 'not-tenpai'),
    gradeWaits(noten, ['3m']),
  ];
}

function scoringVerdicts(): Verdict[] {
  const ron: WinSpec = { tile: '2m', tsumo: false, riichi: 'riichi', uraIndicators: ['3z'] };
  const ronTable = analyzeScoring(
    viewOf({ hand: '13m456789p23488s', seat: 1, dora: ['1z'], win: ron }),
    ron,
  );
  const tsumo: WinSpec = { tile: '2m', tsumo: true, riichi: 'none', uraIndicators: [] };
  const tsumoTable = analyzeScoring(
    viewOf({ hand: '13m456789p23488s', seat: 1, dora: ['1z'], win: tsumo }),
    tsumo,
  );
  return [
    gradeScoring(ronTable, scoringAnswerOf(ronTable)),
    gradeScoring(ronTable, { payments: { ron: 1000 } }),
    gradeScoring(tsumoTable, scoringAnswerOf(tsumoTable)),
    gradeScoring(tsumoTable, { payments: { dealer: 100, nonDealer: 100 } }),
  ];
}

const westRiichi: PositionSpec['seats'] = {
  0: { pond: '9s 8s 1p' },
  1: { pond: '2z 7m 3s' },
  2: { pond: '1z 9m 4pr', riichi: true },
  3: { pond: '4z 6m 2s' },
};

function defenseVerdicts(): Verdict[] {
  const specs: PositionSpec[] = [
    { hand: '239m567p456s5577z', drawn: '2s', seats: westRiichi },
    // A red and a plain 5p, both genbutsu against West: the safest rows hold both fives.
    {
      hand: '239m056p456s577z',
      drawn: '2s',
      seats: { ...westRiichi, 2: { pond: '1z 9m 5p 4pr', riichi: true } },
    },
  ];
  return specs.flatMap((spec) => {
    const table = analyzeDefense(viewOf(spec));
    return discardsOf(spec).map((tile) => gradeDefense(table, tile));
  });
}

/** One verdict of each game-decision kind, from the decision fixtures. */
function decisionVerdicts(): Verdict[] {
  const out: Verdict[] = [];
  const asDiscards = (spec: PositionSpec, riichi: TileStr[] = []): Action[] => [
    ...discardsOf(spec).map((tile): Action => ({ type: 'discard', tile })),
    ...riichi.map((tile): Action => ({ type: 'discard', tile, riichi: true })),
  ];
  const dama: PositionSpec = { hand: '123m789p1145679s', drawn: '2z' };
  out.push(
    ...analyzeDecision({
      view: viewOf(dama),
      options: asDiscards(dama, ['2z']),
      chosen: { type: 'discard', tile: '2z' },
    }),
  );
  const note: PositionSpec = { hand: '234m567p2245668s', drawn: '1z' };
  out.push(
    ...analyzeDecision({
      view: viewOf(note),
      options: asDiscards(note, ['1z']),
      chosen: { type: 'discard', tile: '1z' },
    }),
  );
  const win: PositionSpec = { hand: '23499m567p23456s', drawn: '1s', seat: 1 };
  out.push(
    ...analyzeDecision({
      view: viewOf(win),
      options: [{ type: 'tsumo' }, ...asDiscards(win)],
      chosen: { type: 'discard', tile: '1s' },
    }),
  );
  const call: PositionSpec = { hand: '123m11789p5568s2z', seat: 1, seats: { 0: { pond: '5s' } } };
  const pon: Action = { type: 'pon', tiles: ['5s', '5s'] };
  out.push(
    ...analyzeDecision({ view: viewOf(call), options: [pon, { type: 'pass' }], chosen: pon }),
  );
  const push: PositionSpec = {
    hand: '2348m567p22456s3z',
    drawn: '4z',
    seats: {
      0: { pond: '9s 9p' },
      1: { pond: '1z 2z' },
      2: { pond: '3z 7zr', riichi: true },
      3: { pond: '6z 5z' },
    },
  };
  for (const tile of discardsOf(push)) {
    out.push(
      ...analyzeDecision({
        view: viewOf(push),
        options: asDiscards(push),
        chosen: { type: 'discard', tile },
      }),
    );
  }
  return out;
}

const ALL = (): Verdict[] => [
  ...efficiencyVerdicts(),
  ...waitsVerdicts(),
  ...scoringVerdicts(),
  ...defenseVerdicts(),
  ...decisionVerdicts(),
];

// --- What a line may say ---------------------------------------------------------------------

const TILE = /(?<![0-9a-z])([0-9][mpsz])(?![0-9a-z])/g;

/** Every tile and every number anywhere in the verdict. */
function facts(verdict: Verdict): { tiles: Set<string>; numbers: Set<number> } {
  const tiles = new Set<string>();
  const numbers = new Set<number>();
  const walk = (value: unknown): void => {
    if (typeof value === 'number') numbers.add(value);
    else if (typeof value === 'string') {
      for (const [, tile] of value.matchAll(TILE)) tiles.add(tile!);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(verdict);
  return { tiles, numbers };
}

/** The tiles and numbers a line claims. */
function claims(text: string): { tiles: string[]; numbers: number[] } {
  const tiles = [...text.matchAll(TILE)].map((match) => match[1]!);
  const rest = text.replace(TILE, ' ');
  const numbers = [...rest.matchAll(/\d+/g)].map((match) => Number(match[0]));
  return { tiles, numbers };
}

const SCOLDING =
  /\b(bad|terrible|awful|blunder|careless|silly|stupid|wrong move|should have|oops|ugh)\b/i;
const OVERSTATED = /\b(great|perfect|excellent|brilliant|amazing|best|spot on|flawless)\b/i;
const EMOJI = /\p{Extended_Pictographic}/u;

function kindOf(tile: TileStr): number {
  return tileStrToKind(tile);
}

// --- Tests -----------------------------------------------------------------------------------

describe('the voice line', () => {
  const verdicts = ALL();

  it('covers every verdict kind, in every grade it can take', () => {
    const seen = new Map<VerdictKind, Set<Grade>>();
    for (const v of verdicts) {
      if (!seen.has(v.kind)) seen.set(v.kind, new Set());
      seen.get(v.kind)!.add(v.grade);
    }
    const expected: Record<VerdictKind, Grade[]> = {
      efficiency: ['best', 'good', 'inaccuracy', 'mistake'],
      waits: ['correct', 'wrong'],
      scoring: ['correct', 'wrong'],
      defense: ['best', 'mistake'],
      'missed-win': ['mistake'],
      'yakuless-call': ['mistake'],
      'yakuless-dama': ['mistake'],
      'riichi-note': ['note'],
      'dominated-discard': ['good', 'mistake'],
    };
    for (const [kind, grades] of Object.entries(expected)) {
      expect([...(seen.get(kind as VerdictKind) ?? [])].sort(), kind).toEqual([...grades].sort());
    }
  });

  it('names only tiles and numbers the verdict carries, in the line and the detail', () => {
    for (const v of verdicts) {
      const known = facts(v);
      for (const text of [voiceLine(v), voiceDetail(v) ?? '']) {
        const said = claims(text);
        for (const tile of said.tiles) {
          expect(known.tiles.has(tile), `${v.kind}/${v.grade}: "${text}" names ${tile}`).toBe(true);
        }
        for (const number of said.numbers) {
          expect(
            known.numbers.has(number),
            `${v.kind}/${v.grade}: "${text}" says ${String(number)}`,
          ).toBe(true);
        }
      }
    }
  });

  it('is one short, warm sentence: no scolding, no emoji, nothing overstated for a good grade', () => {
    for (const v of verdicts) {
      const line = voiceLine(v);
      expect(line.length, line).toBeGreaterThan(10);
      expect(line.length, line).toBeLessThanOrEqual(72);
      expect(line, line).toMatch(/[.!]$/);
      expect(line, line).not.toMatch(SCOLDING);
      expect(line, line).not.toMatch(EMOJI);
      expect(line, line).not.toMatch(/undefined|NaN|\[object|\$\{/);
      if (v.grade !== 'best' && v.grade !== 'correct') expect(line, line).not.toMatch(OVERSTATED);
    }
  });

  it('efficiency: names a better cut only when the table ranks it above the learner’s', () => {
    for (const v of verdicts) {
      if (v.kind !== 'efficiency') continue;
      const line = voiceLine(v);
      const best = v.table[0]!;
      const mine = v.table.find((row) => kindOf(row.tile) === kindOf(v.chosen))!;
      if (v.grade === 'best') {
        // "No cut beats it" is exactly the analyzer's order: nothing keeps a lower shanten, and
        // nothing at the same shanten accepts more. It makes no claim across shanten.
        expect(line).toBe(`Spot on. No cut beats ${v.chosen} here.`);
        expect(line).not.toMatch(/most|more/);
        expect(v.table.every((row) => row.shanten >= mine.shanten)).toBe(true);
        expect(
          v.table
            .filter((row) => row.shanten === mine.shanten)
            .every((r) => r.ukeire <= mine.ukeire),
        ).toBe(true);
        const detail = voiceDetail(v)!;
        expect(detail).toContain(`No cut that keeps you ${shantenName(mine.shanten)} has more.`);
        continue;
      }
      const named = claims(line).tiles[0] as TileStr;
      expect(v.better).toContain(named);
      const row = v.table.find((r) => kindOf(r.tile) === kindOf(named))!;
      expect(row.shanten < mine.shanten || row.ukeire > mine.ukeire, line).toBe(true);
      if (line.includes('keeps you')) {
        expect(mine.shanten).toBeGreaterThan(best.shanten);
        expect(line).toContain(shantenName(best.shanten));
      }
    }
  });

  it('efficiency: the detail restates the two counts the template gives', () => {
    const v = efficiencyVerdicts().find((x) => x.kind === 'efficiency' && x.grade === 'inaccuracy');
    expect(v).toBeDefined();
    if (v?.kind !== 'efficiency') return;
    const mine = v.table.find((row) => kindOf(row.tile) === kindOf(v.chosen))!;
    const best = v.table[0]!;
    expect(voiceDetail(v)).toBe(
      `Both cuts leave you ${shantenName(best.shanten)}. After ${v.chosen}, ${String(mine.ukeire)} tiles help you. After ${v.better![0]!}, ${String(best.ukeire)} do.`,
    );
  });

  it('the trap: a tenpai best cut with fewer tiles than a 1-shanten cut claims nothing it lacks', () => {
    const analysis = analyzeEfficiency(viewOf({ hand: '123m456p789s11z57s', drawn: '1s' }));
    const best = gradeEfficiency(analysis, '1s');
    expect(best.grade).toBe('best');
    const back = gradeEfficiency(analysis, '1z');
    const mine = best.table.find((row) => row.tile === '1s')!;
    const other = back.table.find((row) => row.tile === '1z')!;
    // The premise: the cut that goes back a step really does accept more.
    expect(other.shanten).toBeGreaterThan(mine.shanten);
    expect(other.ukeire).toBeGreaterThan(mine.ukeire);
    expect(voiceLine(best)).toBe('Spot on. No cut beats 1s here.');
    expect(voiceDetail(best)).toBe(
      `After 1s you are tenpai, with ${String(mine.ukeire)} tiles that help. No cut that keeps you tenpai has more.`,
    );
  });

  it('counts one tile as "1 tile", not "1 tiles" (review R4)', () => {
    // Tenpai on a kanchan 2s with three 2s already in a pond: one tile left that helps.
    const view = viewOf({
      hand: '123m456p789s11z13s',
      drawn: '9m',
      seats: { 1: { pond: '2s 2s 2s' }, 2: { pond: '1z' } },
    });
    const analysis = analyzeEfficiency(view);
    const texts = (['9m', '1s', '3s'] as TileStr[]).flatMap((tile) => {
      const verdict = gradeEfficiency(analysis, tile);
      return [voiceLine(verdict), voiceDetail(verdict) ?? ''];
    });
    expect(texts.join(' ')).toMatch(/\b1 tile\b/);
    for (const text of texts) expect(text).not.toMatch(/\b1 tiles\b/);
  });

  it('names a plain five before a red one when either would do (review, correctness 4)', () => {
    let both = 0;
    for (const v of verdicts) {
      if (v.kind !== 'defense' && v.kind !== 'dominated-discard') continue;
      const better = v.better ?? [];
      const plain = better.find((tile) => !tile.startsWith('0'));
      if (plain === undefined || v.grade !== 'mistake') continue;
      if (better.includes('0p') && better.includes('5p')) both += 1;
      expect(claims(voiceLine(v)).tiles[0]).toBe(plain);
    }
    // The fixture really does offer a red and a plain five as equally safe.
    expect(both).toBeGreaterThan(0);
  });

  it('waits: lists exactly the waits when the answer was not right', () => {
    for (const v of verdicts) {
      if (v.kind !== 'waits') continue;
      const line = voiceLine(v);
      if (v.grade === 'correct') {
        expect(line).not.toMatch(/Not quite/);
        continue;
      }
      // The tag already says "Not quite"; the line does not repeat it.
      expect(line.startsWith("Let's check: this hand")).toBe(true);
      expect(claims(line).tiles).toEqual(v.table.waits.map((w) => w.tile));
      if (!v.table.tenpai) expect(line).toContain("isn't tenpai");
    }
  });

  it('scoring: states the payment the table computed', () => {
    for (const v of verdicts) {
      if (v.kind !== 'scoring') continue;
      const pay = v.table.payments;
      const numbers = claims(voiceLine(v)).numbers;
      if (pay.ron !== undefined) expect(numbers).toEqual([pay.ron]);
      else if (pay.dealer !== undefined) expect(numbers).toEqual([pay.nonDealer, pay.dealer]);
      else expect(numbers).toEqual([pay.nonDealer]);
      expect(voiceLine(v).startsWith(v.grade === 'correct' ? "That's right" : "Let's check")).toBe(
        true,
      );
    }
  });

  it('defense: calls a tile safer only when it is in a safer tier', () => {
    for (const v of verdicts) {
      if (v.kind !== 'defense') continue;
      const line = voiceLine(v);
      const tierOfRow = (tile: string) => v.table.rows.find((row) => row.tile === tile)!.tier;
      if (v.grade === 'best') {
        // Never "safe": a best defense cut can be T3. Only that nothing in the hand was safer.
        expect(line).toBe('As safe as your hand allowed: nothing in it was safer.');
        expect(v.table.rows.every((row) => row.tier >= tierOfRow(v.chosen))).toBe(true);
        continue;
      }
      const named = claims(line).tiles[0]!;
      const tierOf = (tile: string) => v.table.rows.find((row) => row.tile === tile)!.tier;
      expect(tierOf(named)).toBeLessThan(tierOf(v.chosen));
    }
  });

  it('dominated discard: names a tile the verdict says dominates, and nothing when none does', () => {
    for (const v of verdicts) {
      if (v.kind !== 'dominated-discard') continue;
      const named = claims(voiceLine(v)).tiles;
      if (v.grade === 'good') expect(named).toEqual([]);
      else expect(v.better).toContain(named[0]);
    }
  });

  it('game decisions: says what the verdict says, and only that', () => {
    const byKind = new Map(decisionVerdicts().map((v) => [v.kind, v]));
    const missed = byKind.get('missed-win');
    expect(missed?.kind).toBe('missed-win');
    if (missed?.kind === 'missed-win') {
      expect(voiceLine(missed)).toBe(
        `There was a win here! ${missed.table.by === 'tsumo' ? 'Tsumo' : 'Ron'} on ${missed.table.tile}.`,
      );
    }
    expect(voiceLine(byKind.get('yakuless-dama')!)).toBe(
      'Riichi would have given this hand a yaku.',
    );
    expect(voiceLine(byKind.get('riichi-note')!)).toBe('A thought: riichi was an option here.');
    // A heuristic says what the *coach* can see, not what is certain, and names the better move.
    expect(voiceLine(byKind.get('yakuless-call')!)).toBe(
      "Passing was better: after that call the coach can't see a yaku.",
    );
  });

  it('puts the grade on the tag in words, and colours only a slip as one', () => {
    expect(GRADE_WORDS.inaccuracy).toBe('Inaccuracy');
    expect(GRADE_WORDS.mistake).toBe('Mistake');
    expect(gradeTone('inaccuracy')).toBe('slip');
    expect(gradeTone('wrong')).toBe('slip');
    expect(gradeTone('good')).toBe('good');
    expect(gradeTone('note')).toBe('note');
  });
});
