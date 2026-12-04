/**
 * **[M6.1, AC-P1]** A fixture database for Progress, with its numbers counted by hand.
 *
 * Used twice: by `progress.component.p1.spec.ts` (fake IndexedDB, the real `StorageService` and
 * component) and by `e2e/progress.spec.ts` (written into the browser's own `mahjong-trainer` before
 * the page loads it). So it imports types only — Playwright loads it with no path aliases.
 *
 * The records are shaped like the app's own, as far as Progress reads them: accuracy reads
 * `correct` and `at`, the fault counts read each verdict's `kind` and `grade` (a defense verdict's
 * table too), and the boxes read `box`, `dueAt` and `mastered`.
 */

import type { Position } from '@coach/position.js';
import type { Verdict } from '@coach/verdict.js';

import type { AttemptRecord, DecisionRecord, SrsCardRecord } from '@core/storage/schema';

/** A real efficiency position (`coach/srs.spec.ts`'s card), so a card here opens as a drill. */
export const FIXTURE_POSITION: Position = {
  v: 1,
  round: 0,
  kyoku: 1,
  honba: 0,
  riichiSticks: 0,
  dealer: 0,
  seat: 0,
  hand: '34m46p89s11122z55z',
  drawn: '5z',
  doraIndicators: ['1p'],
  wallRemaining: 50,
  seats: [0, 1, 2, 3].map(() => ({
    melds: '',
    pond: '',
    riichi: false,
    ippatsu: false,
    score: 25_000,
  })),
} as unknown as Position;

const MINUTE = 60_000;
const DAY = 86_400_000;

type Type = AttemptRecord['drillType'];

function verdict(type: Type, correct: boolean): Verdict {
  const base = { reasons: [], chosen: '5z' };
  switch (type) {
    case 'efficiency':
      return {
        ...base,
        kind: 'efficiency',
        basis: 'exact',
        grade: correct ? 'best' : 'mistake',
        table: [],
      } as unknown as Verdict;
    case 'defense':
      return {
        ...base,
        kind: 'defense',
        basis: 'heuristic',
        grade: correct ? 'best' : 'mistake',
        table: { rows: [{ tile: '5z', tier: correct ? 0 : 3, reasons: [] }] },
      } as unknown as Verdict;
    default:
      // [S08] Each with its table, as a real verdict has, so an export of the fixture imports.
      return {
        ...base,
        kind: type,
        basis: 'exact',
        grade: correct ? 'correct' : 'wrong',
        table:
          type === 'waits'
            ? { tenpai: true, waits: [{ tile: '5z', left: 3, dead: false }] }
            : {
                yaku: [],
                yakuman: [],
                han: 1,
                fu: 30,
                fuParts: [],
                payments: { ron: 1000, total: 1000 },
              },
      } as unknown as Verdict;
  }
}

/** The expected screen, counted by hand from the rules below. */
export interface ProgressExpected {
  skills: Record<
    'efficiency' | 'waits' | 'scoring' | 'defense' | 'game',
    { last50: string | null; last200: string | null }
  >;
  boxes: [number, number, number, number, number];
  mastered: number;
  due: number;
  total: number;
}

export interface ProgressFixture {
  attempts: AttemptRecord[];
  decisions: DecisionRecord[];
  cards: SrsCardRecord[];
  expected: ProgressExpected;
}

/**
 * The fixture, relative to `now` (every record is in the past).
 *
 * - **Efficiency**, 220 answers, `i` = 0 (oldest) … 219 (newest). The newest 50 (`i` 170–219) are
 *   right for `i` 170–209: **40 of 50, 80 %**. The newest 200 (`i` 20–219) add the even `i` of
 *   20–168, 75 of them: **115 of 200, 57.5 % → 58 %** (whole percent, half up).
 * - **Waits**, 7 answers, the 1st, 4th and 7th right: **3 of 7, 43 %** in both windows.
 * - **Scoring**, none: **none yet**.
 * - **Defense**, exactly 50 answers, alternating from right: **25 of 50, 50 %** in both.
 * - **Game decisions**: 12 stored. 4 are ungraded (no verdict) and 1 has only a riichi note — none
 *   of those 5 is an answer. Of the 7 graded: best, good, best, mistake, best, inaccuracy, good —
 *   **5 of 7, 71 %** in both.
 * - **Cards**: box 1 × 3 (2 due), box 2 × 2 (1 due), box 4 × 1, and 2 mastered (one long past
 *   its date, which does not make it due): boxes **3, 2, 0, 1, 0**, **2** mastered, **3** due,
 *   **8** in all.
 */
