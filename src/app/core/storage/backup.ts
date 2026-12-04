/**
 * **[M6.2]** The export file (`SPEC.md` §5.4, A20; AC-S1, AC-C5).
 *
 * One JSON file, `{ format: "mahjong-trainer-export", version, exportedAt, app, settings, stores }`:
 * every record of the five data stores, and the settings object. Reading it back is
 * `backup-import.ts`, loaded only when a file is picked: it carries zod and the engine.
 *
 * **The Claude key is never in it.** The key lives in `ClaudeKeyService` (`sessionStorage`, or
 * `localStorage` with *Remember*), never in `Settings` or IndexedDB — the only two things read here
 * (A18). `e2e/claude.spec.ts` checks the downloaded file itself, with a key remembered.
 *
 * `meta` is not exported: it is about this browser (the persistence answer), not about practice.
 *
 * **[L.11] Version 2 leaves out what Import can work out again.** A game decision is stored with
 * every verdict the coach gave it and each verdict's table — 98% of a version 1 file. Those are a
 * pure function of the game's log, which the file holds, so a decision whose game is in the file
 * is written without `verdicts` and `verdict`, and Import grades it again from its game
 * (`gradeImport`, in the coach worker). One tonpuusen is about 27 KB instead of 490 KB. A decision
 * whose game is not in the file keeps its verdicts: nothing else could rebuild them.
 */

import type { Settings } from '@core/settings/settings.service';

import { DB_VERSION } from './schema';
import type { DecisionRecord } from './schema';
import type { DataStores } from './storage.service';

export const EXPORT_FORMAT = 'mahjong-trainer-export';

/**
 * The file's own version. Raised only when its shape changes; a reader takes this one and older.
 * **[L.11]** 2: a decision whose game is in the file has no `verdicts` or `verdict`.
 */
export const EXPORT_VERSION = 2;

/**
 * The largest file Import reads. **[S08]** Not "a few MB": a version 1 file stores every human
 * decision with every verdict and its table, about 8 KB, so one tonpuusen is about 0.5 MB and a
 * hanchan about 1.2 MB (measured in the S08 review). 256 MiB holds about 500 tonpuusen and stays
 * under what one JSON string in a browser can hold (V8: 2^29 characters). An export larger than
 * this says so when it is written ({@link tooLargeToImport}), rather than failing on the day it is
 * needed. **[L.11]** Version 2 files are about 18 times smaller (about 27 KB a tonpuusen), so the
 * same ceiling holds about 9,000 games; it stays where it is for the version 1 files still around.
 */
export const MAX_IMPORT_BYTES = 256 * 1024 * 1024;

/** **[L.11]** A decision as a version 2 file writes it when its game is in the file. */
export type ExportedDecision = Omit<DecisionRecord, 'verdicts' | 'verdict'>;

/** The five stores as the file holds them: some decisions without their verdicts. */
export interface ExportStores extends Omit<DataStores, 'decisions'> {
  decisions: (DecisionRecord | ExportedDecision)[];
}

/** Whether a decision in a file came with its verdicts or must be graded again on import. */
export function hasVerdicts(
  decision: DecisionRecord | ExportedDecision,
): decision is DecisionRecord {
  return 'verdicts' in decision;
}

/** A decision as the file writes it: its verdicts left out when its game is in the file. */
export function exportedDecision(
  decision: DecisionRecord,
  gameIds: ReadonlySet<string>,
): DecisionRecord | ExportedDecision {
  if (!gameIds.has(decision.gameId)) return decision;
  const rest: Partial<DecisionRecord> = { ...decision };
  delete rest.verdicts;
  delete rest.verdict;
  return rest as ExportedDecision;
}

/** Whether a file of `bytes` is more than Import will read back. */
export function tooLargeToImport(bytes: number): boolean {
  return bytes > MAX_IMPORT_BYTES;
}

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  /** ISO 8601. */
  exportedAt: string;
  /** What wrote it: the database and settings versions, for a later reader to migrate from. */
  app: { dbVersion: number; settingsVersion: number };
  settings: Settings;
  stores: ExportStores;
}

export function buildExport(stores: DataStores, settings: Settings, now: number): ExportFile {
  const gameIds = new Set(stores.games.map((game) => game.id));
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    app: { dbVersion: DB_VERSION, settingsVersion: settings.schemaVersion },
    settings,
    stores: {
      ...stores,
      decisions: stores.decisions.map((decision) => exportedDecision(decision, gameIds)),
    },
  };
}

/** `mahjong-trainer-2026-12-04.json`, by the local date. */
export function exportFileName(now: number): string {
  const date = new Date(now);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `mahjong-trainer-${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

/** How much of each kind a file holds, for the confirmation and the result. */
export interface ExportCounts {
  games: number;
  decisions: number;
  attempts: number;
  srsCards: number;
  curatedProgress: number;
}

export function countsOf(stores: DataStores): ExportCounts {
  return {
    games: stores.games.length,
    decisions: stores.decisions.length,
    attempts: stores.attempts.length,
    srsCards: stores.srsCards.length,
    curatedProgress: stores.curatedProgress.length,
  };
}

/** "3 games, 120 drill answers, 14 cards and 5 curated results", for a person to read. */
export function describeCounts(counts: ExportCounts): string {
  const n = (count: number, one: string, many: string): string =>
    `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
  const parts = [
    n(counts.games, 'game', 'games'),
    n(counts.attempts, 'drill answer', 'drill answers'),
    n(counts.srsCards, 'review card', 'review cards'),
    n(counts.curatedProgress, 'curated result', 'curated results'),
  ];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!}`;
}
