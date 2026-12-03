/**
 * M3.2 — one-suit tenpai hands for hard waits. Each must be a legal position, all one suit, tenpai
 * on at least three faces with none of them a face it holds four of, and the seed alone must
 * rebuild it.
 */

import { describe, expect, it } from 'vitest';

import { tileStrToKind } from '@contracts/tiles.js';

import { emptyCounts, waits } from '@engine/index.js';

import { modelAnswer, gradeDrill } from './drill-grade.js';
import { parseTiles } from './notation.js';
import { oneSuitHand, oneSuitProblem } from './one-suit.js';
import { positionProblems } from './position.js';

const SEEDS = Array.from({ length: 40 }, (_unused, i) => `os-spec-${String(i)}`);

describe('oneSuitHand', () => {
  it.each(SEEDS)('%s: thirteen tiles of one suit, tenpai on 3+ live faces', (seed) => {
    const hand = oneSuitHand(seed);
    expect(hand.tiles).toHaveLength(13);
    expect(new Set(hand.tiles.map((tile) => tile[1]))).toEqual(new Set([hand.suit]));

    const counts = emptyCounts();
    for (const tile of hand.tiles) counts[tileStrToKind(tile)]!++;
    const kinds = waits(counts, 0);
    expect(kinds.length).toBeGreaterThanOrEqual(3);
    expect(kinds.length).toBe(hand.waits.length);
    for (const kind of kinds) expect(counts[kind]).toBeLessThan(4);
  });

  it('a fourth five is the red one', () => {
    // Some seed in a few hundred deals four fives of its suit.
    const withFour = Array.from({ length: 400 }, (_unused, i) => oneSuitHand(`five-${String(i)}`))
      .map((hand) => hand.tiles)
      .find((tiles) => tiles.filter((t) => t[0] === '5' || t[0] === '0').length === 4);
    expect(withFour).toBeDefined();
    expect(withFour!.filter((t) => t[0] === '0')).toHaveLength(1);
  });
});

describe('oneSuitProblem', () => {
  it('is a legal, answerable waits position the seed rebuilds', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const problem = oneSuitProblem(seed);
      expect(problem.id).toBe(`onesuit:${seed}:waits`);
      expect(problem.type).toBe('waits');
      expect(problem.difficulty).toBe('hard');
      expect(positionProblems(problem.position)).toEqual([]);
      expect(problem.position.drawn).toBeNull();
      expect(parseTiles(problem.position.hand)).toHaveLength(13);
      expect(problem.position.doraIndicators[0]![1]).toBe('z');
      expect(gradeDrill(problem, modelAnswer(problem)).correct).toBe(true);
      expect(oneSuitProblem(seed)).toEqual(problem);
    }
  });
});
