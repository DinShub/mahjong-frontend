/**
 * Curated drill sets: themed positions written by hand (`SPEC.md` §7.2, A6c, `TASKS.md` M3.9).
 *
 * A set is a JSON file in `src/content/sets/`. Each item is a `Position`, a question type, a short
 * title and an optional teaching note. **There is no answer field**, and the schema is strict, so
 * a file that tries to carry one does not load: the engine computes every answer, so a curated
 * item cannot hold a wrong one. `test/content/curated-sets.test.ts` loads every file and requires
 * an engine verdict for every item (AC-D6).
 */

import { z } from './zod.js';

import { isTileStr } from '@contracts/tiles.js';

import { DRILL_TYPES } from './drill.js';
import type { DrillQuestion, DrillType } from './drill.js';
import { questionProblems } from './drill-grade.js';
import { POSITION_VERSION, positionProblems } from './position.js';
import type { Position } from './position.js';

export const CURATED_FORMAT = 'mahjong-trainer-set';

const tile = z.string().refine((value) => isTileStr(value), { message: 'not a tile' });
const seat = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lower-case words joined by hyphens');

const positionSeat = z.strictObject({
  melds: z.string(),
  pond: z.string(),
  riichi: z.boolean(),
  ippatsu: z.boolean(),
  score: z.number().int(),
});

const winSpec = z.strictObject({
  tile,
  tsumo: z.boolean(),
  riichi: z.enum(['none', 'riichi', 'double']),
  ippatsu: z.boolean().optional(),
  haitei: z.boolean().optional(),
  houtei: z.boolean().optional(),
  rinshan: z.boolean().optional(),
  chankan: z.boolean().optional(),
  tenhou: z.boolean().optional(),
  chiihou: z.boolean().optional(),
  uraIndicators: z.array(tile),
});

const position = z.strictObject({
  v: z.literal(POSITION_VERSION),
  round: seat,
  kyoku: z.number().int().min(1).max(4),
  honba: z.number().int().min(0),
  riichiSticks: z.number().int().min(0),
  dealer: seat,
  seat,
  hand: z.string(),
  drawn: tile.nullable(),
  doraIndicators: z.array(tile).min(1).max(5),
  wallRemaining: z.number().int().min(0).max(70),
  seats: z.tuple([positionSeat, positionSeat, positionSeat, positionSeat]),
  win: winSpec.optional(),
});

/** **[M6.2]** The same check for a position read from an imported file (`backup-import.ts`). */
export const positionSchema = position;

const item = z.strictObject({
  id: slug,
  type: z.enum(DRILL_TYPES),
  title: z.string().min(1),
  /** Shown with the question: what to look at, never the answer. */
  note: z.string().min(1).optional(),
  position,
});

const set = z.strictObject({
  format: z.literal(CURATED_FORMAT),
  version: z.literal(1),
  id: slug,
  title: z.string().min(1),
  description: z.string().min(1),
  items: z.array(item).min(1),
});

export interface CuratedItem {
  id: string;
  type: DrillType;
  title: string;
  note?: string;
  position: Position;
}

export interface CuratedSet {
  id: string;
  title: string;
  description: string;
  items: CuratedItem[];
}

/** A set file that does not load, with every reason. */
export class CuratedSetError extends Error {
  override readonly name = 'CuratedSetError';

  constructor(
    readonly setId: string,
    readonly problems: string[],
  ) {
    super(`Curated set ${setId}: ${problems.join('; ')}`);
  }
}

/** What a question of each type needs of its position, beyond being a legal position. */
function shapeProblems(type: DrillType, position: Position): string[] {
  const holding = position.drawn !== null;
  switch (type) {
    case 'efficiency':
    case 'defense': {
      const out = holding
        ? []
        : [`a ${type} question is a hand about to discard: give it a drawn tile`];
      if (position.win !== undefined) out.push(`a ${type} question has no win`);
      if (type === 'defense' && !position.seats.some((s, i) => i !== position.seat && s.riichi)) {
        out.push('a defense question needs an opponent in riichi');
      }
      return out;
    }
    case 'waits':
      return holding || position.win !== undefined
        ? ['a waits question is a hand between turns: no drawn tile, no win']
        : [];
    case 'scoring':
      return position.win === undefined || holding
        ? ['a scoring question is the hand before the win, with its win and no drawn tile']
        : [];
  }
}

/**
 * Read one set file: the strict schema, then every position's own checks, then each question's
 * shape. Throws a {@link CuratedSetError} naming every problem found.
 */
export function parseCuratedSet(raw: unknown): CuratedSet {
  const parsed = set.safeParse(raw);
  const id =
    typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string'
      ? (raw as { id: string }).id
      : '(no id)';
  if (!parsed.success) {
    throw new CuratedSetError(
      id,
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of parsed.data.items) {
    if (seen.has(entry.id)) problems.push(`${entry.id}: the id repeats`);
    seen.add(entry.id);
    const pos = entry.position as Position;
    for (const problem of [...positionProblems(pos), ...shapeProblems(entry.type, pos)]) {
      problems.push(`${entry.id}: ${problem}`);
    }
  }
  if (problems.length > 0) throw new CuratedSetError(parsed.data.id, problems);
  return {
    id: parsed.data.id,
    title: parsed.data.title,
    description: parsed.data.description,
    items: parsed.data.items.map((entry) => ({
      id: entry.id,
      type: entry.type,
      title: entry.title,
      ...(entry.note === undefined ? {} : { note: entry.note }),
      position: entry.position as Position,
    })),
  };
}

/** The question an item asks. */
export function curatedQuestion(entry: CuratedItem): DrillQuestion {
  return { type: entry.type, position: entry.position };
}

/** Items whose question the engine cannot answer, with why (AC-D6 requires none). */
export function curatedVerdictProblems(curated: CuratedSet): string[] {
  return curated.items.flatMap((entry) =>
    questionProblems(curatedQuestion(entry)).map((problem) => `${entry.id}: ${problem}`),
  );
}
