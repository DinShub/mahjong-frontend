import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { gradeGameDecision } from '@coach/game.js';

import { DEFAULT_SETTINGS } from '@core/settings/settings.service';
import type { Settings } from '@core/settings/settings.service';

import { playCareless } from '@features/game/table/testkit';
import { progressFixture } from '@features/progress/progress.fixture';

import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  buildExport,
  describeCounts,
  exportFileName,
} from './backup';
import { MAX_IMPORT_BYTES, gradeImport, parseExport } from './backup-import';
import type { GradeDecisions } from './backup-import';
import { decisionId } from './schema';
import type { DecisionRecord, GameRecord } from './schema';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService, emptyStores } from './storage.service';
import type { DataStores } from './storage.service';

/**
 * M6.2 (`SPEC.md` A20, §5.4): export, reset, import.
 *
 * - **AC-S1** the round trip gives back the same records and settings;
 * - **AC-S2** an invalid or foreign file is refused with its reason, and nothing changes;
 * - the replace and the reset are one transaction each.
 *
 * Real `StorageService` on an in-memory IndexedDB. The browser half (the download, the file picker,
 * the confirmation) is `e2e/data.spec.ts`.
 */

let storage: StorageService;

/** The coach's own grade, run here rather than in the worker: what `gameVerdicts` returns. */
const gradeHere: GradeDecisions = (decisions) =>
  Promise.resolve(decisions.map((decision) => gradeGameDecision(decision).verdicts));

/** The game's own decisions, graded as the coach graded them in play, as play stores them. */
function gradedDecisions(
  gameId: string,
  played: Awaited<ReturnType<typeof playCareless>>,
  at: number,
): DecisionRecord[] {
  return played.log.decisions.map((decision) => {
    const verdicts = gradeGameDecision(decision).verdicts;
    return {
      id: decisionId(gameId, decision.actionIndex),
      gameId,
      actionIndex: decision.actionIndex,
      kind: decision.chosen.type,
      choice: decision.chosen,
      verdicts,
      verdict: verdicts[0] ?? null,
      ...(decision.actionIndex === played.log.decisions[0]!.actionIndex
        ? { hint: decision.chosen }
        : {}),
      at,
    };
  });
}

/**
 * Practice of every kind: the progress fixture's attempts, cards and decisions (whose games are
 * not here, as after a game is deleted), and a one-hand game with its own graded decisions.
 */
async function sampleStores(): Promise<DataStores> {
  const now = Date.UTC(2026, 11, 4, 12);
  const fixture = progressFixture(now);
  const played = await playCareless('backup-1', 2);
  const game: GameRecord = {
    id: 'g-backup-1',
    seed: 'backup-1',
    config: { length: 'one-hand', botLevel: 'normal', coachMode: 'silent', fastBots: true },
    humanSeat: 2,
    status: 'finished',
    createdAt: now - 60_000,
    updatedAt: now,
    finishedAt: now,
    actions: played.actions,
    takebacks: 0,
    result: { placements: played.log.placements ?? [] },
  };
  return {
    games: [game],
    decisions: [...fixture.decisions, ...gradedDecisions(game.id, played, now)],
    attempts: fixture.attempts,
    srsCards: fixture.cards,
    curatedProgress: [
      { setId: 'fu-counting', itemId: 'seven-pairs', best: { correct: true, at: now } },
    ],
  };
}

const SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  tileSet: 'high-contrast',
  botLevel: 'hard',
  fastBots: true,
};

function fileText(stores: DataStores, settings: Settings = SETTINGS): string {
  return JSON.stringify(buildExport(stores, settings, Date.UTC(2026, 11, 4, 12)));
}

