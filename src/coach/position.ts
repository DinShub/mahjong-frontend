/**
 * `Position` — the one portable shape of a decision.
 *
 * Spec: `SPEC.md` §5.4. Drills, SRS cards, curated sets and Claude prompts all carry a `Position`:
 * the learner's view trimmed to what a decision needs. It converts to and from a `PlayerView` (the
 * only thing an analyzer accepts, A15) and to a text block for a prompt.
 *
 * What it keeps: the round (wind, kyoku, honba, sticks), the dealer, the learner's seat, hand and
 * drawn tile, the dora indicators, the tiles left in the wall, and for every seat its melds, pond,
 * riichi state and score. What it drops, on purpose: anything another seat holds concealed (a
 * position cannot carry it, so nothing built from one can leak it), names, clocks, the prompt,
 * and the engine's bookkeeping (`seq`, `declaredOnTurn`). `phase` and `turn` are rebuilt from the
 * tiles: a learner holding 14 is discarding; otherwise the last discard is the one in question.
 *
 * Every field is plain JSON, so a position can sit in IndexedDB, in a curated-set file and in a
 * worker message unchanged.
 */

import { SEATS, STANDARD_RULES, isSeat } from '@contracts/actions.js';
import {
  COPIES_PER_KIND,
  RED_FIVE_KINDS,
  TILE_KIND_COUNT,
  doraFromIndicatorKind,
  isRedTileStr,
  isTileStr,
  kindToStr,
  tileStrToKind,
} from '@contracts/tiles.js';
import type { PlayerInfo, Seat, Wind } from '@contracts/actions.js';
import type { TileKind, TileStr } from '@contracts/tiles.js';
import type { PlayerView, PlayerViewSeat, WaitView } from '@contracts/views.js';

import { discardOrder } from '@bots/baseline/danger.js';
import { emptyCounts, waits } from '@engine/index.js';

import {
  formatMelds,
  formatPond,
  formatTiles,
  parseMelds,
  parsePond,
  parseTiles,
} from './notation.js';

export const POSITION_VERSION = 1;

/** One seat at the table, as every other seat sees it. */
export interface PositionSeat {
  /** Melds in engine notation: `"[pon:5*55m@1] <1111z>"`; `""` for none. */
  melds: string;
  /** Pond in order: `"1z' 9m 4pr 5s>2"` (see `notation.ts`); `""` for none. */
  pond: string;
  riichi: boolean;
  /** Ippatsu still live. Only meaningful with `riichi`. */
  ippatsu: boolean;
  score: number;
}

/**
 * How a hand was won, for a scoring question. Everything here is known once the hand is won and
 * not before — ura indicators included, which is why it is not part of the view.
 */
export interface WinSpec {
  tile: TileStr;
  tsumo: boolean;
  riichi: 'none' | 'riichi' | 'double';
  ippatsu?: boolean;
  /** Tsumo on the last live tile. */
  haitei?: boolean;
  /** Ron on the last discard. */
  houtei?: boolean;
  rinshan?: boolean;
  chankan?: boolean;
  tenhou?: boolean;
  chiihou?: boolean;
  /** Revealed only to a riichi winner. `[]` otherwise. */
  uraIndicators: TileStr[];
}

export interface Position {
  v: typeof POSITION_VERSION;
  /** Round wind: 0 East … 3 North. */
  round: Wind;
  /** 1…4 within the round. */
  kyoku: number;
  honba: number;
  riichiSticks: number;
  dealer: Seat;
  /** The learner. */
  seat: Seat;
  /** The learner's concealed tiles, **excluding** `drawn`, in notation: `"123m406p789s11z"`. */
  hand: string;
  drawn: TileStr | null;
  /** In reveal order. */
  doraIndicators: TileStr[];
  wallRemaining: number;
  /** Index === seat. */
  seats: [PositionSeat, PositionSeat, PositionSeat, PositionSeat];
  /** Present on a scoring question only: the hand is `hand` plus `win.tile`. */
  win?: WinSpec;
}

