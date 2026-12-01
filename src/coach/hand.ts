/**
 * The learner's own tiles, read out of a view once, in the forms the analyzers need.
 */

import { tileStrToKind } from '@contracts/tiles.js';
import type { MeldWire, Seat } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView, PlayerViewSeat } from '@contracts/views.js';

import { emptyCounts } from '@engine/index.js';
import type { TileCounts } from '@engine/index.js';

export interface LearnerHand {
  seat: Seat;
  me: PlayerViewSeat;
  /** Concealed tiles, the drawn tile included. */
  tiles: TileStr[];
  /** The same, by kind. */
  counts: TileCounts;
  melds: MeldWire[];
  meldCount: number;
  /** No meld but ankan. */
  closed: boolean;
}

export function countTiles(tiles: readonly TileStr[]): TileCounts {
  const counts = emptyCounts();
  for (const tile of tiles) counts[tileStrToKind(tile)]!++;
  return counts;
}

export function learnerHand(view: PlayerView): LearnerHand {
  const seat = view.mySeat;
  if (seat === null) throw new RangeError('The coach analyses a seat, not a spectator view');
  const me = view.players[seat];
  if (me?.hand == null) throw new RangeError('The view does not show the learner’s hand');
  const tiles = me.drawn === null ? [...me.hand] : [...me.hand, me.drawn];
  return {
    seat,
    me,
    tiles,
    counts: countTiles(tiles),
    melds: me.melds,
    meldCount: me.melds.length,
    closed: me.melds.every((meld) => meld.type === 'ankan'),
  };
}

/** The size a hand is between turns: 13, less three per meld (a kan's fourth tile is replaced). */
export function restingSize(meldCount: number): number {
  return 13 - 3 * meldCount;
}
