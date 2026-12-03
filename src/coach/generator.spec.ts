/**
 * M3.1 — the drill generator: bands on hand-made analyses, then real seeded runs.
 *
 * A run must be deterministic in its seed, asking for more must not change the first problems
 * (the page shows the first while the rest are made), and every problem's ID must rebuild exactly
 * that problem (AC-D3). The bands are judgement; each case names the `DRILL_BANDS` value it sits on.
 */

import { describe, expect, it } from 'vitest';

import type { TileStr } from '@contracts/tiles.js';

import { emptyCounts } from '@engine/index.js';

import { DRILL_BANDS } from './constants.js';
import { gradeDrill, modelAnswer } from './drill-grade.js';
import { parseProblemId } from './drill.js';
import type { DrillType, Problem } from './drill.js';
import type { EfficiencyAnalysis } from './efficiency.js';
import {
  defenseBand,
  efficiencyBand,
  generateProblems,
  longestRun,
  problemById,
  runTypes,
  scoringBand,
  waitsBand,
  winFromDecision,
} from './generator.js';
import { positionProblems } from './position.js';
import { selfPlay } from './selfplay.js';
import type { DefenseRow, ScoringTable, WaitRow } from './verdict.js';

function efficiency(rows: [number, number][]): EfficiencyAnalysis {
  const table = rows.map(([shanten, ukeire], i) => ({
    tile: `${String(i + 1)}m` as TileStr,
    shanten,
    ukeire,
    accepts: [],
  }));
  return {
    rows: table,
    minShanten: table[0]!.shanten,
    bestUkeire: table[0]!.ukeire,
    bestTiles: [table[0]!.tile],
  };
}

describe('efficiencyBand', () => {
  it('needs 1–3 shanten (DRILL_BANDS.efficiency.minShanten / maxShanten)', () => {
    expect(
      efficiencyBand(
        efficiency([
          [0, 8],
          [0, 4],
        ]),
      ),
    ).toBeNull();
    expect(
      efficiencyBand(
        efficiency([
          [4, 60],
          [4, 20],
        ]),
      ),
    ).toBeNull();
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 10],
        ]),
      ),
    ).not.toBeNull();
    expect(
      efficiencyBand(
        efficiency([
          [3, 60],
          [3, 20],
        ]),
      ),
    ).not.toBeNull();
  });

  it('needs a second cut at the same shanten with fewer tiles', () => {
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 20],
          [2, 50],
        ]),
      ),
    ).toBeNull();
    expect(efficiencyBand(efficiency([[1, 20]]))).toBeNull();
    expect(
      efficiencyBand(
        efficiency([
          [1, 0],
          [1, 0],
        ]),
      ),
    ).toBeNull();
  });

  it('bands by the gap to the next cut, as a share of the best (easyGap 0.3, hardGap 0.1)', () => {
    // 20 → 14 is a 30% gap: easy, exactly on the line.
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 14],
        ]),
      ),
    ).toBe('easy');
    // 20 → 15 is 25%: normal.
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 15],
        ]),
      ),
    ).toBe('normal');
    // 20 → 18 is 10%: normal, exactly on the line; 20 → 19 is 5%: hard.
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 18],
        ]),
      ),
    ).toBe('normal');
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 19],
        ]),
      ),
    ).toBe('hard');
    // The next cut is the next lower count, not a tie with the best.
    expect(
      efficiencyBand(
        efficiency([
          [1, 20],
          [1, 20],
          [1, 19],
        ]),
      ),
    ).toBe('hard');
  });
});

describe('longestRun and waitsBand', () => {
  const counts = (tiles: [number, number][]) => {
    const c = emptyCounts();
    for (const [kind, n] of tiles) c[kind] = n;
    return c;
  };

  it('counts the tiles in a gapless run of one suit, and never across suits', () => {
    // 3455678m: kinds 2..7, 5m twice.
    expect(
      longestRun(
        counts([
          [2, 1],
          [3, 1],
          [4, 2],
          [5, 1],
          [6, 1],
          [7, 1],
        ]),
      ),
    ).toBe(7);
    // 89m then 12p: two runs of two, not one of four.
    expect(
      longestRun(
        counts([
          [7, 1],
          [8, 1],
          [9, 1],
          [10, 1],
        ]),
      ),
    ).toBe(2);
    // A gap breaks it.
    expect(
      longestRun(
        counts([
          [0, 1],
          [1, 1],
          [3, 1],
          [4, 1],
        ]),
      ),
    ).toBe(2);
    expect(longestRun(emptyCounts())).toBe(0);
  });

  const wait = (tile: WaitRow['tile']): WaitRow => ({
    tile,
    left: 4,
    dead: false,
    decompositions: [],
    shapes: ['ryanmen'],
  });

  it('is null when not tenpai; easy at one wait, normal at two, hard at three (hardWaits)', () => {
    const quiet = counts([
      [0, 1],
      [1, 1],
    ]);
    expect(waitsBand({ tenpai: false, waits: [] }, quiet)).toBeNull();
    expect(waitsBand({ tenpai: true, waits: [wait('3m')] }, quiet)).toBe('easy');
    expect(waitsBand({ tenpai: true, waits: [wait('3m'), wait('6m')] }, quiet)).toBe('normal');
    expect(waitsBand({ tenpai: true, waits: [wait('2m'), wait('5m'), wait('8m')] }, quiet)).toBe(
      'hard',
    );
  });

  it('is hard with a five-tile one-suit run whatever the waits (hardRun)', () => {
    expect(DRILL_BANDS.waits.hardRun).toBe(5);
    const run = counts([
      [2, 1],
      [3, 1],
      [4, 2],
      [5, 1],
    ]);
    expect(waitsBand({ tenpai: true, waits: [wait('3m')] }, run)).toBe('hard');
  });
});