// ---------------------------------------------------------------------------
// PlayerView → Position
// ---------------------------------------------------------------------------

/** The learner's view, trimmed. Throws for a spectator view, which has no hand to decide with. */
export function positionFromView(view: PlayerView): Position {
  const seat = view.mySeat;
  if (seat === null) throw new RangeError('A position needs a seated view');
  const me = view.players[seat];
  if (me?.hand == null) throw new RangeError('A position needs the viewer’s own hand');

  const seats = SEATS.map((s): PositionSeat => {
    const player = view.players[s]!;
    return {
      melds: formatMelds(player.melds),
      pond: formatPond(player.discards),
      riichi: player.riichi !== null,
      ippatsu: player.riichi?.ippatsu === true,
      score: view.scores[s] ?? 0,
    };
  });

  return {
    v: POSITION_VERSION,
    round: view.round,
    kyoku: view.kyoku,
    honba: view.honba,
    riichiSticks: view.riichiSticks,
    dealer: view.dealer,
    seat,
    hand: formatTiles(me.hand),
    drawn: me.drawn,
    doraIndicators: [...view.doraIndicators],
    wallRemaining: view.wallRemaining,
    seats: seats as Position['seats'],
  };
}

// ---------------------------------------------------------------------------
// Position → PlayerView
// ---------------------------------------------------------------------------

function anonymous(seat: Seat, learner: Seat): PlayerInfo {
  return seat === learner
    ? { userId: null, displayName: 'You', avatarId: 'default', isBot: false, botLevel: null }
    : {
        userId: null,
        displayName: `Seat ${String(seat)}`,
        avatarId: 'bot',
        isBot: true,
        botLevel: 'normal',
      };
}

/**
 * A `PlayerView` an analyzer can take. Opponents' hands are `null`, as in any real view; their
 * size is what a seat with that many melds holds between turns, `13 − 3 × melds`.
 */
export function positionToView(position: Position): PlayerView {
  assertPosition(position);
  const learner = position.seat;
  const hand = parseTiles(position.hand);
  const meldsBySeat = position.seats.map((s) => parseMelds(s.melds));
  const pondsBySeat = position.seats.map((s) => parsePond(s.pond));

  const players = SEATS.map((seat): PlayerViewSeat => {
    const mine = seat === learner;
    const melds = meldsBySeat[seat]!;
    const handSize = mine ? hand.length + (position.drawn === null ? 0 : 1) : 13 - 3 * melds.length;
    const info = position.seats[seat];
    return {
      seat,
      player: anonymous(seat, learner),
      handSize,
      hand: mine ? hand : null,
      drawn: mine ? position.drawn : null,
      melds,
      discards: pondsBySeat[seat]!,
      riichi: info.riichi ? { declaredOnTurn: 0, ippatsu: info.ippatsu } : null,
      isTenpaiRevealed: false,
      connection: 'online',
      clockBank: 0,
    };
  });

  const skeleton: PlayerView = {
    seq: 0,
    tableId: 'position',
    config: STANDARD_RULES,
    round: position.round,
    kyoku: position.kyoku,
    honba: position.honba,
    riichiSticks: position.riichiSticks,
    dealer: position.dealer,
    mySeat: learner,
    scores: position.seats.map((s) => s.score),
    wallRemaining: position.wallRemaining,
    doraIndicators: [...position.doraIndicators],
    players,
    phase: 'awaiting-discard',
    turn: learner,
    pendingPrompt: null,
    lastEventSeq: 0,
    myWaits: null,
  };

  const holding = players[learner]!.handSize === 14 - 3 * meldsBySeat[learner]!.length;
  if (!holding) {
    // Not the learner's own turn: the decision is about the last discard on the table.
    const order = discardOrder(skeleton);
    const last = order?.at(-1);
    skeleton.phase = last === undefined ? 'awaiting-draw' : 'awaiting-calls';
    skeleton.turn = last?.seat ?? learner;
  }
  skeleton.myWaits = waitView(
    hand,
    position.drawn,
    meldsBySeat[learner]!.length,
    pondsBySeat[learner]!,
  );
  return skeleton;
}

