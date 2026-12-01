/**
 * Writing tiles, melds and ponds as text, and reading them back.
 *
 * Spec: `SPEC.md` §5.4 — a `Position` keeps its hand and melds "in `docs/04-game-engine.md` §6
 * notation". The engine already *reads* that notation (`parseHand`); this file is the writer, plus
 * one small extension the engine never needed: a notation for a pond.
 *
 * ```
 * hand     "123m4067p11z"           concealed tiles, by suit, red five as 0
 * melds    "[chi:4*56p@3] <1111z>"  the engine's meld notation: '*' the called tile, '@n' its source
 * pond     "1z' 9m 4pr 5s>2"        one token per discard, in order:
 *                                     '  tsumogiri   r  the riichi declaration   >n  called by seat n
 * ```
 *
 * Round-tripping is the contract: `formatX(parseX(s))` and `parseX(formatX(x))` give back what
 * they were given. `position.spec.ts` holds that over a thousand self-play views.
 */

import { isSeat } from '@contracts/actions.js';
import { compareTileStr, isTileStr, tileIdToStr } from '@contracts/tiles.js';
import type { DiscardWire, MeldWire, Seat } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';

import { meldToWire, parseHand } from '@engine/index.js';

const SUIT_ORDER = ['m', 'p', 's', 'z'] as const;

/** `["1m","2m","0p","5p","1z"]` → `"12m05p1z"`. Sorted first, so equal hands write equally. */
export function formatTiles(tiles: readonly TileStr[]): string {
  const sorted = [...tiles].sort(compareTileStr);
  let out = '';
  for (const suit of SUIT_ORDER) {
    const ranks = sorted.filter((tile) => tile[1] === suit).map((tile) => tile[0]);
    if (ranks.length > 0) out += `${ranks.join('')}${suit}`;
  }
  return out;
}

/** Tiles in written order, without sorting — for a meld, whose order carries `calledIndex`. */
function formatRun(tiles: readonly TileStr[], marked: number | null): string {
  let out = '';
  let suit: string | null = null;
  tiles.forEach((tile, index) => {
    if (suit !== null && tile[1] !== suit) out += suit;
    suit = tile[1]!;
    out += tile[0]!;
    if (index === marked) out += '*';
  });
  return suit === null ? out : out + suit;
}

/** The inverse of {@link formatTiles}. Strict: anything that is not a tile throws. */
export function parseTiles(source: string): TileStr[] {
  const parsed = parseHand(source);
  if (parsed.melds.length > 0 || parsed.winningTile !== null) {
    throw new SyntaxError(`Expected bare tiles, got: ${source}`);
  }
  return parsed.concealed.map(tileIdToStr);
}

/** One meld in the engine's notation: `[pon:5*55m@1]`, `<1111z>`. */
export function formatMeld(meld: MeldWire): string {
  if (meld.type === 'ankan') return `<${formatRun(meld.tiles, null)}>`;
  const from = meld.from === null ? '' : `@${String(meld.from)}`;
  return `[${meld.type}:${formatRun(meld.tiles, meld.calledIndex)}${from}]`;
}

export function formatMelds(melds: readonly MeldWire[]): string {
  return melds.map(formatMeld).join(' ');
}

/** Melds from notation, through the engine's own parser so the two can never disagree. */
export function parseMelds(source: string): MeldWire[] {
  if (source.trim() === '') return [];
  const parsed = parseHand(source);
  if (parsed.concealed.length > 0 || parsed.winningTile !== null) {
    throw new SyntaxError(`Expected melds only, got: ${source}`);
  }
  return parsed.melds.map(meldToWire);
}

/** One discard: the tile, then `'` (tsumogiri), `r` (riichi declaration), `>n` (called by n). */
export function formatDiscard(discard: DiscardWire): string {
  let out: string = discard.tile;
  if (discard.tsumogiri) out += "'";
  if (discard.riichiDeclaration) out += 'r';
  if (discard.calledBy !== null) out += `>${String(discard.calledBy)}`;
  return out;
}

export function formatPond(pond: readonly DiscardWire[]): string {
  return pond.map(formatDiscard).join(' ');
}

const DISCARD_TOKEN = /^([0-9][mpsz])((?:'|r|>[0-3])*)$/;

/** The inverse of {@link formatPond}. Flags may come in any order; each at most once. */
export function parsePond(source: string): DiscardWire[] {
  const tokens = source.split(/\s+/).filter((token) => token !== '');
  return tokens.map((token) => {
    const match = DISCARD_TOKEN.exec(token);
    const tile = match?.[1];
    if (match === null || tile === undefined || !isTileStr(tile)) {
      throw new SyntaxError(`Not a discard: '${token}'`);
    }
    const flags = match[2] ?? '';
    const tsumogiri = countOf(flags, "'");
    const riichi = countOf(flags, 'r');
    const called = /[>]([0-3])/.exec(flags);
    if (tsumogiri > 1 || riichi > 1 || countOf(flags, '>') > 1) {
      throw new SyntaxError(`A flag repeats in: '${token}'`);
    }
    const calledBy = called === null ? null : Number(called[1]);
    if (calledBy !== null && !isSeat(calledBy)) throw new SyntaxError(`Not a seat in '${token}'`);
    return {
      tile,
      tsumogiri: tsumogiri === 1,
      riichiDeclaration: riichi === 1,
      calledBy: calledBy as Seat | null,
    };
  });
}

function countOf(text: string, ch: string): number {
  let n = 0;
  for (const c of text) if (c === ch) n++;
  return n;
}
