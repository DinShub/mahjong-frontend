/**
 * M3.1 — problem IDs: `seed:actionIndex:seat:type` for self-play, `onesuit:seed:waits` for M3.2's
 * hands. The ID is all a problem needs to come back (AC-D3), so it must round-trip and refuse
 * anything that is not one.
 */

import { describe, expect, it } from 'vitest';

import {
  formatProblemId,
  isDifficulty,
  isDrillSource,
  isDrillType,
  parseProblemId,
} from './drill.js';
import type { ProblemRef } from './drill.js';

describe('problem IDs', () => {
  it('round-trips a self-play reference', () => {
    const ref: ProblemRef = {
      kind: 'selfplay',
      seed: '3f2a9c01be44-2',
      actionIndex: 57,
      seat: 3,
      type: 'defense',
    };
    const id = formatProblemId(ref);
    expect(id).toBe('3f2a9c01be44-2:57:3:defense');
    expect(parseProblemId(id)).toEqual(ref);
  });

  it('reads from the right, so a seed may hold a colon', () => {
    expect(parseProblemId('a:b:0:0:waits')).toEqual({
      kind: 'selfplay',
      seed: 'a:b',
      actionIndex: 0,
      seat: 0,
      type: 'waits',
    });
  });

  it('round-trips a one-suit reference', () => {
    const id = formatProblemId({ kind: 'one-suit', seed: 'x-os2', type: 'waits' });
    expect(id).toBe('onesuit:x-os2:waits');
    expect(parseProblemId(id)).toEqual({ kind: 'one-suit', seed: 'x-os2', type: 'waits' });
  });

  it.each([
    '',
    'seed',
    'seed:1:2',
    'seed:1:4:waits',
    'seed:-1:0:waits',
    'seed:1.5:0:waits',
    'seed:1:0:push-fold',
    ':1:0:waits',
    'onesuit::waits',
    'onesuit:12:0:efficiency',
  ])('refuses %j', (id) => {
    expect(() => parseProblemId(id)).toThrow(SyntaxError);
  });

  // S05 review (R5): `Number()` read all of these as seats 0–3, so one position had many IDs.
  it.each(['', ' ', '+1', ' 2', '1.0', '0x1', '-0', '00', '3e0'])(
    'refuses the seat %j, which is not how an ID writes one',
    (seat) => {
      expect(() => parseProblemId(`seed:40:${seat}:waits`)).toThrow(SyntaxError);
    },
  );

  it.each(['+40', '040', '4e1', ' 40', '40.0'])('refuses the action index %j', (action) => {
    expect(() => parseProblemId(`seed:${action}:1:waits`)).toThrow(SyntaxError);
  });
});

describe('type guards', () => {
  it('know the four types, three difficulties and three sources', () => {
    expect(['efficiency', 'waits', 'scoring', 'defense'].every(isDrillType)).toBe(true);
    expect(isDrillType('mixed')).toBe(false);
    expect(isDrillType(3)).toBe(false);
    expect(['easy', 'normal', 'hard'].every(isDifficulty)).toBe(true);
    expect(isDifficulty('expert')).toBe(false);
    expect(['generated', 'mistakes', 'curated'].every(isDrillSource)).toBe(true);
    expect(isDrillSource(null)).toBe(false);
  });
});
