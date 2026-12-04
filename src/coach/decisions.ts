/**
 * Coached-game decisions: the verdicts a human's move in a game can honestly get.
 *
 * Spec: `SPEC.md` §6.5, A5, A11, A15. The input is the decision as the learner met it — their
 * `PlayerView`, the options they were offered, and what they chose — and nothing else.
 *
 * | Situation                                           | Verdict              | Basis     |
 * |-----------------------------------------------------|----------------------|-----------|
 * | Discard, nobody in riichi                           | efficiency           | exact     |
 * | Discard, a riichi, own hand ≥ 2-shanten             | defense              | heuristic |
 * | Discard, a riichi, own hand ≤ 1-shanten             | dominated-discard    | exact     |
 * | A win was offered and declined                      | missed-win           | exact     |
 * | A call left no yaku the coach can see               | yakuless-call        | heuristic |
 * | Closed tenpai, no yaku, riichi offered, not taken   | yakuless-dama        | exact     |
 * | Closed tenpai with a yaku, riichi offered, not taken | riichi-note (never a mistake) | heuristic |
 *
 * A decision gets zero, one or two verdicts: a discard into a dama tenpai is graded for efficiency
 * *and* checked for the riichi it skipped. They come **worst grade first** ({@link byGrade}), so the
 * first verdict is always the decision's grade: an efficiency `best` with a `yakuless-dama` mistake
 * reads as the mistake. A forced move (one legal discard, a riichi-locked tsumogiri), a pass with no
 * win on offer, a kan and a call that keeps a yaku are not graded.
 *
 * The dama checks only speak when riichi could have changed something: not when every wait is dead
 * or the hand is karaten (nothing left to win on either way), and not when the hand is furiten
 * (riichi cannot bring a ron back).
 */