describe('scoringBand', () => {
  const table = (patch: Partial<ScoringTable>): ScoringTable => ({
    yaku: [{ name: 'riichi', han: 1 }],
    yakuman: [],
    han: 1,
    fu: 30,
    fuRaw: 30,
    fuParts: [{ label: 'base', fu: 20 }],
    dora: 0,
    uraDora: 0,
    redDora: 0,
    limitName: null,
    payments: { ron: 1000, total: 1000 },
    dealer: false,
    tsumo: false,
    fuMatters: true,
    ...patch,
  });
  const parts = (...labels: string[]) => labels.map((label) => ({ label, fu: 2 }));

  it('is easy from mangan, where fu cannot matter', () => {
    expect(scoringBand(table({ limitName: 'mangan' }))).toBe('easy');
    expect(scoringBand(table({ han: 6, fuMatters: false, limitName: 'haneman' }))).toBe('easy');
  });

  it('is hard for a closed-ron kanchan, a kan, a value pair, or open no-fu rounded to 30', () => {
    expect(scoringBand(table({ fuParts: parts('base', 'menzen ron', 'kanchan wait') }))).toBe(
      'hard',
    );
    expect(scoringBand(table({ fuParts: parts('base', 'closed kantsu') }))).toBe('hard');
    expect(scoringBand(table({ fuParts: parts('base', 'open kantsu') }))).toBe('hard');
    expect(scoringBand(table({ fuParts: parts('base', 'value pair') }))).toBe('hard');
    expect(scoringBand(table({ fuParts: parts('base', 'double wind pair') }))).toBe('hard');
    expect(scoringBand(table({ fuRaw: 20, fu: 30, fuParts: parts('base') }))).toBe('hard');
  });

  it('is normal otherwise — a tsumo kanchan is not the closed-ron kanchan', () => {
    expect(scoringBand(table({ fuParts: parts('base', 'tsumo', 'kanchan wait') }))).toBe('normal');
    expect(scoringBand(table({ fuRaw: 20, fu: 20 }))).toBe('normal');
  });
});

describe('defenseBand', () => {
  const rows = (...tiers: number[]): DefenseRow[] =>
    tiers.map((tier, i) => ({
      tile: `${String(i + 1)}p` as DefenseRow['tile'],
      tier: tier as DefenseRow['tier'],
      reasons: [],
      perThreat: [],
    }));

  it('needs two tiers and four tiles', () => {
    expect(defenseBand({ threats: [2], rows: rows(4, 4, 4, 4) })).toBeNull();
    expect(defenseBand({ threats: [2], rows: rows(0, 4, 4) })).toBeNull();
  });

  it('is easy with three T0 tiles (easySafe), hard with none over three tiers (hardTiers)', () => {
    expect(defenseBand({ threats: [2], rows: rows(0, 0, 0, 4) })).toBe('easy');
    expect(defenseBand({ threats: [2], rows: rows(1, 2, 4, 4) })).toBe('hard');
    expect(defenseBand({ threats: [2], rows: rows(1, 4, 4, 4) })).toBe('normal');
    expect(defenseBand({ threats: [2], rows: rows(0, 0, 3, 4) })).toBe('normal');
  });
});

describe('runTypes', () => {
  it('repeats one type, or takes the four in turn for a mixed run', () => {
    expect(runTypes('waits', 3)).toEqual(['waits', 'waits', 'waits']);
    expect(runTypes('mixed', 6)).toEqual([
      'efficiency',
      'waits',
      'scoring',
      'defense',
      'efficiency',
      'waits',
    ]);
  });
});

describe('winFromDecision', () => {
  it('is null for anything but a tsumo or a ron', () => {
    let checked = 0;
    selfPlay({
      seed: 'gen-nowin',
      maxHands: 1,
      until: () => checked > 0,
      onDecision: ({ state, seat, chosen }) => {
        if (chosen.type !== 'discard') return;
        expect(winFromDecision(state, seat, chosen)).toBeNull();
        checked++;
      },
    });
    expect(checked).toBe(1);
  });
});

