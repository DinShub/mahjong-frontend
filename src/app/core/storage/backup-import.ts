/**
 * **[M6.2]** Reading an export back (`SPEC.md` §5.4, A20; AC-S1, AC-S2).
 *
 * A lazy chunk: the Settings screen imports it only when a file is picked, because it carries zod
 * and the engine. {@link parseExport} decides whether a file can replace this browser's data, and
 * says why not if it cannot. It changes nothing itself: the caller replaces the data only after the
 * learner confirms, from the {@link ParsedExport} this returns.
 *
 * "Valid" means the app can use every record afterwards, not only that the JSON has the right keys:
 * - the structure of every record, with zod (positions with the curated sets' strict schema, and
 *   the physics check `positionProblems` on top — no fifth copy of a tile);
 * - every game's action log replays through the engine (`replayGame`), since a game that does not
 *   replay can be neither resumed nor reviewed;
 * - ids are unique per store, as IndexedDB keys will be.
 *
 * A file from a newer version of the app is refused rather than guessed at.
 *
 * **[L.11] Two steps.** {@link parseExport} checks the file, synchronously. A version 2 file
 * leaves out the verdicts of every decision whose game it holds (`backup.ts`), so
 * {@link gradeImport} then grades those again from their games, in the coach worker, one game at a
 * time, before the learner is asked. A version 1 file has every verdict, and passes through it
 * unchanged. A decision that no longer matches its game's log (a grade written after a take-back
 * had cut it) cannot be graded again: it is left out and counted, and Review grades that move
 * afresh, as it would have anyway.
 */

import type { BotLevel } from '@contracts/actions';

import type { Decision } from '@coach/decisions.js';
import { DRILL_SOURCES, DRILL_TYPES } from '@coach/drill.js';
import type { DrillQuestion } from '@coach/drill.js';
import { questionProblems } from '@coach/drill-grade.js';
import { positionSchema } from '@coach/curated.js';
import { positionProblems } from '@coach/position.js';
import type { Position } from '@coach/position.js';
import type { Grade, Verdict, VerdictKind } from '@coach/verdict.js';
import { z } from '@coach/zod.js';

import { SETTING_CHOICES, settingProblem } from '@core/settings/settings.service';

import { replayGame } from '@features/game/table/game-log';
import type { GameLog } from '@features/game/table/game-log';

import { EXPORT_FORMAT, EXPORT_VERSION, MAX_IMPORT_BYTES, countsOf, hasVerdicts } from './backup';
import type { ExportCounts, ExportFile, ExportStores, ExportedDecision } from './backup';
import type { CoachMode, DecisionRecord, GameRecord } from './schema';
import type { DataStores } from './storage.service';

export { MAX_IMPORT_BYTES };
/** Per store. */
const MAX_RECORDS = 200_000;

// Exhaustive by construction: a new kind or grade fails to compile here until it is listed.
const KINDS: Record<VerdictKind, true> = {
  efficiency: true,
  waits: true,
  scoring: true,
  defense: true,
  'missed-win': true,
  'yakuless-call': true,
  'yakuless-dama': true,
  'riichi-note': true,
  'dominated-discard': true,
};
const GRADES: Record<Grade, true> = {
  best: true,
  good: true,
  inaccuracy: true,
  mistake: true,
  correct: true,
  wrong: true,
  note: true,
};

const id = z.string().min(1).max(500);
/** Milliseconds since the epoch, within what a `Date` can hold (a later one broke the study plan). */
const time = z.number().finite().nonnegative().max(8.64e15);
const count = z.number().int().nonnegative();
const seat = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const drillType = z.enum(DRILL_TYPES);

const row = z.looseObject({ tile: z.string() });
const tieredRow = z.looseObject({ tile: z.string(), tier: z.number().int() });
const damaTable = z.looseObject({
  waits: z.array(z.looseObject({ tile: z.string(), left: z.number() })),
  yaku: z.array(z.string()),
});

/**
 * Each kind's table, as far as anything reads a stored one: the coach bubble and its voice in
 * Review, and Progress (`study.ts → chosenTier`). Exhaustive, like {@link KINDS}. **[S08 review]**
 * Every kind, and the rows themselves: `rows: [null]` passed an "is an array" check and sent
 * Progress back to "starts from zero".
 */
const TABLES: Record<VerdictKind, z.ZodType> = {
  efficiency: z.array(row),
  waits: z.looseObject({ tenpai: z.boolean(), waits: z.array(row) }),
  scoring: z.looseObject({ han: z.number(), fu: z.number(), payments: z.looseObject({}) }),
  defense: z.looseObject({ rows: z.array(tieredRow) }),
  'missed-win': z.looseObject({ tile: z.string(), by: z.enum(['tsumo', 'ron']) }),
  'yakuless-call': z.looseObject({
    hand: z.string(),
    melds: z.string(),
    checked: z.array(z.string()),
    wasClosed: z.boolean(),
  }),
  'yakuless-dama': damaTable,
  'riichi-note': damaTable,
  'dominated-discard': z.array(tieredRow),
};