/**
 * The learner's waits as far as the tiles show them. Temporary furiten is not in a position, so
 * `furiten` here is the permanent kind only. The coach never reads this field; it is filled so a
 * view built from a position renders like a live one.
 */
function waitView(
  hand: readonly TileStr[],
  drawn: TileStr | null,
  meldCount: number,
  pond: readonly { tile: TileStr }[],
): WaitView {
  if (drawn !== null || hand.length !== 13 - 3 * meldCount) {
    return { tiles: [], inMyDiscards: [], furiten: false };
  }
  const counts = emptyCounts();
  for (const tile of hand) counts[tileStrToKind(tile)]!++;
  const kinds = waits(counts, meldCount);
  const discarded = new Set(pond.map((d) => tileStrToKind(d.tile)));
  const inMyDiscards = kinds.filter((kind) => discarded.has(kind)).map(kindToStr);
  return { tiles: kinds.map(kindToStr), inMyDiscards, furiten: inMyDiscards.length > 0 };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Every problem with a position, or `[]`. Checks shape (seats, sizes) and physics: no fifth copy
 * of a face, no second red five, a hand of a size a decision can have.
 */
export function positionProblems(position: Position): string[] {
  const problems: string[] = [];
  if (position.v !== POSITION_VERSION) problems.push(`unknown version ${String(position.v)}`);
  if (!isSeat(position.seat)) problems.push('seat is not 0–3');
  if (!isSeat(position.dealer)) problems.push('dealer is not 0–3');
  if (![0, 1, 2, 3].includes(position.round)) problems.push('round wind is not 0–3');
  if (position.seats?.length !== 4) {
    problems.push('there must be four seats');
    return problems;
  }

  const counts = new Array<number>(TILE_KIND_COUNT).fill(0);
  const reds = new Map<TileKind, number>();
  const plainFives = new Map<TileKind, number>();
  const see = (tile: TileStr): void => {
    const kind = tileStrToKind(tile);
    counts[kind]!++;
    if (isRedTileStr(tile)) reds.set(kind, (reds.get(kind) ?? 0) + 1);
    else if (RED_FIVE_KINDS.includes(kind)) plainFives.set(kind, (plainFives.get(kind) ?? 0) + 1);
  };

  let hand: TileStr[] = [];
  let myMelds = 0;
  try {
    hand = parseTiles(position.hand);
    hand.forEach(see);
    if (position.drawn !== null) {
      if (!isTileStr(position.drawn))
        problems.push(`drawn tile ${String(position.drawn)} is not a tile`);
      else see(position.drawn);
    }
    if (position.win !== undefined && !winIsOnTable(position)) see(position.win.tile);
    position.doraIndicators.forEach(see);
    position.win?.uraIndicators.forEach(see);
    position.seats.forEach((s, seat) => {
      const melds = parseMelds(s.melds);
      if (seat === position.seat) myMelds = melds.length;
      for (const meld of melds) meld.tiles.forEach(see);
      for (const discard of parsePond(s.pond)) if (discard.calledBy === null) see(discard.tile);
    });
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return problems;
  }

  counts.forEach((n, kind) => {
    if (n > COPIES_PER_KIND) problems.push(`${String(n)} copies of ${kindToStr(kind)}`);
  });
  for (const [kind, n] of reds) {
    if (!RED_FIVE_KINDS.includes(kind) || n > 1)
      problems.push(`${String(n)} red ${kindToStr(kind)}`);
  }
  // One of each five is the red one (the ruleset's red fives), so only three plain copies exist.
  for (const [kind, n] of plainFives) {
    if (n > COPIES_PER_KIND - 1) problems.push(`${String(n)} plain ${kindToStr(kind)}: one is red`);
  }

  const size =
    hand.length + (position.drawn === null ? 0 : 1) + (position.win === undefined ? 0 : 1);
  const closedSize = 13 - 3 * myMelds;
  if (size !== closedSize && size !== closedSize + 1) {
    problems.push(
      `the hand holds ${String(size)} tiles; with ${String(myMelds)} melds it must hold ${String(closedSize)} or ${String(closedSize + 1)}`,
    );
  }
  return problems;
}

/**
 * Whether a ron's winning tile is already on the table, so must not be counted twice: a ron is on a
 * discard that still sits last in its pond, a chankan on the tile just added to a kan.
 */
function winIsOnTable(position: Position): boolean {
  const win = position.win;
  if (win === undefined || win.tsumo) return false;
  const kind = tileStrToKind(win.tile);
  return position.seats.some((s) => {
    const last = parsePond(s.pond).at(-1);
    if (last !== undefined && last.calledBy === null && tileStrToKind(last.tile) === kind) {
      return true;
    }
    return (
      win.chankan === true &&
      parseMelds(s.melds).some(
        (meld) => meld.type === 'shouminkan' && tileStrToKind(meld.tiles[0]!) === kind,
      )
    );
  });
}

/** Throws the first problem {@link positionProblems} finds. */
export function assertPosition(position: Position): void {
  const problems = positionProblems(position);
  if (problems.length > 0) throw new RangeError(`Invalid position: ${problems.join('; ')}`);
}

// ---------------------------------------------------------------------------
// Text form, for a prompt
// ---------------------------------------------------------------------------

const WIND_NAMES = ['East', 'South', 'West', 'North'] as const;

/** A seat's wind this hand. */
export function windName(seat: Seat, dealer: Seat): string {
  return WIND_NAMES[(seat - dealer + 4) % 4]!;
}

function seatLabel(position: Position, seat: Seat): string {
  const wind = windName(seat, position.dealer);
  return `${wind} (seat ${String(seat)}${seat === position.seat ? ', you' : ''})`;
}

/**
 * The position as a plain-text block: every number a prompt needs, in the same notation the
 * coach's templates use, and seats named by wind (the way players talk), with "you" marked.
 */
export function positionToText(position: Position): string {
  const lines: string[] = [];
  const dora = position.doraIndicators
    .map(
      (indicator) =>
        `${indicator} (dora ${kindToStr(doraFromIndicatorKind(tileStrToKind(indicator)))})`,
    )
    .join(', ');
  lines.push(
    `Round: ${WIND_NAMES[position.round]!} ${String(position.kyoku)}, honba ${String(position.honba)}, riichi sticks ${String(position.riichiSticks)}.`,
  );
  lines.push(
    `You sit ${windName(position.seat, position.dealer)}${position.seat === position.dealer ? ' (dealer)' : ''}.`,
  );
  lines.push(
    `Dora indicators: ${dora}. Tiles left in the wall: ${String(position.wallRemaining)}.`,
  );
  lines.push(
    `Your hand: ${position.hand}${position.drawn === null ? '' : `, drew ${position.drawn}`}` +
      (position.win === undefined
        ? ''
        : `, won on ${position.win.tile} by ${position.win.tsumo ? 'tsumo' : 'ron'}`),
  );
  for (const seat of SEATS) {
    const info = position.seats[seat];
    const parts = [`${String(info.score)} points`];
    if (info.riichi) parts.push(info.ippatsu ? 'in riichi (ippatsu live)' : 'in riichi');
    if (info.melds !== '') parts.push(`melds ${info.melds}`);
    parts.push(`pond ${info.pond === '' ? '(empty)' : info.pond}`);
    lines.push(`${seatLabel(position, seat)}: ${parts.join('; ')}.`);
  }
  lines.push(
    "Notation: 0m/0p/0s are red fives; 1z–7z are East, South, West, North, Haku, Hatsu, Chun. In a pond, ' is tsumogiri, r the riichi tile, >n called by seat n. In a meld, * marks the called tile and @n its source seat.",
  );
  return lines.join('\n');
}
