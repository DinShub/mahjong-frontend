/**
 * Template explanations: one per verdict kind, with the verdict's own numbers filled in.
 *
 * Spec: `SPEC.md` §6.6 and A5. This is what a learner without a Claude key reads, and what stays
 * on screen under Claude's text, and the fallback whenever a Claude call fails. So it says only
 * what the verdict says — no number here is computed afresh — and it is plain enough to stand on
 * its own.
 */

import { tileStrToKind, suitOfKind, rankOfKind } from '@contracts/tiles.js';
import type { Action } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';

import { shantenName } from './efficiency.js';
import { yakuLabel } from './scoring.js';
import { TIER_NAMES } from './defense.js';
import type {
  Accept,
  DefenseVerdict,
  DominatedDiscardVerdict,
  EfficiencyVerdict,
  MissedWinVerdict,
  RiichiNoteVerdict,
  ScoringVerdict,
  Verdict,
  WaitsVerdict,
  YakulessCallVerdict,
  YakulessDamaVerdict,
} from './verdict.js';

/**
 * A list of faces, compressed by suit into runs: `2m 3m 4m 5m 3s 4s 5s 6s` → `"2-5m, 3-6s"`,
 * `1m 4m 5m` → `"1m, 4-5m"`. Honours are listed one by one.
 */
export function formatKinds(tiles: readonly TileStr[]): string {
  const kinds = [...new Set(tiles.map(tileStrToKind))].sort((a, b) => a - b);
  const parts: string[] = [];
  let i = 0;
  while (i < kinds.length) {
    const start = kinds[i]!;
    const suit = suitOfKind(start);
    let end = start;
    while (
      suit !== 'z' &&
      i + 1 < kinds.length &&
      kinds[i + 1] === end + 1 &&
      suitOfKind(kinds[i + 1]!) === suit
    ) {
      end = kinds[++i]!;
    }
    const a = rankOfKind(start);
    const b = rankOfKind(end);
    parts.push(a === b ? `${String(a)}${suit}` : `${String(a)}-${String(b)}${suit}`);
    i++;
  }
  return parts.join(', ');
}

function live(accepts: readonly Accept[]): TileStr[] {
  return accepts.filter((a) => a.left > 0).map((a) => a.tile);
}

function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;
}