/** A verdict, as far as the screens that read stored verdicts rely on it. */
const verdict = z
  .looseObject({
    kind: z.enum(Object.keys(KINDS) as [VerdictKind, ...VerdictKind[]]),
    grade: z.enum(Object.keys(GRADES) as [Grade, ...Grade[]]),
    basis: z.enum(['exact', 'heuristic']),
    reasons: z.array(z.string()),
    // Optional here so a missing table is refused below, with words a person can act on.
    table: z.unknown().optional(),
  })
  .superRefine((value, context) => {
    if (!TABLES[value.kind].safeParse(value.table).success) {
      context.addIssue({
        code: 'custom',
        path: ['table'],
        message: `a ${value.kind} verdict needs its table`,
      });
    }
  });

/** A position: the strict shape, then the physics. */
const position = positionSchema.superRefine((value, context) => {
  const problem = positionProblems(value as Position)[0];
  if (problem !== undefined) context.addIssue({ code: 'custom', message: problem });
});

const game = z.looseObject({
  id,
  seed: z.string().min(1).max(200),
  config: z.looseObject({
    length: z.enum(['one-hand', 'tonpuusen', 'hanchan']),
    botLevel: z.enum(Object.keys(SETTING_CHOICES.botLevel) as [BotLevel, ...BotLevel[]]),
    coachMode: z.enum(Object.keys(SETTING_CHOICES.coachMode) as [CoachMode, ...CoachMode[]]),
    fastBots: z.boolean(),
  }),
  humanSeat: seat,
  status: z.enum(['in_progress', 'finished', 'abandoned']),
  createdAt: time,
  updatedAt: time,
  finishedAt: time.optional(),
  actions: z.array(z.looseObject({ seat, action: z.looseObject({ type: z.string() }) })).max(5_000),
  takebacks: count,
  result: z
    .looseObject({ placements: z.array(z.looseObject({ seat, place: z.number().int() })) })
    .optional(),
});

/**
 * **[L.11]** `verdicts` and `verdict` together, or (version 2, for a decision whose game is in the
 * file) neither: then Import grades the decision again from its game.
 */
const decision = z
  .looseObject({
    id,
    gameId: id,
    actionIndex: count,
    kind: z.string().min(1),
    choice: z.looseObject({ type: z.string() }),
    verdicts: z.array(verdict).max(10).optional(),
    verdict: verdict.nullable().optional(),
    cardId: id.optional(),
    at: time,
  })
  .superRefine((value, context) => {
    if ((value.verdicts === undefined) !== (value.verdict === undefined)) {
      context.addIssue({
        code: 'custom',
        path: [value.verdicts === undefined ? 'verdicts' : 'verdict'],
        message: 'a decision has both its verdicts and its grade, or neither',
      });
    }
  });

const attempt = z.looseObject({
  id,
  drillType,
  source: z.enum(DRILL_SOURCES),
  problemId: id,
  position,
  answer: z.looseObject({ type: drillType }),
  verdict,
  correct: z.boolean(),
  at: time,
});

const card = z
  .looseObject({
    id,
    drillType,
    position,
    origin: z.discriminatedUnion('kind', [
      z.looseObject({ kind: z.literal('drill'), problemId: id, source: z.enum(DRILL_SOURCES) }),
      z.looseObject({ kind: z.literal('curated'), setId: id, itemId: id }),
      z.looseObject({ kind: z.literal('game'), gameId: id, actionIndex: count }),
    ]),
    box: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
    dueAt: time,
    createdAt: time,
    mastered: z.boolean(),
    history: z
      .array(z.looseObject({ at: time, correct: z.boolean(), box: z.number().int().min(1).max(5) }))
      .max(1_000),
  })
  .superRefine((value, context) => {
    // [S08] A card is asked again, so it must be askable: its drill type's analyzer runs on its
    // position (the check every curated item passes). An efficiency card on a 13-tile hand passed the
    // shape check and stopped every review session that drew it.
    const problem = questionProblems({
      type: value.drillType,
      position: value.position as Position,
    } as DrillQuestion)[0];
    if (problem !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['position'],
        message: `this ${value.drillType} card cannot be asked (${problem})`,
      });
    }
  });

const curated = z.looseObject({
  setId: id,
  itemId: id,
  best: z.looseObject({ correct: z.boolean(), at: time }),
});

