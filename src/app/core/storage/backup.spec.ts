import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '@core/settings/settings.service';
import type { Settings } from '@core/settings/settings.service';

import { playCareless } from '@features/game/table/testkit';
import { progressFixture } from '@features/progress/progress.fixture';

import { EXPORT_FORMAT, buildExport, describeCounts, exportFileName } from './backup';
import { MAX_IMPORT_BYTES, parseExport } from './backup-import';
import type { GameRecord } from './schema';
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
    decisions: fixture.decisions,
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
    await storage.replaceAll(outcome.file.stores);

    const back = await storage.readAll();
    const byId = <T extends { id: string }>(records: T[]): T[] =>
      [...records].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(back.games)).toEqual(byId(original.games));
    expect(byId(back.decisions)).toEqual(byId(original.decisions));
    expect(byId(back.attempts)).toEqual(byId(original.attempts));
    expect(byId(back.srsCards)).toEqual(byId(original.srsCards));
    expect(back.curatedProgress).toEqual(original.curatedProgress);
    expect(outcome.file.settings).toEqual(SETTINGS);
    expect(outcome.file.counts).toEqual({
      games: 1,
      decisions: 12,
      attempts: 277,
      srsCards: 8,
      curatedProgress: 1,
    });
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
    expect(JSON.parse(text)).toMatchObject({ format: EXPORT_FORMAT, version: 1 });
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
    const file = { ...JSON.parse(fileText(emptyStores())), version: 2 };
    expect(reason(JSON.stringify(file))).toMatch(/newer version of the app/);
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
