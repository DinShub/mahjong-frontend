/**
 * Waits: is this 13-tile hand tenpai, and on exactly what?
 *
 * Spec: `SPEC.md` §6.2, exact. The engine's `waits()` decides; nothing here second-guesses it.
 * That includes the Tenhou edge case of a hand "waiting" on a face it holds four of (karaten):
 * the engine calls it tenpai, so the coach does too, and flags the wait dead because nothing is
 * left to win on. A wait whose every copy is visible is the same: still a wait, flagged *dead*.
 *
 * For each wait the card shows every decomposition that completes with it, and the shapes it
 * completes (ryanmen, kanchan, …), which is what makes a nobetan or an entotsu legible.
 */

import { kindToStr, rankOfKind, suitOfKind, tileStrToKind } from '@contracts/tiles.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { cloneCounts, decompose, parseHand, readingsOf, waits } from '@engine/index.js';
import type { Block, Decomposition, Meld } from '@engine/index.js';

import { learnerHand, restingSize } from './hand.js';
import { formatMelds } from './notation.js';
import { unseenCounts } from './unseen.js';
import type { WaitRow, WaitShape, WaitsAnswer, WaitsTable, WaitsVerdict } from './verdict.js';

function blockText(block: Block): string {
  const kind = block.kind;
  const suit = suitOfKind(kind);
  const rank = rankOfKind(kind);
  let ranks: string;
  switch (block.type) {
    case 'shuntsu':
      ranks = `${String(rank)}${String(rank + 1)}${String(rank + 2)}`;
      break;
    case 'koutsu':
      ranks = String(rank).repeat(3);
      break;
    case 'kantsu':
      ranks = String(rank).repeat(4);
      break;
    case 'pair':
      ranks = String(rank).repeat(2);
      break;
  }
  const text = `${ranks}${suit}`;
  if (!block.fromMeld) return text;
  return block.open ? `[${text}]` : `<${text}>`;
}

/** One decomposition as blocks, melds first, then sets in kind order, then the pair. */
export function decompositionText(decomposition: Decomposition): string {
  if (decomposition.form === 'kokushi') {
    return `kokushi (pair ${kindToStr(decomposition.pairKind)})`;
  }
  const blocks = [...decomposition.blocks].sort(
    (a, b) =>
      Number(b.fromMeld) - Number(a.fromMeld) ||
      Number(a.type === 'pair') - Number(b.type === 'pair') ||
      a.kind - b.kind,
  );
  const text = blocks.map(blockText).join(' ');
  return decomposition.form === 'chiitoi' ? `chiitoitsu: ${text}` : text;
}

/** Engine melds for the learner's wire melds — `decompose` works on physical tiles. */
function engineMelds(view: PlayerView): Meld[] {
  const hand = learnerHand(view);
  const source = formatMelds(hand.melds);
  return source === '' ? [] : parseHand(source).melds;
}

/** The full answer for a 13-tile hand. */
export function analyzeWaits(view: PlayerView): WaitsTable {
  const hand = learnerHand(view);
  if (hand.tiles.length !== restingSize(hand.meldCount)) {
    throw new RangeError(
      `Waits needs a hand between turns (${String(restingSize(hand.meldCount))} tiles), got ${String(hand.tiles.length)}`,
    );
  }
  const unseen = unseenCounts(view);
  const melds = engineMelds(view);
  const kinds = waits(cloneCounts(hand.counts), hand.meldCount);

  const rows = kinds.map((kind): WaitRow => {
    const complete = cloneCounts(hand.counts);
    complete[kind]!++;
    const decompositions = decompose(complete, melds);
    const shapes = new Set<WaitShape>();
    for (const decomposition of decompositions) {
      for (const reading of readingsOf(decomposition, kind)) shapes.add(reading.waitType);
    }
    const left = unseen[kind]!;
    return {
      tile: kindToStr(kind),
      left,
      dead: left === 0,
      decompositions: [...new Set(decompositions.map(decompositionText))],
      shapes: SHAPE_ORDER.filter((shape) => shapes.has(shape)),
    };
  });
  return { tenpai: rows.length > 0, waits: rows };
}

const SHAPE_ORDER: readonly WaitShape[] = ['ryanmen', 'kanchan', 'penchan', 'shanpon', 'tanki'];

/** The answer the analysis says is right. */
export function waitsAnswerOf(table: WaitsTable): WaitsAnswer {
  return table.tenpai ? table.waits.map((row) => row.tile) : 'not-tenpai';
}

function sameAnswer(a: WaitsAnswer, b: WaitsAnswer): boolean {
  if (a === 'not-tenpai' || b === 'not-tenpai') return a === b;
  const kinds = (answer: readonly TileStr[]): string =>
    [...new Set(answer.map(tileStrToKind))].sort((x, y) => x - y).join(',');
  return kinds(a) === kinds(b);
}

/** Right only when the learner names exactly the winning faces, or *not tenpai* when it is not. */
export function gradeWaits(table: WaitsTable, chosen: WaitsAnswer): WaitsVerdict {
  const answer = waitsAnswerOf(table);
  const correct = sameAnswer(chosen, answer);
  const reasons: string[] = [];
  if (!table.tenpai) {
    reasons.push('the hand is not tenpai: no tile completes it');
  } else {
    const picked = new Set(chosen === 'not-tenpai' ? [] : chosen.map(tileStrToKind));
    const wanted = new Set(table.waits.map((row) => tileStrToKind(row.tile)));
    const missed = [...wanted].filter((kind) => !picked.has(kind)).map(kindToStr);
    const extra = [...picked].filter((kind) => !wanted.has(kind)).map(kindToStr);
    if (chosen === 'not-tenpai') reasons.push(`the hand is tenpai on ${listTiles(answer)}`);
    if (missed.length > 0) reasons.push(`missed ${missed.join(', ')}`);
    if (extra.length > 0) reasons.push(`${extra.join(', ')} does not complete the hand`);
    const dead = table.waits.filter((row) => row.dead).map((row) => row.tile);
    if (dead.length > 0) reasons.push(`${dead.join(', ')}: every copy is visible (dead wait)`);
  }
  return {
    kind: 'waits',
    basis: 'exact',
    grade: correct ? 'correct' : 'wrong',
    chosen,
    ...(correct ? {} : { better: answer }),
    table,
    reasons,
  };
}

function listTiles(answer: WaitsAnswer): string {
  return answer === 'not-tenpai' ? 'nothing' : answer.join(', ');
}