const file = z.looseObject({
  format: z.literal(EXPORT_FORMAT),
  version: z.number().int().min(1),
  exportedAt: z.string().min(1),
  settings: z.record(z.string(), z.unknown()),
  stores: z.strictObject({
    games: z.array(game).max(MAX_RECORDS),
    decisions: z.array(decision).max(MAX_RECORDS),
    attempts: z.array(attempt).max(MAX_RECORDS),
    srsCards: z.array(card).max(MAX_RECORDS),
    curatedProgress: z.array(curated).max(MAX_RECORDS),
  }),
});

export type ParseOutcome = { ok: true; file: CheckedExport } | { ok: false; reason: string };

/**
 * A file that passed every check. Its decisions may still need their verdicts: {@link gradeImport}
 * turns it into a {@link ParsedExport}.
 */
export interface CheckedExport {
  exportedAt: string;
  /** The stored settings object, as the file had it; `SettingsService.replace` migrates it. */
  settings: Record<string, unknown>;
  /** As the file had them, less the decisions in {@link leftOut}. */
  stores: ExportStores;
  /** **[L.11]** Decisions that no longer match their game's log, so cannot be graded again. */
  leftOut: number;
}

/** A file ready to replace this browser's data: every record as it will be stored. */
export interface ParsedExport {
  exportedAt: string;
  settings: Record<string, unknown>;
  stores: DataStores;
  counts: ExportCounts;
  leftOut: number;
}

/** **[L.11]** One game's decisions in, their verdicts out, in order: the coach worker's `gameVerdicts`. */
export type GradeDecisions = (decisions: Decision[]) => Promise<Verdict[][]>;

/** The game a replayed log came from, as `replayGame` wants it. */
function replay(record: GameRecord): GameLog {
  return replayGame({
    gameId: record.id,
    seed: record.seed,
    length: record.config.length,
    humanSeat: record.humanSeat,
    botLevel: record.config.botLevel,
    actions: record.actions,
  });
}

/** The same answer, compared as Review compares a stored record with its log (`decisionsOf`). */
const sameChoice = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** `stores.games[3].seed` from a zod path. */
function pathOf(path: readonly PropertyKey[]): string {
  return path
    .map((part, index) =>
      typeof part === 'number' ? `[${String(part)}]` : `${index === 0 ? '' : '.'}${String(part)}`,
    )
    .join('');
}

const NOT_AN_EXPORT = 'This file is not a Mahjong Trainer export, so nothing was changed.';

/**
 * Read an export, or say exactly why it cannot be used. `byteLength` is the file's size, checked
 * before anything is parsed.
 */
