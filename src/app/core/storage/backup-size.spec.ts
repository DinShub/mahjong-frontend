import { describe, expect, it } from 'vitest';

import { gradeGameDecision } from '@coach/game.js';
import { cardIdFor, recordMistake } from '@coach/srs.js';
import type { SrsCard } from '@coach/srs.js';

import { DEFAULT_SETTINGS } from '@core/settings/settings.service';

import { playCareless } from '@features/game/table/testkit';

import { MAX_IMPORT_BYTES, buildExport, tooLargeToImport } from './backup';
import { gradeImport, parseExport } from './backup-import';
import type { GradeDecisions } from './backup-import';
import { decisionId } from './schema';
import type { DecisionRecord, GameRecord } from './schema';
import { emptyStores } from './storage.service';
import type { DataStores } from './storage.service';

/**
 * **[M6.2, S08 review; `SPEC.md` A30; L.11]** Import reads back what Export writes, for a learner
 * who plays.
 *
 * Every human decision in a coached game is stored with every verdict the coach gave it, tables and
 * reasons included (`verdicts`, and `verdict` again): several KB a decision, about half a MB a
 * tonpuusen. The import's first ceiling, 64 MB, "far beyond any real export", refused six months
 * of one game a day (a 96 MB file, measured). The data here is the app's own: a real game played
 * to the end at the length a new game defaults to, every human decision graded by
 * `gradeGameDecision` (what the coach worker runs), stored as `GameCoachService` stores it, with
 * the card each mistake makes.
 */

const DAY = 86_400_000;
const START = Date.UTC(2026, 7, 1, 19);
const DAYS = 3;

async function oneGameADay(): Promise<{ stores: DataStores; perGame: number }> {
  const played = await playCareless('s08-review-size', 1, 'tonpuusen');
  const graded = played.log.decisions.map((decision) => ({
    decision,
    result: gradeGameDecision({
      view: decision.view,
      options: decision.options,
      chosen: decision.chosen,
    }),
  }));

  const stores = emptyStores();
  for (let day = 0; day < DAYS; day++) {
    const at = START + day * DAY;
    const gameId = `game-day-${String(day)}`;
    const game: GameRecord = {
      id: gameId,
      seed: 's08-review-size',
      config: { length: 'tonpuusen', botLevel: 'normal', coachMode: 'silent', fastBots: false },
      humanSeat: 1,
      status: 'finished',
      createdAt: at,
      updatedAt: at + 1_800_000,
      finishedAt: at + 1_800_000,
      actions: played.actions,
      takebacks: 0,
      result: { placements: played.log.placements ?? [] },
    };
    stores.games.push(game);
    for (const { decision, result } of graded) {
      const origin = { kind: 'game' as const, gameId, actionIndex: decision.actionIndex };
      const card: SrsCard | null =
        result.card === null
          ? null
          : recordMistake(
              undefined,
              { drillType: result.card.type, position: result.card.position, origin },
              at,
            );
      const record: DecisionRecord = {
        id: decisionId(gameId, decision.actionIndex),
        gameId,
        actionIndex: decision.actionIndex,
        kind: decision.chosen.type,
        choice: decision.chosen,
        verdicts: result.verdicts,
        verdict: result.verdicts[0] ?? null,
        ...(card === null ? {} : { cardId: card.id }),
        at,
      };
      stores.decisions.push(record);
      if (card !== null) stores.srsCards.push({ ...card, id: cardIdFor(origin) });
    }
  }
  const perGame =
    Buffer.byteLength(JSON.stringify(stores.games[0])) +
    Buffer.byteLength(
      JSON.stringify(stores.decisions.filter((d) => d.gameId === stores.games[0]!.id)),
    );
  return { stores, perGame };
}

/** The coach's own grade, run here rather than in the worker: what `gameVerdicts` returns. */
const gradeHere: GradeDecisions = (decisions) =>
  Promise.resolve(decisions.map((decision) => gradeGameDecision(decision).verdicts));

describe('the import ceiling, against real games', () => {
  it('holds a year of one default-length game a day, and a real export round-trips', async () => {
    const { stores, perGame } = await oneGameADay();
    // What one graded tonpuusen weighs in storage: about 0.5 MB in S08.
    expect(perGame).toBeGreaterThan(100_000);

    const text = JSON.stringify(buildExport(stores, DEFAULT_SETTINGS, START + DAYS * DAY));
    // [L.11] What it weighs in a version 2 file, which leaves the verdicts to be graded again: the
    // fact the ceiling rests on now. About 27 KB, so the ceiling holds years of daily play.
    const perGameInFile = Buffer.byteLength(text) / DAYS;
    expect(perGameInFile, `one game is ${String(perGameInFile)} bytes in the file`).toBeLessThan(
      perGame / 10,
    );
    expect(5 * 365 * perGameInFile).toBeLessThan(MAX_IMPORT_BYTES);

    const outcome = parseExport(text, Buffer.byteLength(text));
    expect(outcome.ok, outcome.ok ? '' : outcome.reason).toBe(true);
    if (!outcome.ok) return;
    const progress: [number, number][] = [];
    const ready = await gradeImport(outcome.file, gradeHere, (done, of) =>
      progress.push([done, of]),
    );
    expect(ready.counts.games).toBe(DAYS);
    // Every verdict comes back exactly as the game gave it.
    expect(ready.stores.decisions).toEqual(stores.decisions);
    expect(ready.leftOut).toBe(0);
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  }, 120_000);

  it('says so when an export is more than Import reads', () => {
    expect(tooLargeToImport(MAX_IMPORT_BYTES)).toBe(false);
    expect(tooLargeToImport(MAX_IMPORT_BYTES + 1)).toBe(true);
    const outcome = parseExport('{}', MAX_IMPORT_BYTES + 1);
    expect(outcome.ok ? '' : outcome.reason).toMatch(
      /too large to be an export, so nothing was changed/,
    );
  });
});
