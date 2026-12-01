/**
 * Defense: how dangerous is each tile against the players in riichi?
 *
 * Spec: `SPEC.md` §6.4 and A16. There is no exact answer to this, so the verdict is always badged
 * **heuristic**, and it is graded by tier: a pick is right when no strictly safer tier was
 * available. The tiers are named versions of the facts the baseline bot's danger model already
 * reads (`bots/baseline/danger.ts`): genbutsu (after RUL-06's fix, so a call before the riichi is
 * ordered correctly), suji, ryanmen chances (no-chance / one-chance), and visible honours.
 *
 * The mapping, safest first. Against one threat a tile takes the **safest** tier any of its facts
 * earns; across several threats it takes its **most dangerous** one; and a dora that is not T0 is
 * T4 whatever else is true of it.
 *
 * | Tier | Number tiles                                     | Honours                    |
 * |------|--------------------------------------------------|----------------------------|
 * | T0   | genbutsu                                         | genbutsu                   |
 * | T1   | suji 1/9; no-chance (every ryanmen on it is dead) | 3 or 4 of 4 visible        |
 * | T2   | suji 2/8; one-chance                              | 1–2 of 4 visible           |
 * | T3   | suji 3–7 (both sides for 4–6); non-suji 1/9       | —                          |
 * | T4   | non-suji 2–8 (half suji included); any unsafe dora | unsafe dora               |
 *
 * The table is `SPEC.md` §6.4's, and where it and the bot's numbers disagree, the table wins — the
 * tiers name the bot's facts, they do not copy its ordering:
 * - an honour with every copy visible is T1, not safe: a kokushi can still wait on it;
 * - dora are pushed to T4: the cost of dealing in matters to a learner choosing between two tiles,
 *   though the bot ignores it;
 * - suji 3–7 is T3 and one-chance T2, where the bot rates one-chance the more dangerous of the two;
 * - a 3 or a 7 can be no-chance: the bot counts the 1-2 and 8-9 penchan as ryanmen and the coach
 *   does not (see {@link ryanmenChancesOn}).
 */