function percent(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${String(Math.round((part / whole) * 100))}%`;
}

const ACCEPTANCE_ONLY = 'This grades tile acceptance only, not hand value or wait quality.';
const HEURISTIC = 'Defense tiers are a heuristic: they rank likely danger, not certainty.';

function efficiency(v: EfficiencyVerdict): string {
  const rows = v.table;
  const best = rows[0]!;
  const chosenKind = tileStrToKind(v.chosen);
  const mine = rows.find((row) => tileStrToKind(row.tile) === chosenKind)!;
  const bestTiles = rows
    .filter((row) => row.shanten === best.shanten && row.ukeire === best.ukeire)
    .map((row) => row.tile);
  const accepted = (r: typeof best): string => formatKinds(live(r.accepts)) || 'none left';

  if (v.grade === 'best') {
    const others = bestTiles.filter((t) => tileStrToKind(t) !== chosenKind);
    const tie =
      others.length > 0
        ? ` ${list(others)} ${others.length === 1 ? 'is' : 'are'} just as good.`
        : '';
    return `Cutting ${v.chosen} keeps ${shantenName(mine.shanten)} with ${String(mine.ukeire)} tiles accepted (${accepted(mine)}). No discard accepts more.${tie} ${ACCEPTANCE_ONLY}`;
  }

  // Lead with one best cut, its own accepted tiles, and name any that tie with it.
  const ties = bestTiles.slice(1);
  const lead =
    `Cutting ${best.tile} keeps ${shantenName(best.shanten)} with ${String(best.ukeire)} tiles accepted (${accepted(best)}).` +
    (ties.length > 0 ? ` ${list(ties)} ${ties.length === 1 ? 'accepts' : 'accept'} as many.` : '');
  if (mine.shanten > best.shanten) {
    return `${lead} You cut ${v.chosen}, which goes back to ${shantenName(mine.shanten)} (${String(mine.ukeire)} tiles accepted). ${ACCEPTANCE_ONLY}`;
  }
  const lost = best.ukeire - mine.ukeire;
  return `${lead} You cut ${v.chosen}: also ${shantenName(mine.shanten)}, but ${String(mine.ukeire)} tiles. You gave up ${String(lost)} tiles (${percent(lost, best.ukeire)}). ${ACCEPTANCE_ONLY}`;
}

function waits(v: WaitsVerdict): string {
  const table = v.table;
  const answer = !table.tenpai
    ? 'The hand is not tenpai: no tile completes it.'
    : `The hand is tenpai on ${list(
        table.waits.map(
          (w) =>
            `${w.tile} (${w.dead ? 'dead: all 4 visible' : `${String(w.left)} left`}; ${w.shapes.join('/')})`,
        ),
      )}.`;
  const shapes = table.waits.map((w) => `${w.tile}: ${w.decompositions.join(' | ')}`).join('. ');
  const yours =
    v.chosen === 'not-tenpai'
      ? 'You answered not tenpai.'
      : `You picked ${list(v.chosen) || 'nothing'}.`;
  const verdict =
    v.grade === 'correct' ? 'That is right.' : `That is not right: ${v.reasons.join('; ')}.`;
  return [answer, shapes === '' ? '' : `${shapes}.`, yours, verdict]
    .filter((s) => s !== '')
    .join(' ');
}

function scoring(v: ScoringVerdict): string {
  const t = v.table;
  const yaku =
    t.yakuman.length > 0
      ? `Yakuman: ${t.yakuman.map(yakuLabel).join(', ')}`
      : [
          ...t.yaku.map((y) => `${yakuLabel(y.name)} ${String(y.han)}`),
          ...(t.dora > 0 ? [`dora ${String(t.dora)}`] : []),
          ...(t.redDora > 0 ? [`red five ${String(t.redDora)}`] : []),
          ...(t.uraDora > 0 ? [`ura ${String(t.uraDora)}`] : []),
        ].join(', ');
  const value =
    t.yakuman.length > 0
      ? `${String(t.han)} han (yakuman)`
      : `${String(t.han)} han ${String(t.fu)} fu${t.limitName === null ? '' : ` (${t.limitName})`}`;
  const fu =
    t.fuParts.length === 0
      ? ''
      : ` Fu: ${t.fuParts.map((p) => `${p.label} ${String(p.fu)}`).join(' + ')} = ${String(t.fuRaw)}, rounded to ${String(t.fu)}.${t.fuMatters ? '' : ' At this han the fu does not change the payout.'}`;
  const who = `${t.dealer ? 'dealer' : 'non-dealer'} ${t.tsumo ? 'tsumo' : 'ron'}`;
  const pay = t.payments;
  const payment =
    pay.ron !== undefined
      ? `${String(pay.ron)} from the discarder`
      : pay.dealer !== undefined
        ? `${String(pay.nonDealer ?? 0)} from each non-dealer and ${String(pay.dealer)} from the dealer (${String(pay.total)} total)`
        : `${String(pay.nonDealer ?? 0)} from each player (${String(pay.total)} total)`;
  const verdict =
    v.grade === 'correct'
      ? v.reasons.length === 0
        ? 'Your answer is right.'
        : `The points are right; ${v.reasons.join('; ')}.`
      : `Your answer is not right: ${v.reasons.join('; ')}.`;
  return `${yaku}: ${value}.${fu} As a ${who} it pays ${payment}, before honba and riichi sticks. ${verdict}`;
}

function defense(v: DefenseVerdict, phrasing: Phrasing): string {
  const rows = v.table.rows;
  const mine =
    rows.find((r) => r.tile === v.chosen) ??
    rows.find((r) => tileStrToKind(r.tile) === tileStrToKind(v.chosen))!;
  const safest = rows[0]!.tier;
  const safeTiles = rows.filter((r) => r.tier === safest);
  const why = (reasons: readonly string[]): string => reasons.join('; ');
  const lead = `${cut(phrasing)} ${v.chosen}: ${TIER_NAMES[mine.tier]} (${why(mine.reasons)}).`;
  if (v.grade === 'best') {
    return `${lead} Nothing in the hand was in a safer tier. ${HEURISTIC}`;
  }
  return `${lead} ${list(safeTiles.map((r) => r.tile))} ${safeTiles.length === 1 ? 'was' : 'were'} ${TIER_NAMES[safest]} (${why(safeTiles[0]!.reasons)}). When you are folding, the safest tier is the cut. ${HEURISTIC}`;
}

function actionText(action: Action): string {
  switch (action.type) {
    case 'discard':
      return `${action.riichi === true ? 'riichi on' : 'cut'} ${action.tile}`;
    case 'chi':
    case 'pon':
      return `${action.type} with ${action.tiles.join(' ')}`;
    default:
      return action.type;
  }
}

function missedWin(v: MissedWinVerdict): string {
  return `${v.table.by === 'tsumo' ? 'Tsumo' : 'Ron'} on ${v.table.tile} was available, and you chose ${actionText(v.chosen)} instead. A legal win was offered, so the hand had a yaku; declining it is counted as a mistake.`;
}

function yakulessCall(v: YakulessCallVerdict): string {
  return `After ${actionText(v.chosen)} the hand is ${v.table.hand} with ${v.table.melds}, and the coach can find no yaku it could still be built into: no yakuhai, and ${list(v.table.checked.filter((p) => p !== 'yakuhai'))} are out of reach. A hand with no yaku cannot win, so the call likely cost more than it gained. ${v.table.wasClosed ? 'Passing kept the hand closed, where riichi and menzen tsumo stay available as yaku.' : 'Passing left the hand as it was.'} This reads the hand's plans, so it is a heuristic.`;
}

