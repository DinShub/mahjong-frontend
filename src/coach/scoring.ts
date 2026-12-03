/**
 * Scoring: what is this win worth, and why.
 *
 * Spec: `SPEC.md` §6.3, exact. The engine's `scoreWin()` with the full context of the win; this
 * file only reshapes its answer into four parts a learner can be asked for: the yaku (with han
 * each), the han, the fu (with the breakdown) and the points (ron: one payment; tsumo: what each
 * payer pays). Honba and riichi sticks are left out, so a drill asks for the base value.
 *
 * The win's context — tsumo or ron, riichi, ippatsu, haitei, rinshan, chankan, the ura indicators
 * — is a `WinSpec` beside the view, because none of it is in a view before the hand is won.
 */

import { seatWind } from '@contracts/actions.js';
import { tileStrToKind } from '@contracts/tiles.js';
import type { YakuId } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { fuBreakdown, isMenzen, parseHands, scoreWin } from '@engine/index.js';
import type { WinContext } from '@engine/index.js';

import { learnerHand, restingSize } from './hand.js';
import { formatMelds, formatTiles } from './notation.js';
import type { WinSpec } from './position.js';
import type {
  ScoringAnswer,
  ScoringPart,
  ScoringPayments,
  ScoringTable,
  ScoringVerdict,
} from './verdict.js';

/**
 * The learner's concealed tiles before the winning one, and the winning tile itself, whichever way
 * the view holds them. A tsumo view still holds the drawn winning tile; that copy comes back out,
 * and it is the one scored — so a drawn red 0p stays red even if `win.tile` says 5p.
 */
function splitWin(view: PlayerView, win: WinSpec): { before: TileStr[]; winning: TileStr } {
  const hand = learnerHand(view);
  const resting = restingSize(hand.meldCount);
  if (hand.tiles.length === resting) return { before: hand.tiles, winning: win.tile };
  if (hand.tiles.length === resting + 1) {
    const drawn = hand.me.drawn;
    const kind = tileStrToKind(win.tile);
    const index =
      drawn !== null && tileStrToKind(drawn) === kind
        ? hand.tiles.lastIndexOf(drawn)
        : hand.tiles.includes(win.tile)
          ? hand.tiles.lastIndexOf(win.tile)
          : hand.tiles.map(tileStrToKind).lastIndexOf(kind);
    if (index < 0) throw new RangeError(`The hand does not hold the winning tile ${win.tile}`);
    return {
      before: hand.tiles.filter((_tile, i) => i !== index),
      winning: hand.tiles[index]!,
    };
  }
  throw new RangeError(`A winning hand holds ${String(resting)} tiles before the win`);
}

/** Score the learner's win. Throws when the tiles do not make a scoring hand. */
export function analyzeScoring(view: PlayerView, win: WinSpec): ScoringTable {
  const hand = learnerHand(view);
  const { before, winning } = splitWin(view, win);

  // One allocator for everything, so no physical tile is used twice and a red five is the red one.
  const [parsed, dora, ura] = parseHands([
    `${formatTiles(before)} ${formatMelds(hand.melds)} +${winning}`,
    view.doraIndicators.join(' '),
    win.riichi === 'none' ? '' : win.uraIndicators.join(' '),
  ]);
  if (
    parsed === undefined ||
    dora === undefined ||
    ura === undefined ||
    parsed.winningTile === null
  ) {
    throw new RangeError('Could not read the winning hand');
  }

  const ctx: WinContext = {
    isTsumo: win.tsumo,
    seatWind: seatWind(hand.seat, view.dealer),
    roundWind: view.round,
    riichi: win.riichi,
    ippatsu: win.ippatsu === true,
    isHaitei: win.haitei === true,
    isHoutei: win.houtei === true,
    isRinshan: win.rinshan === true,
    isChankan: win.chankan === true,
    isTenhou: win.tenhou === true,
    isChiihou: win.chiihou === true,
    winningTile: parsed.winningTile,
    doraIndicators: dora.sequence,
    uraIndicators: ura.sequence,
  };
  const concealed = [...parsed.concealed, parsed.winningTile];
  const result = scoreWin({ concealed, melds: parsed.melds }, ctx, view.config);
  if (result === null) {
    throw new RangeError(`${formatTiles(before)} +${winning} is not a winning hand with a yaku`);
  }

  const yakuman = result.yakuman.length > 0;
  const breakdown = yakuman
    ? null
    : fuBreakdown({
        reading: result.reading,
        ctx,
        isMenzen: isMenzen(parsed.melds),
        isPinfu: result.yaku.some((y) => y.name === 'pinfu'),
      });
  const dealer = ctx.seatWind === 0;
  const p = result.payments;
  const payments: ScoringPayments = win.tsumo
    ? dealer
      ? { nonDealer: p.fromEach ?? 0, total: p.total }
      : { dealer: p.fromDealer ?? 0, nonDealer: p.fromEach ?? 0, total: p.total }
    : { ron: p.fromDiscarder ?? 0, total: p.total };

  return {
    yaku: result.yaku,
    yakuman: result.yakuman,
    han: result.han,
    fu: result.fu,
    fuRaw: breakdown?.raw ?? 0,
    fuParts: breakdown?.parts ?? [],
    dora: result.dora,
    uraDora: result.uraDora,
    redDora: result.redDora,
    limitName: result.limitName,
    payments,
    dealer,
    tsumo: win.tsumo,
    fuMatters: !yakuman && result.han < 5,
  };
}

