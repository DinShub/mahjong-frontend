/**
 * Mochi's voice: the coach's one warm line over the exact template (`SPEC.md` A22, §10.6).
 *
 * Every verdict the learner sees has three layers: the grade in words on a tag, this voice line,
 * and *In numbers* — the §6.6 template, unchanged. The voice line is short and on the learner's
 * side, and it is still exact: it is built from the verdict's own fields and nothing else, one
 * line per verdict kind and grade, so it can never claim a tile, a number or a judgement the
 * verdict does not carry. It never overstates (no "great" for a `good`), never scolds, and uses
 * no emoji. `voice.spec.ts` holds each of those, kind by kind.
 *
 * {@link voiceDetail} is the optional plain sentence between the line and the template ("After 1p,
 * 6 tiles help you. After 7m, 10 do."): it may restate the verdict's numbers, and only those.
 */

import { isRedTileStr, tileStrToKind } from '@contracts/tiles.js';
import type { TileStr } from '@contracts/tiles.js';

import { TIER_NAMES } from './defense.js';
import { shantenName } from './efficiency.js';
import type {
  DefenseVerdict,
  DominatedDiscardVerdict,
  EfficiencyRow,
  EfficiencyVerdict,
  Grade,
  ScoringPayments,
  ScoringVerdict,
  Verdict,
  WaitsVerdict,
} from './verdict.js';

/** The grade in words, for the tag: `Inaccuracy`, beside `exact` or `heuristic` (§10.2). */
export const GRADE_WORDS: Readonly<Record<Grade, string>> = {
  best: 'Best',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  correct: 'Correct',
  wrong: 'Not quite',
  note: 'Note',
};

/** Grades the coach marks as a slip: berry on the tag. The rest are jade, or plain for a note. */
export function gradeTone(grade: Grade): 'slip' | 'good' | 'note' {
  if (grade === 'inaccuracy' || grade === 'mistake' || grade === 'wrong') return 'slip';
  return grade === 'note' ? 'note' : 'good';
}

function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;
}

/** `1 tile`, `12 tiles`. */
function tiles(count: number): string {
  return `${String(count)} ${count === 1 ? 'tile' : 'tiles'}`;
}

/**
 * The tile to name from a list of equally good ones: a plain tile before a red five. The analyzers
 * list red fives first where they keep them apart (defense, push/fold), and "cut your 0p" tells the
 * learner to throw a dora when the plain five was just as good.
 */
function named(choices: readonly TileStr[]): TileStr | undefined {
  return choices.find((tile) => !isRedTileStr(tile)) ?? choices[0];
}

/** The learner's own row of an efficiency table: the row for the face they cut. */
function rowOf(rows: readonly EfficiencyRow[], tile: TileStr): EfficiencyRow | undefined {
  const kind = tileStrToKind(tile);
  return rows.find((row) => tileStrToKind(row.tile) === kind);
}

/*
 * Efficiency ranks by shanten first, then by tiles that help (§6.1). So `best` means "nothing keeps a
 * lower shanten, and nothing at this shanten accepts more" — not "the most tiles of any cut": a cut
 * that goes back a step can accept more, and a tenpai cut on a narrow wait is still the best. The
 * lines below say only that. The other grades all keep the best shanten except a `mistake` that
 * went back, which gets its own line.
 */
function efficiencyLine(v: EfficiencyVerdict): string {
  if (v.grade === 'best') return `Spot on. No cut beats ${v.chosen} here.`;
  const better = named(v.better ?? []) ?? v.table[0]!.tile;
  if (v.grade === 'good') return `Good cut. ${better} keeps a few more tiles in play.`;
  if (v.grade === 'inaccuracy') return `Nearly! ${better} keeps more tiles in play.`;
  const mine = rowOf(v.table, v.chosen);
  const best = v.table[0]!;
  if (mine !== undefined && mine.shanten > best.shanten) {
    return `Let's look again: ${better} keeps you ${shantenName(best.shanten)}.`;
  }
  return `Let's look again: ${better} keeps a lot more tiles in play.`;
}