export function parseExport(text: string, byteLength = text.length): ParseOutcome {
  if (byteLength > MAX_IMPORT_BYTES) {
    return {
      ok: false,
      reason: `This file is ${String(Math.round(byteLength / 1_048_576))} MB, too large to be an export, so nothing was changed.`,
    };
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: `${NOT_AN_EXPORT} (It is not JSON.)` };
  }

  const head = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>;
  if (head['format'] !== EXPORT_FORMAT) {
    const hint =
      head['format'] === 'mahjong-trainer-set'
        ? ' (It is a curated drill set.)'
        : ' (It has no "format": "mahjong-trainer-export" field.)';
    return { ok: false, reason: `${NOT_AN_EXPORT}${hint}` };
  }
  if (typeof head['version'] === 'number' && head['version'] > EXPORT_VERSION) {
    return {
      ok: false,
      reason: `This export was made by a newer version of the app (file version ${String(head['version'])}; this one reads up to ${String(EXPORT_VERSION)}), so nothing was changed. Reload the page to get the newest version.`,
    };
  }

  const parsed = file.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return {
      ok: false,
      reason: `This export is damaged at ${pathOf(issue.path) || 'the top level'}: ${issue.message}. Nothing was changed.`,
    };
  }
  const { stores } = parsed.data as unknown as ExportFile;
  const version = parsed.data.version;

  // [S08, A30] Every setting must be one this build can use: a tile set it does not draw reached
  // every tile and broke the board. A retired Claude model is the one exception — it falls back to
  // the default, as a stored one does (A19) — so models can retire without old exports failing.
  for (const [key, value] of Object.entries(parsed.data.settings)) {
    if (key === 'claudeModel') continue;
    const problem = settingProblem(key, value);
    if (problem !== null) {
      const shown = JSON.stringify(value)?.slice(0, 40) ?? String(value);
      return {
        ok: false,
        reason: `This export has a setting this version of the app cannot use: settings.${key} is ${shown}, ${problem}. Nothing was changed.`,
      };
    }
  }

  // Unique ids per store: two records with one key would silently become one.
  const keyed: [keyof DataStores, (record: never) => string][] = [
    ['games', (r: { id: string }) => r.id],
    ['decisions', (r: { id: string }) => r.id],
    ['attempts', (r: { id: string }) => r.id],
    ['srsCards', (r: { id: string }) => r.id],
    ['curatedProgress', (r: { setId: string; itemId: string }) => `${r.setId}\u0000${r.itemId}`],
  ];
  for (const [store, key] of keyed) {
    const seen = new Set<string>();
    for (const record of stores[store] as never[]) {
      const k = key(record);
      if (seen.has(k)) {
        return {
          ok: false,
          reason: `This export is damaged: two ${store} records share the id ${k.replace('\u0000', ' / ')}. Nothing was changed.`,
        };
      }
      seen.add(k);
    }
  }

  // [L.11] A decision without its verdicts is graded again from its game, so its game must be in
  // the file; and only a version 2 file leaves verdicts out.
  const gameIds = new Set(stores.games.map((record) => record.id));
  for (const [index, record] of stores.decisions.entries()) {
    if (hasVerdicts(record)) continue;
    const problem =
      version < 2
        ? 'a version 1 file has every decision’s verdicts'
        : gameIds.has(record.gameId)
          ? null
          : `its game, ${record.gameId}, is not in the file, so it cannot be graded again`;
    if (problem !== null) {
      return {
        ok: false,
        reason: `This export is damaged at stores.decisions[${String(index)}].verdicts: ${problem}. Nothing was changed.`,
      };
    }
  }
  const ungraded = new Map<string, ExportedDecision[]>();
  for (const record of stores.decisions) {
    if (hasVerdicts(record)) continue;
    const list = ungraded.get(record.gameId) ?? [];
    list.push(record);
    ungraded.set(record.gameId, list);
  }

  // Every game replays, and each decision to grade again is one its log holds.
  const stale = new Set<ExportedDecision>();
  for (const [index, record] of stores.games.entries()) {
    let log: GameLog;
    try {
      log = replay(record);
    } catch (error) {
      return {
        ok: false,
        reason: `This export is damaged at stores.games[${String(index)}]: ${error instanceof Error ? error.message : String(error)} Nothing was changed.`,
      };
    }
    const toGrade = ungraded.get(record.id);
    if (toGrade === undefined) continue;
    const chosen = new Map(log.decisions.map((entry) => [entry.actionIndex, entry.chosen]));
    for (const stub of toGrade) {
      const answer = chosen.get(stub.actionIndex);
      if (answer === undefined || !sameChoice(answer, stub.choice)) stale.add(stub);
    }
  }

  const kept: ExportStores = {
    ...stores,
    decisions: stores.decisions.filter((record) => hasVerdicts(record) || !stale.has(record)),
  };
  return {
    ok: true,
    file: {
      exportedAt: parsed.data.exportedAt,
      settings: parsed.data.settings,
      stores: kept,
      leftOut: stale.size,
    },
  };
}

/**
 * **[L.11]** Give every decision of a checked file its verdicts: those the file left out are
 * graded again from their games by `grade`, one game at a time (`onProgress` after each), each
 * decision exactly as the game graded it when it was played. A file with every verdict passes
 * through unchanged. Rejects if a grade fails; nothing has been changed by then.
 */
export async function gradeImport(
  file: CheckedExport,
  grade: GradeDecisions,
  onProgress: (gamesDone: number, gamesToGrade: number) => void = () => undefined,
): Promise<ParsedExport> {
  const byGame = new Map<string, ExportedDecision[]>();
  for (const record of file.stores.decisions) {
    if (hasVerdicts(record)) continue;
    const list = byGame.get(record.gameId) ?? [];
    list.push(record);
    byGame.set(record.gameId, list);
  }

  const graded = new Map<ExportedDecision, DecisionRecord>();
  const games = file.stores.games.filter((record) => byGame.has(record.id));
  for (const [done, record] of games.entries()) {
    onProgress(done, games.length);
    const stubs = byGame.get(record.id)!;
    const asked = new Map(replay(record).decisions.map((entry) => [entry.actionIndex, entry]));
    const decisions: Decision[] = stubs.map((stub) => {
      const entry = asked.get(stub.actionIndex)!;
      return { view: entry.view, options: entry.options, chosen: entry.chosen };
    });
    const verdicts = await grade(decisions);
    if (verdicts.length !== stubs.length) {
      throw new Error(
        `the coach graded ${String(verdicts.length)} of game ${record.id}’s ${String(stubs.length)} decisions`,
      );
    }
    for (const [index, stub] of stubs.entries()) {
      const list = verdicts[index]!;
      graded.set(stub, { ...stub, verdicts: list, verdict: list[0] ?? null });
    }
  }
  if (games.length > 0) onProgress(games.length, games.length);

  const stores: DataStores = {
    ...file.stores,
    decisions: file.stores.decisions.map((record) =>
      hasVerdicts(record) ? record : graded.get(record)!,
    ),
  };
  return {
    exportedAt: file.exportedAt,
    settings: file.settings,
    stores,
    counts: countsOf(stores),
    leftOut: file.leftOut,
  };
}