function damaWaits(v: YakulessDamaVerdict | RiichiNoteVerdict): string {
  return list(v.table.waits.map((w) => `${w.tile} (${String(w.left)} left)`));
}

function yakulessDama(v: YakulessDamaVerdict): string {
  const tile = v.chosen.type === 'discard' ? v.chosen.tile : '';
  return `After cutting ${tile} you were tenpai on ${damaWaits(v)} with no yaku. Without riichi this hand can only win by tsumo (menzen tsumo), and every ron is lost. Riichi was available and would have given every wait a yaku.`;
}

function riichiNote(v: RiichiNoteVerdict): string {
  return `You stayed dama, tenpai on ${damaWaits(v)} with ${list(v.table.yaku)}. Riichi would add a han and a chance at ura dora, at the cost of locking the hand and telling the table. That is a judgement call, so this is a note, not a mistake.`;
}

function dominated(v: DominatedDiscardVerdict, phrasing: Phrasing): string {
  const rows = v.table;
  const mine =
    rows.find((r) => r.tile === v.chosen) ??
    rows.find((r) => tileStrToKind(r.tile) === tileStrToKind(v.chosen))!;
  const lead = `With a riichi on the table and your hand at ${shantenName(Math.min(...rows.map((r) => r.shanten)))}, this is a push/fold call: the coach compares speed and safety together. ${cut(phrasing)} ${v.chosen}: ${String(mine.ukeire)} tiles accepted, ${TIER_NAMES[mine.tier]}.`;
  if (v.grade === 'good') {
    return phrasing === 'hint'
      ? `${lead} No other tile is both at least as efficient and safer. ${HEURISTIC}`
      : `${lead} No other tile was both at least as efficient and safer, so the choice is yours to make. ${HEURISTIC}`;
  }
  const better = rows.filter((r) => v.better?.includes(r.tile));
  return `${lead} ${list(better.map((r) => `${r.tile} (${String(r.ukeire)} tiles, ${TIER_NAMES[r.tier]})`))} ${better.length === 1 ? 'was' : 'were'} at least as efficient and strictly safer, so cutting ${v.chosen} gave up safety for nothing. The dominance itself is exact; the tiers are a heuristic.`;
}

/**
 * Who the move is: the learner's, made (`chosen`, a flag and review), or the coach's, proposed (`hint`,
 * M4.3) — "You cut 5m" would claim a cut nobody has made yet.
 */
export type Phrasing = 'chosen' | 'hint';

function cut(phrasing: Phrasing): string {
  return phrasing === 'hint' ? 'Cutting' : 'You cut';
}

/** The template explanation of any verdict. */
export function explain(verdict: Verdict, phrasing: Phrasing = 'chosen'): string {
  switch (verdict.kind) {
    case 'efficiency':
      return efficiency(verdict);
    case 'waits':
      return waits(verdict);
    case 'scoring':
      return scoring(verdict);
    case 'defense':
      return defense(verdict, phrasing);
    case 'missed-win':
      return missedWin(verdict);
    case 'yakuless-call':
      return yakulessCall(verdict);
    case 'yakuless-dama':
      return yakulessDama(verdict);
    case 'riichi-note':
      return riichiNote(verdict);
    case 'dominated-discard':
      return dominated(verdict, phrasing);
    default:
      // A verdict stored by another version of the coach: say so rather than return nothing.
      throw new RangeError(
        `No template for verdict kind '${String((verdict as { kind: unknown }).kind)}'`,
      );
  }
}