describe('export, reset and import (M6.2)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: IDB_FACTORY, useValue: new IDBFactory() },
        { provide: STORAGE_MANAGER, useValue: undefined },
      ],
    });
    storage = TestBed.inject(StorageService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('AC-S1: export, reset, then import gives back the same records and settings', async () => {
    const original = await sampleStores();
    await storage.replaceAll(original);
    const exported = fileText(await storage.readAll());

    await storage.clearAll();
    expect(await storage.readAll()).toEqual(emptyStores());

    const outcome = parseExport(exported);
    expect(outcome.ok, outcome.ok ? '' : outcome.reason).toBe(true);
    if (!outcome.ok) return;
    const ready = await gradeImport(outcome.file, gradeHere);
    await storage.replaceAll(ready.stores);

    const back = await storage.readAll();
    const byId = <T extends { id: string }>(records: T[]): T[] =>
      [...records].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(back.games)).toEqual(byId(original.games));
    expect(byId(back.decisions)).toEqual(byId(original.decisions));
    expect(byId(back.attempts)).toEqual(byId(original.attempts));
    expect(byId(back.srsCards)).toEqual(byId(original.srsCards));
    expect(back.curatedProgress).toEqual(original.curatedProgress);
    expect(ready.settings).toEqual(SETTINGS);
    expect(ready.leftOut).toBe(0);
    expect(ready.counts).toEqual({
      games: 1,
      decisions: original.decisions.length,
      attempts: 277,
      srsCards: 8,
      curatedProgress: 1,
    });
  });

  it('[L.11] a version 2 file leaves out the verdicts its games can give again, and only those', async () => {
    const original = await sampleStores();
    const file = JSON.parse(fileText(original)) as {
      version: number;
      stores: { decisions: { gameId: string; verdicts?: unknown; verdict?: unknown }[] };
    };
    expect(file.version).toBe(2);
    const ofTheGame = file.stores.decisions.filter((d) => d.gameId === 'g-backup-1');
    const others = file.stores.decisions.filter((d) => d.gameId !== 'g-backup-1');
    expect(ofTheGame.length).toBeGreaterThan(0);
    expect(others.length).toBe(12);
    for (const d of ofTheGame) expect(Object.keys(d)).not.toContain('verdicts');
    for (const d of ofTheGame) expect(Object.keys(d)).not.toContain('verdict');
    // A decision whose game is not in the file keeps them: nothing could grade it again.
    for (const d of others) expect(d.verdicts).toBeDefined();
  });

  it('[L.11] a version 1 file, every verdict in it, imports as it was without grading anything', async () => {
    const original = await sampleStores();
    const v1 = JSON.stringify({
      ...buildExport(emptyStores(), SETTINGS, Date.UTC(2026, 11, 4, 12)),
      version: 1,
      stores: original,
    });
    const outcome = parseExport(v1);
    expect(outcome.ok, outcome.ok ? '' : outcome.reason).toBe(true);
    if (!outcome.ok) return;
    let asked = 0;
    const ready = await gradeImport(outcome.file, (decisions) => {
      asked += decisions.length;
      return gradeHere(decisions);
    });
    expect(asked).toBe(0);
    expect(ready.stores.decisions).toEqual(original.decisions);
  });

  it('[L.11] a decision its game no longer holds is left out and counted, the rest graded', async () => {
    const original = await sampleStores();
    const file = JSON.parse(fileText(original));
    const gameDecisions = (file.stores.decisions as { gameId: string; actionIndex: number }[])
      .map((d, index) => ({ d, index }))
      .filter(({ d }) => d.gameId === 'g-backup-1');
    // One written for an answer the log does not have (a grade that outran a take-back), and one
    // for a move past the end of the log (taken back, never made again).
    const changed = gameDecisions[1]!.index;
    file.stores.decisions[changed].choice = { type: 'discard', tile: '9z' };
    const past = { ...file.stores.decisions[gameDecisions[0]!.index] };
    past.id = 'g-backup-1:99999';
    past.actionIndex = 99_999;
    file.stores.decisions.push(past);

    const outcome = parseExport(JSON.stringify(file));
    expect(outcome.ok, outcome.ok ? '' : outcome.reason).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.file.leftOut).toBe(2);
    const ready = await gradeImport(outcome.file, gradeHere);
    expect(ready.leftOut).toBe(2);
    expect(ready.stores.decisions).toHaveLength(original.decisions.length - 1);
    const kept = original.decisions.filter((_d, index) => index !== changed);
    expect(ready.stores.decisions).toEqual(kept);
  });

  it('[L.11] a grade that fails, or answers for the wrong number of decisions, rejects', async () => {
    const outcome = parseExport(fileText(await sampleStores()));
    if (!outcome.ok) throw new Error(outcome.reason);
    await expect(
      gradeImport(outcome.file, () => Promise.reject(new Error('the worker went away'))),
    ).rejects.toThrow('the worker went away');
    await expect(gradeImport(outcome.file, () => Promise.resolve([]))).rejects.toThrow(
      /the coach graded 0 of game g-backup-1’s \d+ decisions/,
    );
  });

  it('import replaces: records that were here and are not in the file are gone', async () => {
    const original = await sampleStores();
    await storage.replaceAll(original);
    await storage.replaceAll({ ...emptyStores(), srsCards: original.srsCards.slice(0, 1) });
    const back = await storage.readAll();
    expect(back.games).toEqual([]);
    expect(back.attempts).toEqual([]);
    expect(back.srsCards.map((card) => card.id)).toEqual([original.srsCards[0]!.id]);
  });

  it('a replace that fails part-way changes nothing: one transaction', async () => {
    const original = await sampleStores();
    await storage.replaceAll(original);
    // A record IndexedDB cannot key: the put throws after the clears have been queued.
    const broken = { ...emptyStores(), attempts: [{} as never] };
    await expect(storage.replaceAll(broken)).rejects.toThrow();
    expect((await storage.readAll()).attempts).toHaveLength(original.attempts.length);
  });

  it('the file names the date and holds no key-shaped value', () => {
    expect(exportFileName(new Date(2026, 11, 4, 23, 59).getTime())).toBe(
      'mahjong-trainer-2026-12-04.json',
    );
    const text = fileText(emptyStores());
    expect(JSON.parse(text)).toMatchObject({ format: EXPORT_FORMAT, version: EXPORT_VERSION });
    expect(EXPORT_VERSION).toBe(2);
    expect(text).not.toMatch(/sk-ant-/);
  });

  it('describes what a file holds', () => {
    expect(
      describeCounts({ games: 1, decisions: 3, attempts: 0, srsCards: 2, curatedProgress: 1 }),
    ).toBe('1 game, 0 drill answers, 2 review cards and 1 curated result');
  });
});

