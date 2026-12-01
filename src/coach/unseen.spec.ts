/**
 * M2.2 — unseen tiles, counted from the learner's view only (A15).
 *
 * Each fixture says where every visible copy of the counted face sits, so the number can be
 * checked by eye: unseen = 4 − (own hand + own melds + every pond's uncalled tiles + every meld +
 * dora indicators).
 */

import { describe, expect, it } from 'vitest';

import { tileStrToKind } from '@contracts/tiles.js';
import type { TileStr } from '@contracts/tiles.js';

import { seenCounts, unseenCounts } from './unseen.js';
import { viewOf } from './testkit.js';
import type { PositionSpec } from './testkit.js';

function unseen(spec: PositionSpec, tile: TileStr): number {
  return unseenCounts(viewOf(spec))[tileStrToKind(tile)]!;
}

describe('unseenCounts', () => {
  it('counts the learner’s own hand and drawn tile', () => {
    // 1m: one in hand → 3. 5p: one in hand → 3. 3p: none anywhere → 4. 9s: two in hand, one drawn → 1.
    const spec = { hand: '123456789m99s15p', drawn: '9s' as const };
    expect(unseen(spec, '1m')).toBe(3);
    expect(unseen(spec, '5p')).toBe(3);
    expect(unseen(spec, '3p')).toBe(4);
    expect(unseen(spec, '9s')).toBe(1);
  });

  it('counts every pond and the dora indicators', () => {
    // 1m: three in hand + the indicator → 0. 7z: one in South's pond, one in West's → 2.
    const spec: PositionSpec = {
      hand: '1112345678999m',
      dora: ['1m'],
      seats: { 1: { pond: '7z 3p' }, 2: { pond: "7z'" } },
    };
    expect(unseen(spec, '1m')).toBe(0);
    expect(unseen(spec, '7z')).toBe(2);
    expect(unseen(spec, '3p')).toBe(3);
  });

  it('counts a called discard once, in the meld that took it', () => {
    // East threw 3p and West pon'd it: three 3p are visible (the meld), not four.
    const spec: PositionSpec = {
      hand: '123456789m1239s',
      seats: { 0: { pond: '1z 3p>2' }, 2: { melds: '[pon:3*33p@0]' } },
    };
    expect(seenCounts(viewOf(spec))[tileStrToKind('3p')]).toBe(3);
    expect(unseen(spec, '3p')).toBe(1);
  });

  it('counts an ankan’s four tiles: they are public', () => {
    const spec: PositionSpec = { hand: '123456789m1239s', seats: { 3: { melds: '<5555z>' } } };
    expect(unseen(spec, '5z')).toBe(0);
  });

  it('counts a red five as its face', () => {
    // A red 5p in hand and a plain 5p in a pond: two 5p seen.
    const spec: PositionSpec = { hand: '123456789m0p123s', seats: { 1: { pond: '5p' } } };
    expect(unseen(spec, '5p')).toBe(2);
    expect(unseen(spec, '0p')).toBe(2);
  });

  it('never counts another seat’s concealed tiles unless the view says they were revealed', () => {
    const view = viewOf({ hand: '123456789m1239s' });
    // A view that carries an opponent's hand by mistake must not leak it into a count.
    view.players[1]!.hand = ['5z', '5z', '5z'];
    expect(unseenCounts(view)[tileStrToKind('5z')]).toBe(4);
    // After an exhaustive draw, a tenpai hand is face up: then it is genuinely seen.
    view.players[1]!.isTenpaiRevealed = true;
    expect(unseenCounts(view)[tileStrToKind('5z')]).toBe(1);
  });

  it('refuses a spectator view: there is no learner to count for', () => {
    const view = viewOf({ hand: '123456789m1239s' });
    view.mySeat = null;
    expect(() => unseenCounts(view)).toThrow(/spectator/);
  });
});