export function progressFixture(now: number): ProgressFixture {
  const attempts: AttemptRecord[] = [];
  const add = (type: Type, count: number, right: (i: number) => boolean): void => {
    for (let i = 0; i < count; i++) {
      const correct = right(i);
      attempts.push({
        id: `fixture-${type}-${String(i)}`,
        drillType: type,
        source: 'generated',
        problemId: `fixture-${String(i)}:0:0:${type}`,
        position: FIXTURE_POSITION,
        answer: { type } as unknown as AttemptRecord['answer'],
        verdict: verdict(type, correct),
        correct,
        at: now - (count - i) * MINUTE,
      });
    }
  };
  add('efficiency', 220, (i) => (i >= 170 ? i < 210 : i % 2 === 0));
  add('waits', 7, (i) => i % 3 === 0);
  add('defense', 50, (i) => i % 2 === 0);

  const grades: (Verdict['grade'] | null)[] = [
    'best',
    null,
    'good',
    'best',
    null,
    'note',
    'mistake',
    'best',
    null,
    'inaccuracy',
    null,
    'good',
  ];
  const decisions: DecisionRecord[] = grades.map((grade, i) => {
    const verdicts: Verdict[] =
      grade === null
        ? []
        : grade === 'note'
          ? [
              {
                kind: 'riichi-note',
                basis: 'heuristic',
                grade: 'note',
                table: { waits: [{ tile: '5z', left: 3 }], yaku: ['yakuhai-haku'] },
                reasons: [],
              } as unknown as Verdict,
            ]
          : [
              {
                kind: 'efficiency',
                basis: 'exact',
                grade,
                chosen: '5z',
                table: [],
                reasons: [],
              } as unknown as Verdict,
            ];
    return {
      id: `fixture-game:${String(i)}`,
      gameId: 'fixture-game',
      actionIndex: i,
      kind: 'discard',
      choice: { type: 'discard', tile: '5z' } as unknown as DecisionRecord['choice'],
      verdicts,
      verdict: verdicts[0] ?? null,
      at: now - (grades.length - i) * MINUTE,
    };
  });

  const card = (n: number, box: SrsCardRecord['box'], dueAt: number, mastered = false) =>
    ({
      id: `drill:fixture-card-${String(n)}`,
      drillType: 'efficiency',
      position: FIXTURE_POSITION,
      origin: { kind: 'drill', problemId: `fixture-card-${String(n)}`, source: 'generated' },
      box,
      dueAt,
      createdAt: now - 40 * DAY,
      mastered,
      history: [],
    }) satisfies SrsCardRecord;
  const cards: SrsCardRecord[] = [
    card(1, 1, now - DAY), // due
    card(2, 1, now - MINUTE), // due
    card(3, 1, now + DAY),
    card(4, 2, now - 2 * DAY), // due
    card(5, 2, now + 2 * DAY),
    card(6, 4, now + 10 * DAY),
    card(7, 5, now - 30 * DAY, true), // mastered, not due
    card(8, 5, now + 5 * DAY, true),
  ];

  return {
    attempts,
    decisions,
    cards,
    expected: {
      skills: {
        efficiency: { last50: '80% 40 of 50', last200: '58% 115 of 200' },
        waits: { last50: '43% 3 of 7', last200: '43% 3 of 7' },
        scoring: { last50: null, last200: null },
        defense: { last50: '50% 25 of 50', last200: '50% 25 of 50' },
        game: { last50: '71% 5 of 7', last200: '71% 5 of 7' },
      },
      boxes: [3, 2, 0, 1, 0],
      mastered: 2,
      due: 3,
      total: 8,
    },
  };
}
