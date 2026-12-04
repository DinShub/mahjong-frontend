/**
 * **[L.11]** Writing an export (`SPEC.md` §5.4, A30, A33). The file's shape and the helpers both
 * sides share are `backup.ts`; this part reads the games' logs, so it carries the engine's
 * `toWireAction` and is loaded only when *Export* is pressed, as `backup-import.ts` is when a file
 * is picked.
 *
 * **Version 2 leaves out what Import can work out again.** A game decision is stored with every
 * verdict the coach gave it and each verdict's table: 98% of a version 1 file. Those follow from the
 * game's log, which the file holds, so a decision **that its game's log holds** is written without
 * `verdicts` and `verdict`, and Import grades it again from its game, in the coach worker
 * (`checkGames`). One tonpuusen is about 27 KB instead of 490 KB. Every other decision keeps its
 * verdicts, as in version 1: one whose game is not in the file (nothing could rebuild them), and one
 * its game's log no longer holds (**[S09 review]** a grade that outran a take-back; Import would
 * have had to drop it, where A30 says nothing is dropped).
 */

import type { Action } from '@contracts/actions';

import { toWireAction } from '@engine/index';

import type { Settings } from '@core/settings/settings.service';

import { EXPORT_FORMAT, EXPORT_VERSION } from './backup';
import type { ExportFile, ExportedDecision } from './backup';
import { DB_VERSION } from './schema';
import type { DecisionRecord, GameRecord } from './schema';
import type { DataStores } from './storage.service';

/**
 * The learner's answer that a game's log holds at `actionIndex`, exactly as `replayGame`'s decision
 * there has it (`chosen`), or `undefined` where the log has no human decision. No replay is needed:
 * `replayGame` records a decision at every logged action of the human's seat that is not a draw,
 * and its answer is that action in wire form.
 */
export function loggedChoice(
  game: Pick<GameRecord, 'actions' | 'humanSeat'>,
  actionIndex: number,
): Action | undefined {
  const entry = game.actions[actionIndex];
  if (entry === undefined || entry.seat !== game.humanSeat || entry.action.type === 'draw') {
    return undefined;
  }
  return toWireAction(entry.action);
}

/** `value` as JSON with every object's keys sorted, so two answers compare by content alone. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : inner,
  );
}

/** Whether two answers are the same, whatever order their keys were written in. */
export function sameAnswer(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/** Whether `decision` is one its game's log holds, with the same answer. */
export function heldByLog(
  decision: Pick<DecisionRecord, 'actionIndex' | 'choice'>,
  game: Pick<GameRecord, 'actions' | 'humanSeat'>,
): boolean {
  const answer = loggedChoice(game, decision.actionIndex);
  return answer !== undefined && sameAnswer(answer, decision.choice);
}

/** A decision as the file writes it: its verdicts left out when its game's log holds it. */
export function exportedDecision(
  decision: DecisionRecord,
  games: ReadonlyMap<string, GameRecord>,
): DecisionRecord | ExportedDecision {
  const game = games.get(decision.gameId);
  if (game === undefined || !heldByLog(decision, game)) return decision;
  const rest: Partial<DecisionRecord> = { ...decision };
  delete rest.verdicts;
  delete rest.verdict;
  return rest as ExportedDecision;
}

export function buildExport(stores: DataStores, settings: Settings, now: number): ExportFile {
  const games = new Map(stores.games.map((game) => [game.id, game]));
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    app: { dbVersion: DB_VERSION, settingsVersion: settings.schemaVersion },
    settings,
    stores: {
      ...stores,
      decisions: stores.decisions.map((decision) => exportedDecision(decision, games)),
    },
  };
}