describe('import refuses a bad file and says why (AC-S2)', () => {
  const reason = (text: string, size?: number): string => {
    const outcome = parseExport(text, size);
    expect(outcome.ok).toBe(false);
    return outcome.ok ? '' : outcome.reason;
  };

  it('not JSON', () => {
    expect(reason('<html>hello</html>')).toMatch(/not a Mahjong Trainer export.*not JSON/);
  });

  it('JSON from somewhere else', () => {
    expect(reason('{"name":"package","version":"1.0.0"}')).toMatch(/not a Mahjong Trainer export/);
    expect(reason('[1,2,3]')).toMatch(/not a Mahjong Trainer export/);
    expect(reason('null')).toMatch(/not a Mahjong Trainer export/);
  });

  it('a curated drill set, which is ours but not an export', () => {
    expect(reason('{"format":"mahjong-trainer-set","items":[]}')).toMatch(/curated drill set/);
  });

  it('a newer version of the app', () => {
    const file = { ...JSON.parse(fileText(emptyStores())), version: EXPORT_VERSION + 1 };
    expect(reason(JSON.stringify(file))).toMatch(/newer version of the app/);
  });

  it('[L.11] a decision without its verdicts whose game is not in the file', async () => {
    const file = JSON.parse(fileText(await sampleStores()));
    const index = file.stores.decisions.findIndex(
      (d: { gameId: string }) => d.gameId === 'g-backup-1',
    );
    file.stores.games = [];
    expect(reason(JSON.stringify(file))).toMatch(
      new RegExp(
        `damaged at stores\\.decisions\\[${String(index)}\\]\\.verdicts: its game, g-backup-1, is not in the file`,
      ),
    );
  });

  it('[L.11] a version 1 file with a decision that has no verdicts', async () => {
    const file = JSON.parse(fileText(await sampleStores()));
    file.version = 1;
    expect(reason(JSON.stringify(file))).toMatch(/a version 1 file has every decision’s verdicts/);
  });

  it('[L.11] a decision with its verdicts but not its grade', async () => {
    const file = JSON.parse(fileText(await sampleStores()));
    const index = file.stores.decisions.findIndex(
      (d: { verdicts?: unknown }) => d.verdicts !== undefined,
    );
    delete file.stores.decisions[index].verdict;
    expect(reason(JSON.stringify(file))).toMatch(
      new RegExp(
        `damaged at stores\\.decisions\\[${String(index)}\\]\\.verdict: a decision has both its verdicts and its grade, or neither`,
      ),
    );
  });

  it('a damaged record names where', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    file.stores.attempts[3].correct = 'yes';
    expect(reason(JSON.stringify(file))).toMatch(/damaged at stores\.attempts\[3\]\.correct/);
  });

  it('a missing store', () => {
    const file = JSON.parse(fileText(emptyStores()));
    delete file.stores.srsCards;
    expect(reason(JSON.stringify(file))).toMatch(/damaged at stores\.srsCards/);
  });

  it('an impossible position (a fifth copy of a tile)', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    file.stores.srsCards[0].position.hand = '11111m2345p678s9s';
    expect(reason(JSON.stringify(file))).toMatch(
      /damaged at stores\.srsCards\[0\]\.position: .*copies of 1m/,
    );
  });

  it('a defense verdict without its tier table, which Progress reads', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    const defense = file.stores.attempts.findIndex(
      (a: { drillType: string }) => a.drillType === 'defense',
    );
    delete file.stores.attempts[defense].verdict.table;
    expect(reason(JSON.stringify(file))).toMatch(/needs its table/);
  });

  // [S08 review] Records that passed the shape check, then broke a screen that read them.
  it('a defense row that is not a row, which sent Progress back to zero', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    const defense = file.stores.attempts.findIndex(
      (a: { drillType: string }) => a.drillType === 'defense',
    );
    file.stores.attempts[defense].verdict.table.rows = [null];
    expect(reason(JSON.stringify(file))).toMatch(
      new RegExp(
        `damaged at stores\\.attempts\\[${String(defense)}\\]\\.verdict\\.table: a defense`,
      ),
    );
  });

  it('a game verdict without its table, which Review reads', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    const index = file.stores.decisions.findIndex(
      (d: { verdicts: unknown[] }) => d.verdicts.length > 0,
    );
    file.stores.decisions[index].verdicts[0].table = 'none';
    expect(reason(JSON.stringify(file))).toMatch(
      /verdicts\[0\]\.table: a \S+ verdict needs its table/,
    );
  });

  it('a time past what a Date can hold, which broke the study plan', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    file.stores.attempts[0].at = 1e16;
    expect(reason(JSON.stringify(file))).toMatch(/damaged at stores\.attempts\[0\]\.at/);
  });

  it('a card that cannot be asked: a scoring card with no win', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    const card = file.stores.srsCards[0];
    file.stores.srsCards[0] = { ...card, drillType: 'scoring' };
    delete file.stores.srsCards[0].position.win;
    expect(reason(JSON.stringify(file))).toMatch(
      /damaged at stores\.srsCards\[0\]\.position: this scoring card cannot be asked/,
    );
  });

  it('a setting this build does not offer, naming it', () => {
    const file = JSON.parse(fileText(emptyStores()));
    file.settings.tileSet = 'neon';
    expect(reason(JSON.stringify(file))).toMatch(
      /cannot use: settings\.tileSet is "neon", not one of traditional, high-contrast\. Nothing was changed\.$/,
    );
  });

  it('a game whose log does not replay', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    file.stores.games[0].actions.splice(5, 1);
    expect(reason(JSON.stringify(file))).toMatch(
      /damaged at stores\.games\[0\]: The saved game cannot be replayed/,
    );
  });

  it('two records with one id', async () => {
    const stores = await sampleStores();
    const file = JSON.parse(fileText(stores));
    file.stores.srsCards[1].id = file.stores.srsCards[0].id;
    expect(reason(JSON.stringify(file))).toMatch(/two srsCards records share the id/);
  });

  it('far too large, refused by its size before it is read', () => {
    expect(reason('', MAX_IMPORT_BYTES + 1)).toMatch(/too large to be an export/);
  });

  it('settings from an older build pass, and are migrated when applied', () => {
    const file = JSON.parse(fileText(emptyStores()));
    file.settings = { theme: 'classic-green', tileSet: 'high-contrast' };
    const outcome = parseExport(JSON.stringify(file));
    expect(outcome.ok).toBe(true);
  });
});
