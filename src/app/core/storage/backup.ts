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
 */

import type { Settings } from '@core/settings/settings.service';

import { DB_VERSION } from './schema';
import type { DataStores } from './storage.service';

export const EXPORT_FORMAT = 'mahjong-trainer-export';

/** The file's own version. Raised only when its shape changes; a reader takes this one and older. */
export const EXPORT_VERSION = 1;

/**
 * The largest file Import reads. **[S08]** Not "a few MB": every human decision in a game is stored
 * with every verdict and its table, about 8 KB, so one tonpuusen is about 0.5 MB and a hanchan
 * about 1.2 MB (measured in the S08 review). 256 MiB holds about 500 tonpuusen and stays under what
 * one JSON string in a browser can hold (V8: 2^29 characters). An export larger than this says so
 * when it is written ({@link tooLargeToImport}), rather than failing on the day it is needed. A
 * smaller export format is backlog item L.11.
 */
export const MAX_IMPORT_BYTES = 256 * 1024 * 1024;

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
  stores: DataStores;
}

export function buildExport(stores: DataStores, settings: Settings, now: number): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    app: { dbVersion: DB_VERSION, settingsVersion: settings.schemaVersion },
    settings,
    stores,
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