function expectSound(problems: Problem[], type: DrillType | null, difficulty: string): void {
  for (const problem of problems) {
    if (type !== null) expect(problem.type).toBe(type);
    expect(problem.difficulty).toBe(difficulty);
    expect(positionProblems(problem.position)).toEqual([]);
    expect(problemById(problem.id)).toEqual(problem);
  }
}

describe('generateProblems', () => {
  it.each(['efficiency', 'waits', 'scoring', 'defense'] as const)(
    '%s: deterministic, a longer run starts with the shorter one, and every ID rebuilds',
    async (type) => {
      const one = await generateProblems({
        seed: 'gen-spec',
        type,
        difficulty: 'normal',
        count: 1,
      });
      const two = await generateProblems({
        seed: 'gen-spec',
        type,
        difficulty: 'normal',
        count: 2,
      });
      expect(one).toHaveLength(1);
      expect(two).toHaveLength(2);
      expect(two[0]).toEqual(one[0]);
      expect(two[0]!.id).not.toBe(two[1]!.id);
      expectSound(two, type, 'normal');
    },
  );

  it('a scoring problem holds the 13 tiles before the win, and its win', async () => {
    const [problem] = await generateProblems({
      seed: 'gen-spec',
      type: 'scoring',
      difficulty: 'normal',
      count: 1,
    });
    expect(problem!.position.drawn).toBeNull();
    expect(problem!.position.win).toBeDefined();
    if (problem!.position.win!.riichi === 'none') {
      expect(problem!.position.win!.uraIndicators).toEqual([]);
    }
  });

  it('a mixed run takes the four types in turn', async () => {
    const problems = await generateProblems({
      seed: 'gen-mixed',
      type: 'mixed',
      difficulty: 'normal',
      count: 4,
    });
    expect(problems.map((p) => p.type)).toEqual(['efficiency', 'waits', 'scoring', 'defense']);
    expectSound(problems, null, 'normal');
  });

  it('a hard waits run makes every third problem a one-suit hand (oneSuitEvery)', async () => {
    const problems = await generateProblems({
      seed: 'gen-hard',
      type: 'waits',
      difficulty: 'hard',
      count: 3,
    });
    expect(problems.map((p) => parseProblemId(p.id).kind)).toEqual([
      'selfplay',
      'selfplay',
      'one-suit',
    ]);
    expectSound(problems, 'waits', 'hard');
  });

  it('returns what it has when self-play runs out of hands', async () => {
    const none = await generateProblems({
      seed: 'gen-cap',
      type: 'defense',
      difficulty: 'normal',
      count: 5,
      maxHands: 0,
    });
    expect(none).toEqual([]);
  });
});

describe('problemById', () => {
  it('refuses an ID that names no problem of its type', () => {
    // Action 0 of any game is the dealer's first draw: no decision happens at index 0, and no
    // discard has been applied by then.
    expect(() => problemById('gen-spec-0:0:0:efficiency')).toThrow(RangeError);
    expect(() => problemById('gen-spec-0:0:0:waits')).toThrow(RangeError);
    expect(() => problemById('not an id')).toThrow(SyntaxError);
  });

  it('rebuilds a one-suit problem from its seed alone', () => {
    const problem = problemById('onesuit:abc:waits');
    expect(problem).toMatchObject({ id: 'onesuit:abc:waits', type: 'waits', difficulty: 'hard' });
    expect(problemById(problem.id)).toEqual(problem);
  });

  it('gives back the ID as the generator wrote it, and refuses another spelling (S05 review, R6)', async () => {
    const [problem] = await generateProblems({
      seed: 'rev-id',
      type: 'waits',
      difficulty: 'normal',
      count: 1,
    });
    expect(problemById(problem!.id)).toEqual(problem);
    // `+1` for the seat would have rebuilt the same position under a second name, and a wrong
    // answer to it would have made a second SRS card.
    const alias = problem!.id.replace(/:(\d):waits$/, ':+$1:waits');
    expect(alias).not.toBe(problem!.id);
    expect(() => problemById(alias)).toThrow(SyntaxError);
  });

  it.each(['easy', 'hard'] as const)(
    'at %s, every type’s first problem rebuilds from its ID, and its model answer is right',
    async (difficulty) => {
      for (const type of ['efficiency', 'waits', 'scoring', 'defense'] as const) {
        const problems = await generateProblems({ seed: 'rev-pin', type, difficulty, count: 1 });
        expect(problems).toHaveLength(1);
        const problem = problems[0]!;
        expect(problem.difficulty).toBe(difficulty);
        expect(problemById(problem.id)).toEqual(problem);
        expect(gradeDrill(problem, modelAnswer(problem)).correct).toBe(true);
      }
    },
    120_000,
  );
});