import { seatWind } from '@contracts/actions.js';
import { kindToStr, tileStrToKind } from '@contracts/tiles.js';
import type { Action, MeldType, YakuId } from '@contracts/actions.js';
import type { TileKind, TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { buildContext } from '@bots/baseline/context.js';
import { hasOpenYaku, planMeldsOf, reachablePlans } from '@bots/baseline/yaku-intent.js';
import type { PlanMeld } from '@bots/baseline/yaku-intent.js';
import { cloneCounts, parseHands, scoreWin, shanten, waits } from '@engine/index.js';

import { DEFENSE_FROM_SHANTEN } from './constants.js';
import { analyzeDefense, defenseThreats, gradeDefense } from './defense.js';
import { analyzeEfficiency, gradeEfficiency, rowFor } from './efficiency.js';
import { learnerHand } from './hand.js';
import { formatMelds, formatTiles } from './notation.js';
import { unseenCounts } from './unseen.js';
import { extraOpenPlans } from './yaku-reach.js';
import type {
  DamaTable,
  DominatedDiscardVerdict,
  MissedWinVerdict,
  PushFoldRow,
  RiichiNoteVerdict,
  Verdict,
  YakulessCallVerdict,
  YakulessDamaVerdict,
} from './verdict.js';

export interface Decision {
  /** The learner's view when the decision was asked for. */
  view: PlayerView;
  /** What they were offered (`Prompt.options`). */
  options: readonly Action[];
  chosen: Action;
}

/** Every verdict a decision earns, worst grade first: the first one is the decision's grade. */
export function analyzeDecision(decision: Decision): Verdict[] {
  const { options, chosen } = decision;
  const win = options.find((o) => o.type === 'tsumo' || o.type === 'ron');
  if (win !== undefined && chosen.type !== 'tsumo' && chosen.type !== 'ron') {
    return [missedWin(decision, win)];
  }
  switch (chosen.type) {
    case 'discard':
      return byGrade(discardVerdicts(decision, chosen.tile, chosen.riichi === true));
    case 'chi':
    case 'pon':
    case 'daiminkan':
      return callVerdicts(decision, chosen);
    default:
      return [];
  }
}

/** How much a grade counts against the learner; higher is worse. A note never outranks a grade. */
const GRADE_WEIGHT: Readonly<Record<Verdict['grade'], number>> = {
  mistake: 5,
  wrong: 5,
  inaccuracy: 4,
  good: 3,
  best: 2,
  correct: 2,
  note: 0,
};

/** How much a grade counts against the learner; higher is worse (M4.3 ranks a hint's moves by it). */
export function gradeWeight(grade: Verdict['grade']): number {
  return GRADE_WEIGHT[grade];
}

/** Worst grade first; equal grades keep their order. */
export function byGrade(verdicts: readonly Verdict[]): Verdict[] {
  return [...verdicts].sort((a, b) => GRADE_WEIGHT[b.grade] - GRADE_WEIGHT[a.grade]);
}

// ---------------------------------------------------------------------------
// Missed win
// ---------------------------------------------------------------------------

/** The tile a win would have been on: the drawn tile, the last discard, or the kan being added. */
function winningTileOf(view: PlayerView, by: 'tsumo' | 'ron'): TileStr {
  const hand = learnerHand(view);
  if (by === 'tsumo') {
    const drawn = hand.me.drawn;
    if (drawn === null) throw new RangeError('A tsumo was offered with no drawn tile');
    return drawn;
  }
  const actor = view.players[view.turn]!;
  if (view.phase === 'awaiting-chankan') {
    // The engine turns the pon into a shouminkan where it stood, so the kan being added is not
    // necessarily the last meld. It is the one the learner could rob: a shouminkan whose face
    // completes the learner's hand.
    const kans = actor.melds.filter((meld) => meld.type === 'shouminkan');
    const waiting = new Set(waits(cloneCounts(hand.counts), hand.meldCount));
    const robbable = kans.filter((meld) => waiting.has(tileStrToKind(meld.tiles[0]!)));
    const kan = robbable.at(-1) ?? kans.at(-1);
    if (kan === undefined) throw new RangeError('A chankan window with no added kan');
    return kindToStr(tileStrToKind(kan.tiles[0]!));
  }
  const last = actor.discards.at(-1);
  if (last === undefined) throw new RangeError('A ron was offered with no discard');
  return last.tile;
}

function missedWin(decision: Decision, win: Action): MissedWinVerdict {
  const by = win.type === 'tsumo' ? 'tsumo' : 'ron';
  const tile = winningTileOf(decision.view, by);
  return {
    kind: 'missed-win',
    basis: 'exact',
    grade: 'mistake',
    chosen: decision.chosen,
    better: win,
    table: { tile, by },
    reasons: [`${by} on ${tile} was offered and declined`],
  };
}

// ---------------------------------------------------------------------------
// Discards
// ---------------------------------------------------------------------------

function offeredDiscards(options: readonly Action[]): TileStr[] {
  const out: TileStr[] = [];
  for (const option of options) if (option.type === 'discard') out.push(option.tile);
  return out;
}

function discardVerdicts(decision: Decision, tile: TileStr, riichi: boolean): Verdict[] {
  const { view, options } = decision;
  const legal = offeredDiscards(options);
  if (new Set(legal.map(tileStrToKind)).size <= 1) return [];

  const verdicts: Verdict[] = [];
  const efficiency = analyzeEfficiency(view, legal);
  const threats = defenseThreats(view);
  if (threats.length === 0) {
    verdicts.push(gradeEfficiency(efficiency, tile));
  } else if (efficiency.minShanten >= DEFENSE_FROM_SHANTEN) {
    verdicts.push(gradeDefense(analyzeDefense(view, legal), tile));
  } else {
    verdicts.push(dominance(decision, tile, legal));
  }

  const riichiOffered = options.some(
    (o) =>
      o.type === 'discard' && o.riichi === true && tileStrToKind(o.tile) === tileStrToKind(tile),
  );
  if (riichiOffered && !riichi) {
    const dama = damaVerdict(decision, tile);
    if (dama !== null) verdicts.push(dama);
  }
  return verdicts;
}

/** Push/fold: show both orders and flag only a discard another tile beats on both. */
function dominance(
  decision: Decision,
  tile: TileStr,
  legal: readonly TileStr[],
): DominatedDiscardVerdict {
  const { view } = decision;
  const efficiency = analyzeEfficiency(view, legal);
  const defense = analyzeDefense(view, legal);
  const rows: PushFoldRow[] = defense.rows.map((row) => {
    const eff = rowFor(efficiency, row.tile);
    return { tile: row.tile, shanten: eff.shanten, ukeire: eff.ukeire, tier: row.tier };
  });
  rows.sort((a, b) => a.shanten - b.shanten || b.ukeire - a.ukeire || a.tier - b.tier);

  const mine =
    rows.find((row) => row.tile === tile) ??
    rows.find((row) => tileStrToKind(row.tile) === tileStrToKind(tile));
  if (mine === undefined) throw new RangeError(`${tile} is not one of the discards analysed`);
  const dominators = rows.filter(
    (row) =>
      row.tier < mine.tier &&
      (row.shanten < mine.shanten || (row.shanten === mine.shanten && row.ukeire >= mine.ukeire)),
  );
  const dominated = dominators.length > 0;
  return {
    kind: 'dominated-discard',
    basis: 'exact',
    grade: dominated ? 'mistake' : 'good',
    chosen: tile,
    ...(dominated ? { better: dominators.map((row) => row.tile) } : {}),
    table: rows,
    reasons: dominated
      ? dominators.map(
          (row) =>
            `${row.tile} is as efficient (${String(row.ukeire)} tiles vs ${String(mine.ukeire)}) and safer (T${String(row.tier)} vs T${String(mine.tier)})`,
        )
      : [`no other tile is both as efficient and safer than ${tile}`],
  };
}

/** Yaku a ron on each wait would score, with no riichi. Empty for a wait that cannot be won. */
function ronYaku(
  view: PlayerView,
  tiles: readonly TileStr[],
  kinds: readonly TileKind[],
): Map<TileKind, YakuId[]> {
  const hand = learnerHand(view);
  const out = new Map<TileKind, YakuId[]>();
  for (const kind of kinds) {
    const winTile = kindToStr(kind);
    let parsed;
    try {
      [parsed] = parseHands([`${formatTiles(tiles)} ${formatMelds(hand.melds)} +${winTile}`]);
    } catch {
      // A fifth copy: the hand holds all four, so there is nothing to win on.
      out.set(kind, []);
      continue;
    }
    if (parsed?.winningTile == null) continue;
    const result = scoreWin(
      { concealed: [...parsed.concealed, parsed.winningTile], melds: parsed.melds },
      {
        isTsumo: false,
        seatWind: seatWind(hand.seat, view.dealer),
        roundWind: view.round,
        riichi: 'none',
        ippatsu: false,
        isHaitei: false,
        isHoutei: false,
        isRinshan: false,
        isChankan: false,
        isTenhou: false,
        isChiihou: false,
        winningTile: parsed.winningTile,
        doraIndicators: [],
        uraIndicators: [],
      },
      view.config,
    );
    out.set(kind, result === null ? [] : [...result.yakuman, ...result.yaku.map((y) => y.name)]);
  }
  return out;
}

/** Closed tenpai after the discard, riichi offered and not taken: yakuless dama, or a note. */
function damaVerdict(
  decision: Decision,
  tile: TileStr,
): YakulessDamaVerdict | RiichiNoteVerdict | null {
  const { view, chosen } = decision;
  const hand = learnerHand(view);
  if (!hand.closed) return null;
  const after = [...hand.tiles];
  const at = after.includes(tile)
    ? after.indexOf(tile)
    : after.findIndex((t) => tileStrToKind(t) === tileStrToKind(tile));
  if (at < 0) return null;
  after.splice(at, 1);
  const counts = cloneCounts(hand.counts);
  counts[tileStrToKind(tile)]!--;
  if (shanten(counts, hand.meldCount) !== 0) return null;

  const unseen = unseenCounts(view);
  const kinds = waits(counts, hand.meldCount);
  const live = kinds.filter((kind) => unseen[kind]! > 0);
  // Every wait dead, or karaten: nothing is left to win on, riichi or not.
  if (live.length === 0) return null;
  // Furiten — a wait is in the learner's own pond, counting the tile just cut: no ron either way,
  // and riichi cannot bring one back.
  const ownPond = new Set([
    ...hand.me.discards.map((d) => tileStrToKind(d.tile)),
    tileStrToKind(tile),
  ]);
  if (kinds.some((kind) => ownPond.has(kind))) return null;

  const yakuByWait = ronYaku(view, after, kinds);
  const winnable = live.filter((kind) => (yakuByWait.get(kind) ?? []).length > 0);
  const table: DamaTable = {
    waits: kinds.map((kind) => ({ tile: kindToStr(kind), left: unseen[kind]! })),
    yaku: [...new Set(winnable.flatMap((kind) => yakuByWait.get(kind) ?? []))],
  };
  const better: Action = { type: 'discard', tile, riichi: true };

  if (winnable.length === 0) {
    return {
      kind: 'yakuless-dama',
      basis: 'exact',
      grade: 'mistake',
      chosen,
      better,
      table,
      reasons: [
        `tenpai on ${table.waits.map((w) => w.tile).join(', ')} with no yaku: without riichi this hand can only win by tsumo`,
      ],
    };
  }
  const yakuless = live.filter((kind) => !winnable.includes(kind)).map(kindToStr);
  return {
    kind: 'riichi-note',
    basis: 'heuristic',
    grade: 'note',
    chosen,
    better,
    table,
    reasons: [
      `dama tenpai with ${table.yaku.join(', ')}: riichi would add a han and ura dora, at the cost of the hand's flexibility`,
      ...(yakuless.length > 0 ? [`without riichi there is no yaku on ${yakuless.join(', ')}`] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

const CHECKED_PLANS = [
  'yakuhai',
  'tanyao',
  'honitsu',
  'chinitsu',
  'toitoi',
  'ittsuu',
  'sanshoku',
  'chanta',
];

function calledKind(view: PlayerView): TileKind | null {
  if (view.phase !== 'awaiting-calls') return null;
  const last = view.players[view.turn]?.discards.at(-1);
  return last === undefined ? null : tileStrToKind(last.tile);
}

function callVerdicts(decision: Decision, chosen: Action): Verdict[] {
  const { view, options } = decision;
  const called = calledKind(view);
  if (called === null) return [];
  const context = buildContext(view);
  const counts = cloneCounts(context.counts);
  const used: TileKind[] =
    chosen.type === 'chi' || chosen.type === 'pon'
      ? chosen.tiles.map(tileStrToKind)
      : [called, called, called];
  for (const kind of used) {
    if (counts[kind]! === 0) return [];
    counts[kind]!--;
  }
  const type: MeldType =
    chosen.type === 'chi' ? 'chi' : chosen.type === 'pon' ? 'pon' : 'daiminkan';
  const meld: PlanMeld = { type, kinds: [...used, called] };
  const melds = [...planMeldsOf(context.me.melds), meld];
  const shantenAfter = shanten(counts, context.meldCount + 1);
  // As the bot does it: slack is shanten + 1, because a call is followed by a discard.
  const plans = reachablePlans(context, counts, melds, Math.max(0, shantenAfter) + 1);
  if (hasOpenYaku(plans)) return [];
  // The bot's plans, then the ones a learner may call for that the bot never does.
  if (extraOpenPlans(counts, melds, Math.max(0, shantenAfter) + 1).length > 0) return [];

  const pass = options.find((o) => o.type === 'pass') ?? { type: 'pass' as const };
  const handAfter = formatTiles(
    [...counts].flatMap((n, kind) => Array.from({ length: n }, () => kindToStr(kind))),
  );
  const meldText = melds.map((m) => `[${m.type} ${formatTiles(m.kinds.map(kindToStr))}]`).join(' ');
  const verdict: YakulessCallVerdict = {
    kind: 'yakuless-call',
    basis: 'heuristic',
    grade: 'mistake',
    chosen,
    better: pass,
    table: {
      hand: handAfter,
      melds: meldText,
      checked: CHECKED_PLANS,
      wasClosed: context.isClosed,
    },
    reasons: [
      `after the ${type} on ${kindToStr(called)} the coach can find no yaku in reach: no yakuhai, and tanyao, honitsu, chinitsu, toitoi, ittsuu, sanshoku and chanta are all out of reach`,
    ],
  };
  return [verdict];
}