function efficiencyDetail(v: EfficiencyVerdict): string | null {
  const mine = rowOf(v.table, v.chosen);
  const best = v.table[0];
  if (mine === undefined || best === undefined) return null;
  if (v.grade === 'best') {
    return `After ${v.chosen} you are ${shantenName(mine.shanten)}, with ${tiles(mine.ukeire)} that help. No cut that keeps you ${shantenName(mine.shanten)} has more.`;
  }
  const better = named(v.better ?? []) ?? best.tile;
  if (mine.shanten > best.shanten) {
    return `After ${v.chosen} you go back to ${shantenName(mine.shanten)}. After ${better} you stay ${shantenName(best.shanten)}, with ${tiles(best.ukeire)} that help.`;
  }
  return `Both cuts leave you ${shantenName(best.shanten)}. After ${v.chosen}, ${tiles(mine.ukeire)} help you. After ${better}, ${String(best.ukeire)} do.`;
}

/* The tag already says "Not quite" for `wrong`; the line goes on from there rather than repeat it. */
function waitsLine(v: WaitsVerdict): string {
  const tenpai = v.table.tenpai;
  if (v.grade === 'correct') {
    return tenpai ? "That's it: you found every wait." : "Right: this hand isn't tenpai yet.";
  }
  if (!tenpai) return "Let's check: this hand isn't tenpai yet.";
  return `Let's check: this hand waits on ${list(v.table.waits.map((w) => w.tile))}.`;
}

/** The payment the way players say it: `8000`, `2000/3900`, `2600 all`. */
function paymentShort(pay: ScoringPayments): string {
  if (pay.ron !== undefined) return String(pay.ron);
  if (pay.dealer !== undefined) return `${String(pay.nonDealer ?? 0)}/${String(pay.dealer)}`;
  return `${String(pay.nonDealer ?? 0)} all`;
}

function scoringLine(v: ScoringVerdict): string {
  const pay = paymentShort(v.table.payments);
  return v.grade === 'correct' ? `That's right: ${pay}.` : `Let's check: this hand pays ${pay}.`;
}

/*
 * Defense `best` means no strictly safer tier was in the hand (A16): the safest the hand allowed,
 * which may still be T3. So it says exactly that, never "safe".
 */
function defenseLine(v: DefenseVerdict): string {
  if (v.grade === 'best') return 'As safe as your hand allowed: nothing in it was safer.';
  return `Careful! ${named(v.better ?? []) ?? v.table.rows[0]!.tile} was a safer tile here.`;
}

function defenseDetail(v: DefenseVerdict): string | null {
  const mine = v.table.rows.find((row) => row.tile === v.chosen);
  const safest = v.table.rows[0];
  if (mine === undefined || safest === undefined) return null;
  if (v.grade === 'best') return `${v.chosen} is ${TIER_NAMES[mine.tier]}.`;
  const better = named(v.better ?? []) ?? safest.tile;
  const tier = v.table.rows.find((row) => row.tile === better)?.tier ?? safest.tier;
  return `${v.chosen} is ${TIER_NAMES[mine.tier]}. ${better} is ${TIER_NAMES[tier]}.`;
}

function dominatedLine(v: DominatedDiscardVerdict): string {
  if (v.grade === 'good') return 'Your call: no tile was both as quick and safer.';
  return `${named(v.better ?? []) ?? v.table[0]!.tile} was just as quick, and safer.`;
}

/** The voice line of any verdict: one short, warm sentence, from the verdict alone. */
export function voiceLine(verdict: Verdict): string {
  switch (verdict.kind) {
    case 'efficiency':
      return efficiencyLine(verdict);
    case 'waits':
      return waitsLine(verdict);
    case 'scoring':
      return scoringLine(verdict);
    case 'defense':
      return defenseLine(verdict);
    case 'missed-win':
      return `There was a win here! ${verdict.table.by === 'tsumo' ? 'Tsumo' : 'Ron'} on ${verdict.table.tile}.`;
    case 'yakuless-call':
      return "Passing was better: after that call the coach can't see a yaku.";
    case 'yakuless-dama':
      return 'Riichi would have given this hand a yaku.';
    case 'riichi-note':
      return 'A thought: riichi was an option here.';
    case 'dominated-discard':
      return dominatedLine(verdict);
    default:
      throw new RangeError(
        `No voice line for verdict kind '${String((verdict as { kind: unknown }).kind)}'`,
      );
  }
}

/**
 * The plain sentence under the voice line, restating the verdict's own numbers, or `null` where
 * the template already says it all.
 */
export function voiceDetail(verdict: Verdict): string | null {
  switch (verdict.kind) {
    case 'efficiency':
      return efficiencyDetail(verdict);
    case 'defense':
      return defenseDetail(verdict);
    default:
      return null;
  }
}