/**
 * A yaku as the coach's sentences name it: its id read as words, `yakuhai_chun` → `chun`,
 * `menzen_tsumo` → `menzen tsumo`. The coach is pure and does not know the learner's naming
 * preference (romaji, kanji or English); the screens that do name yaku by it. An id is never shown.
 */
export function yakuLabel(id: YakuId): string {
  return id.replace(/^yakuhai_/, '').replace(/_/g, ' ');
}

/** The yaku a hand is scored with: its yakuman if it has any, else its ordinary yaku. */
export function yakuIdsOf(table: ScoringTable): YakuId[] {
  return table.yakuman.length > 0 ? [...table.yakuman] : table.yaku.map((y) => y.name);
}

/** The payments without the total: what a learner enters. */
function paymentsAnswer(payments: ScoringPayments): ScoringAnswer['payments'] {
  const out: ScoringAnswer['payments'] = {};
  if (payments.ron !== undefined) out.ron = payments.ron;
  if (payments.dealer !== undefined) out.dealer = payments.dealer;
  if (payments.nonDealer !== undefined) out.nonDealer = payments.nonDealer;
  return out;
}

/** The answer a learner should have given. */
export function scoringAnswerOf(table: ScoringTable): ScoringAnswer {
  return {
    yaku: yakuIdsOf(table),
    han: table.han,
    fu: table.fu,
    payments: paymentsAnswer(table.payments),
  };
}

function samePayments(table: ScoringTable, answer: ScoringAnswer): boolean {
  const want = table.payments;
  const got = answer.payments;
  return want.ron === got.ron && want.dealer === got.dealer && want.nonDealer === got.nonDealer;
}

function paymentText(payments: Omit<ScoringPayments, 'total'>): string {
  if (payments.ron !== undefined) return String(payments.ron);
  if (payments.dealer !== undefined) {
    return `${String(payments.nonDealer ?? 0)}/${String(payments.dealer)}`;
  }
  return `${String(payments.nonDealer ?? 0)} all`;
}

/**
 * Grade each part on its own; the answer is right when the points are (§6.3). Fu is not graded
 * when it cannot change the payout (from 5 han, and for a yakuman).
 */
export function gradeScoring(table: ScoringTable, chosen: ScoringAnswer): ScoringVerdict {
  const reasons: string[] = [];
  const want = new Set(yakuIdsOf(table));

  let yaku: boolean | null = null;
  if (chosen.yaku !== undefined) {
    const got = new Set(chosen.yaku);
    const missed = [...want].filter((id) => !got.has(id));
    const extra = [...got].filter((id) => !want.has(id));
    yaku = missed.length === 0 && extra.length === 0;
    if (missed.length > 0) reasons.push(`yaku: missed ${missed.map(yakuLabel).join(', ')}`);
    if (extra.length > 0) {
      reasons.push(
        `yaku: ${extra.map(yakuLabel).join(', ')} ${extra.length > 1 ? 'do' : 'does'} not apply`,
      );
    }
  }

  let han: boolean | null = null;
  if (chosen.han !== undefined) {
    han = chosen.han === table.han;
    if (!han) reasons.push(`han: ${String(table.han)}, not ${String(chosen.han)}`);
  }

  let fu: boolean | null = null;
  if (chosen.fu !== undefined && table.fuMatters) {
    fu = chosen.fu === table.fu;
    if (!fu) reasons.push(`fu: ${String(table.fu)}, not ${String(chosen.fu)}`);
  }

  const points = samePayments(table, chosen);
  if (!points) {
    reasons.push(
      `points: ${paymentText(paymentsAnswer(table.payments))}, not ${paymentText(chosen.payments)}`,
    );
  }

  const parts: Record<ScoringPart, boolean | null> = { yaku, han, fu, points };
  const allRight = Object.values(parts).every((part) => part !== false);
  return {
    kind: 'scoring',
    basis: 'exact',
    grade: points ? 'correct' : 'wrong',
    chosen,
    ...(allRight ? {} : { better: scoringAnswerOf(table) }),
    table,
    parts,
    reasons,
  };
}
