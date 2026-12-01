/**
 * Fixture builders for the coach's specs: a position from a few lines of notation.
 *
 * Every field defaults to the quietest value: seat 0 is East and the dealer, nobody has melds,
 * ponds are empty, nobody is in riichi, and **there are no dora indicators** unless a fixture
 * names them — so an unseen count in a fixture is exactly what the fixture shows.
 */

import { SEATS } from '@contracts/actions.js';
import type { Seat, Wind } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { POSITION_VERSION, positionToView } from './position.js';
import type { Position, PositionSeat, WinSpec } from './position.js';

export interface PositionSpec {
  /** The learner's concealed tiles, without the drawn one. */
  hand: string;
  drawn?: TileStr;
  seat?: Seat;
  dealer?: Seat;
  round?: Wind;
  dora?: TileStr[];
  wallRemaining?: number;
  /** Per seat: melds, pond, riichi, score. Index === seat. */
  seats?: Partial<Record<Seat, Partial<PositionSeat>>>;
  win?: WinSpec;
}

export function position(spec: PositionSpec): Position {
  const seats = SEATS.map((seat): PositionSeat => ({
    melds: '',
    pond: '',
    riichi: false,
    ippatsu: false,
    score: 25_000,
    ...spec.seats?.[seat],
  }));
  return {
    v: POSITION_VERSION,
    round: spec.round ?? 0,
    kyoku: 1,
    honba: 0,
    riichiSticks: seats.filter((s) => s.riichi).length,
    dealer: spec.dealer ?? 0,
    seat: spec.seat ?? 0,
    hand: spec.hand,
    drawn: spec.drawn ?? null,
    doraIndicators: spec.dora ?? [],
    wallRemaining: spec.wallRemaining ?? 50,
    seats: seats as Position['seats'],
    ...(spec.win === undefined ? {} : { win: spec.win }),
  };
}

/** The view an analyzer takes, for a fixture. */
export function viewOf(spec: PositionSpec): PlayerView {
  return positionToView(position(spec));
}