import {
  isHonorKind,
  isRedTileStr,
  kindToStr,
  rankOfKind,
  tileStrToKind,
} from '@contracts/tiles.js';
import type { Seat } from '@contracts/actions.js';
import type { TileKind, TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { doraKindsOf } from '@bots/baseline/context.js';
import { threatsIn } from '@bots/baseline/danger.js';
import type { Threat } from '@bots/baseline/danger.js';
import { unseenCopies } from '@engine/index.js';
import type { TileCounts } from '@engine/index.js';

import { learnerHand } from './hand.js';
import { windName } from './position.js';
import { seenCounts } from './unseen.js';
import type { DefenseRow, DefenseTable, DefenseVerdict, ThreatTier, Tier } from './verdict.js';

export const TIER_NAMES: Readonly<Record<Tier, string>> = {
  0: 'T0 safe',
  1: 'T1 very low',
  2: 'T2 low',
  3: 'T3 medium',
  4: 'T4 high',
};

interface Facts {
  view: PlayerView;
  seen: TileCounts;
  dora: ReadonlySet<TileKind>;
}

interface Candidate {
  tier: Tier;
  reason: string;
}

/** "in West's pond" or "passed after West's riichi" — which kind of genbutsu a face is. */
function genbutsuSource(view: PlayerView, threat: Threat, kind: TileKind): string {
  const name = windName(threat.seat, view.dealer);
  const own = view.players[threat.seat]!.discards.some((d) => tileStrToKind(d.tile) === kind);
  return own ? `in ${name}'s pond` : `passed after ${name}'s riichi`;
}

function honourTier(kind: TileKind, facts: Facts): Candidate {
  const seen = facts.seen[kind]!;
  const tile = kindToStr(kind);
  if (seen >= 4) return { tier: 1, reason: `all 4 ${tile} visible: only a kokushi waits on it` };
  if (seen === 3) return { tier: 1, reason: `3 of 4 ${tile} visible: only a tanki waits on it` };
  return {
    tier: 2,
    reason: `${String(seen)} of 4 ${tile} visible: a shanpon or tanki can wait on it`,
  };
}

/** The tiles whose genbutsu makes `kind` suji, or `null` when it is not (fully) suji. */
function sujiPartners(kind: TileKind, threat: Threat): { full: TileKind[]; half: boolean } {
  const rank = rankOfKind(kind);
  const below = rank >= 4 ? kind - 3 : null;
  const above = rank <= 6 ? kind + 3 : null;
  const hasBelow = below !== null && threat.genbutsu.has(below);
  const hasAbove = above !== null && threat.genbutsu.has(above);
  // 1–3 can only be caught by a ryanmen above them, 7–9 only below; 4–6 by either side.
  if (below === null) return { full: hasAbove ? [above!] : [], half: false };
  if (above === null) return { full: hasBelow ? [below] : [], half: false };
  if (hasBelow && hasAbove) return { full: [below, above], half: false };
  return { full: [], half: hasBelow || hasAbove };
}

/**
 * The two-tile shapes that are a **ryanmen** on `kind`: `k+1 k+2` below a rank-6-or-lower tile, and
 * `k−2 k−1` above a rank-4-or-higher one. `12` waiting on 3 and `89` waiting on 7 are penchan, not
 * ryanmen, so they are not here — the same split as suji, which is the ryanmen's safety rule.
 *
 * The bot's `ryanmenChances` counts those two penchan as well, so it never calls a 3 or a 7
 * no-chance; the coach grades the learner by the received definition instead (S04 review, R2).
 */
function ryanmenShapes(kind: TileKind): [TileKind, TileKind][] {
  const rank = rankOfKind(kind);
  const shapes: [TileKind, TileKind][] = [];
  if (rank >= 4) shapes.push([kind - 2, kind - 1]);
  if (rank <= 6) shapes.push([kind + 1, kind + 2]);
  return shapes;
}

/** How many ryanmen on `kind` an opponent could still hold: the scarcer tile of each shape, best shape. */
export function ryanmenChancesOn(kind: TileKind, seen: TileCounts): number {
  let best = 0;
  for (const [a, b] of ryanmenShapes(kind)) {
    best = Math.max(best, Math.min(unseenCopies(seen, a), unseenCopies(seen, b)));
  }
  return best;
}

/** Every visible face that kills a ryanmen on `kind`: the kabe behind a no- or one-chance. */
function walls(kind: TileKind, seen: TileCounts, left: number): TileKind[] {
  const out = new Set<TileKind>();
  for (const pair of ryanmenShapes(kind)) {
    for (const k of pair) if (unseenCopies(seen, k) <= left) out.add(k);
  }
  return [...out].sort((a, b) => a - b);
}

function numberCandidates(kind: TileKind, threat: Threat, facts: Facts): Candidate[] {
  const view = facts.view;
  const name = windName(threat.seat, view.dealer);
  const rank = rankOfKind(kind);
  const terminal = rank === 1 || rank === 9;
  const out: Candidate[] = [];

  const suji = sujiPartners(kind, threat);
  if (suji.full.length > 0) {
    const tier: Tier = terminal ? 1 : rank === 2 || rank === 8 ? 2 : 3;
    const partners = suji.full
      .map((k) => `${kindToStr(k)} ${genbutsuSource(view, threat, k)}`)
      .join(' and ');
    out.push({ tier, reason: `suji vs ${name}: ${partners}` });
  }

  const chances = ryanmenChancesOn(kind, facts.seen);
  if (chances === 0) {
    const kabe = walls(kind, facts.seen, 0).map(kindToStr).join(', ');
    out.push({ tier: 1, reason: `no-chance: no ${kabe} left, so no ryanmen can wait on it` });
  } else if (chances === 1) {
    const kabe = walls(kind, facts.seen, 1).map(kindToStr).join(', ');
    out.push({ tier: 2, reason: `one-chance: at most one ${kabe} left for a ryanmen` });
  }

  if (terminal) out.push({ tier: 3, reason: `terminal, not suji vs ${name}` });
  else if (suji.half)
    out.push({ tier: 4, reason: `half suji only vs ${name}: one ryanmen is still live` });
  else out.push({ tier: 4, reason: `not suji vs ${name}` });
  return out;
}

/** One tile against one threat: the safest tier its facts earn, with that fact as the reason. */
export function tierAgainst(kind: TileKind, threat: Threat, facts: Facts): ThreatTier {
  if (threat.genbutsu.has(kind)) {
    const name = windName(threat.seat, facts.view.dealer);
    return {
      seat: threat.seat,
      tier: 0,
      reasons: [`genbutsu vs ${name}: ${genbutsuSource(facts.view, threat, kind)}`],
    };
  }
  const candidates = isHonorKind(kind)
    ? [honourTier(kind, facts)]
    : numberCandidates(kind, threat, facts);
  const safest = Math.min(...candidates.map((c) => c.tier)) as Tier;
  return {
    seat: threat.seat,
    tier: safest,
    reasons: candidates.filter((c) => c.tier === safest).map((c) => c.reason),
  };
}

function rowFor(tile: TileStr, threats: readonly Threat[], facts: Facts): DefenseRow {
  const kind = tileStrToKind(tile);
  const perThreat = threats.map((threat) => tierAgainst(kind, threat, facts));
  let tier = Math.max(...perThreat.map((t) => t.tier)) as Tier;
  const reasons = perThreat.filter((t) => t.tier === tier).flatMap((t) => t.reasons);
  const isDora = facts.dora.has(kind) || isRedTileStr(tile);
  if (tier > 0 && isDora) {
    tier = 4;
    reasons.push(`${isRedTileStr(tile) ? 'red five' : 'dora'}: dealing in with it costs more`);
  }
  return { tile, tier, reasons, perThreat };
}

/** Threats: every other seat in riichi, with what each has shown it cannot ron on. */
export function defenseThreats(view: PlayerView): Threat[] {
  const seat = view.mySeat;
  if (seat === null) throw new RangeError('Defense is analysed from a seat');
  return threatsIn(view, seat);
}

/**
 * The tier of every distinct tile the learner could discard, safest first. Red fives are rows of
 * their own. Throws when nobody is in riichi: with no threat there is nothing to defend against.
 */
export function analyzeDefense(view: PlayerView, legal?: readonly TileStr[]): DefenseTable {
  const hand = learnerHand(view);
  const threats = defenseThreats(view);
  if (threats.length === 0) throw new RangeError('Nobody is in riichi');
  const facts: Facts = { view, seen: seenCounts(view), dora: new Set(doraKindsOf(view)) };

  const allowed = legal === undefined ? null : new Set(legal.map(tileStrToKind));
  const tiles = [...new Set(hand.tiles)].filter(
    (tile) => allowed === null || allowed.has(tileStrToKind(tile)),
  );
  const rows = tiles.map((tile) => rowFor(tile, threats, facts));
  rows.sort(
    (a, b) =>
      a.tier - b.tier ||
      tileStrToKind(a.tile) - tileStrToKind(b.tile) ||
      Number(isRedTileStr(b.tile)) - Number(isRedTileStr(a.tile)),
  );
  return { threats: threats.map((t) => t.seat), rows };
}

export function safestTier(table: DefenseTable): Tier {
  return Math.min(...table.rows.map((row) => row.tier)) as Tier;
}

export function defenseRowFor(table: DefenseTable, tile: TileStr): DefenseRow {
  const exact = table.rows.find((row) => row.tile === tile);
  if (exact !== undefined) return exact;
  const kind = tileStrToKind(tile);
  const byKind = table.rows.find((row) => tileStrToKind(row.tile) === kind);
  if (byKind === undefined) throw new RangeError(`${tile} is not one of the discards analysed`);
  return byKind;
}

/** Right when no strictly safer tier was available (A16). */
export function gradeDefense(table: DefenseTable, chosen: TileStr): DefenseVerdict {
  const row = defenseRowFor(table, chosen);
  const safest = safestTier(table);
  const best = row.tier === safest;
  const safer = table.rows.filter((r) => r.tier === safest).map((r) => r.tile);
  const reasons = best
    ? [`${chosen} is ${TIER_NAMES[row.tier]}, the safest tier in this hand`, ...row.reasons]
    : [
        `${chosen} is ${TIER_NAMES[row.tier]}; ${safer.join(', ')} ${safer.length === 1 ? 'is' : 'are'} ${TIER_NAMES[safest]}`,
        ...row.reasons,
      ];
  return {
    kind: 'defense',
    basis: 'heuristic',
    grade: best ? 'best' : 'mistake',
    chosen,
    ...(best ? {} : { better: safer }),
    table,
    reasons,
  };
}

/** The seat names for a table, by wind — for templates. */
export function threatNames(view: PlayerView, seats: readonly Seat[]): string[] {
  return seats.map((seat) => windName(seat, view.dealer));
}
