/**
 * How many copies of each face the learner has not seen.
 *
 * Spec: `SPEC.md` §6.1 and A15. *Unseen = 4 − copies visible in the learner's view*: their own
 * hand and melds, every pond, every open meld, and the dora indicators. Every ukeire count, every
 * dead-wait flag and every one-chance reason in the coach divides by this, so it is computed in
 * exactly one place, from exactly one input.
 *
 * The input is a `PlayerView` and nothing else (A15). A view cannot hold another seat's concealed
 * tiles — except after an exhaustive draw, when tenpai hands are shown face up, and then they are
 * genuinely visible. Even so, this counts another seat's tiles **only** when the view says they
 * were revealed: a hand-built view that carried them by mistake would otherwise leak them into
 * every verdict silently.
 */

import { COPIES_PER_KIND, TILE_KIND_COUNT, tileStrToKind } from '@contracts/tiles.js';
import type { TileKind, TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { emptyCounts } from '@engine/index.js';
import type { TileCounts } from '@engine/index.js';

/** Copies of each kind the viewer can see, from every source the view legitimately shows. */
export function seenCounts(view: PlayerView): TileCounts {
  const seat = view.mySeat;
  if (seat === null) throw new RangeError('Unseen tiles are counted from a seat, not a spectator');

  const counts = emptyCounts();
  const add = (tile: TileStr): void => {
    counts[tileStrToKind(tile)]!++;
  };

  for (const player of view.players) {
    if (player.seat === seat || player.isTenpaiRevealed) {
      for (const tile of player.hand ?? []) add(tile);
      if (player.drawn !== null) add(player.drawn);
    }
    for (const meld of player.melds) for (const tile of meld.tiles) add(tile);
    // A called discard is counted once, in the meld that took it.
    for (const discard of player.discards) if (discard.calledBy === null) add(discard.tile);
  }
  for (const indicator of view.doraIndicators) add(indicator);
  return counts;
}

/** `4 − seen` per kind, floored at 0. Index === kind. */
export function unseenCounts(view: PlayerView): TileCounts {
  const seen = seenCounts(view);
  const unseen = emptyCounts();
  for (let kind = 0; kind < TILE_KIND_COUNT; kind++) {
    unseen[kind] = Math.max(0, COPIES_PER_KIND - seen[kind]!);
  }
  return unseen;
}

/** Unseen copies of one kind. */
export function unseenOf(unseen: TileCounts, kind: TileKind): number {
  return unseen[kind]!;
}
