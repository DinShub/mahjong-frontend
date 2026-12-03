/**
 * M3.10 — the Leitner boxes: 1, 3, 7, 16, 35 days; a wrong answer back to box 1; a right one from
 * box 5 retires the card as mastered (`SPEC.md` §7.2).
 */

import { describe, expect, it } from 'vitest';

import { LEITNER_DAYS } from './constants.js';
import {
  DAY_MS,
  cardIdFor,
  dueAfter,
  dueCards,
  intervalDays,
  isDue,
  recordMistake,
  reviewCard,
} from './srs.js';
import type { CardInput, SrsCard } from './srs.js';
import { position } from './testkit.js';

const T0 = Date.UTC(2026, 11, 3, 9, 0, 0);

const input: CardInput = {
  drillType: 'efficiency',
  position: position({ hand: '34m46p89s11122z55z', drawn: '5z' }),
  origin: { kind: 'drill', problemId: 'abc-0:23:1:efficiency', source: 'generated' },
};

describe('cards', () => {
  it('one id per origin', () => {
    expect(cardIdFor(input.origin)).toBe('drill:abc-0:23:1:efficiency');
    expect(cardIdFor({ kind: 'curated', setId: 'fu-counting', itemId: 'seven-pairs' })).toBe(
      'curated:fu-counting:seven-pairs',
    );
    expect(cardIdFor({ kind: 'game', gameId: 'g1', actionIndex: 40 })).toBe('game:g1:40');
  });

  it('the intervals are 1, 3, 7, 16 and 35 days', () => {
    expect(LEITNER_DAYS).toEqual([1, 3, 7, 16, 35]);
    expect([1, 2, 3, 4, 5].map((box) => intervalDays(box as SrsCard['box']))).toEqual([
      1, 3, 7, 16, 35,
    ]);
  });

  it('a mistake makes a card in box 1, due the next day and not before (AC-D5)', () => {
    const card = recordMistake(undefined, input, T0);
    expect(card).toMatchObject({ id: 'drill:abc-0:23:1:efficiency', box: 1, mastered: false });
    expect(card.dueAt).toBe(dueAfter(T0, 1));
    expect(card.history).toEqual([]);
    expect(isDue(card, dueAfter(T0, 1) - 1)).toBe(false);
    expect(isDue(card, dueAfter(T0, 1))).toBe(true);
    // Never sooner than the calendar day after, never later than 24 hours on.
    expect(card.dueAt).toBeGreaterThan(T0);
    expect(card.dueAt).toBeLessThanOrEqual(T0 + DAY_MS);
  });

  it('due tomorrow means from the start of tomorrow, where the learner is (S05)', () => {
    // Local times, so the test holds in any time zone.
    const lateEvening = new Date(2026, 11, 3, 22, 30).getTime();
    const card = recordMistake(undefined, input, lateEvening);
    expect(card.dueAt).toBe(new Date(2026, 11, 4, 0, 0).getTime());
    expect(isDue(card, new Date(2026, 11, 4, 8, 0).getTime())).toBe(true);
    expect(isDue(card, new Date(2026, 11, 3, 23, 59).getTime())).toBe(false);
    // Three days on is a calendar date too, across a month's end.
    expect(dueAfter(new Date(2026, 0, 30, 1, 0).getTime(), 3)).toBe(
      new Date(2026, 1, 2, 0, 0).getTime(),
    );
  });

  it('a second mistake on the same origin resets that card, keeping its history', () => {
    const first = reviewCard(recordMistake(undefined, input, T0), true, T0 + DAY_MS);
    expect(first.box).toBe(2);
    const again = recordMistake(first, input, T0 + 2 * DAY_MS);
    expect(again).toMatchObject({ id: first.id, box: 1, createdAt: T0 });
    expect(again.dueAt).toBe(dueAfter(T0 + 2 * DAY_MS, 1));
    expect(again.history.map((h) => [h.correct, h.box])).toEqual([
      [true, 1],
      [false, 2],
    ]);
  });

  it('right answers climb the boxes on schedule, and box 5 right retires it', () => {
    let card = recordMistake(undefined, input, T0);
    let now = card.dueAt;
    for (const [box, days] of [
      [2, 3],
      [3, 7],
      [4, 16],
      [5, 35],
    ] as const) {
      card = reviewCard(card, true, now);
      expect(card.box).toBe(box);
      expect(card.dueAt).toBe(dueAfter(now, days));
      now = card.dueAt;
    }
    card = reviewCard(card, true, now);
    expect(card.mastered).toBe(true);
    expect(isDue(card, now + 1000 * DAY_MS)).toBe(false);
    expect(card.history).toHaveLength(5);
  });

  it('a wrong answer sends any box back to box 1', () => {
    let card = recordMistake(undefined, input, T0);
    card = reviewCard(card, true, card.dueAt);
    card = reviewCard(card, true, card.dueAt);
    expect(card.box).toBe(3);
    const at = card.dueAt;
    card = reviewCard(card, false, at);
    expect(card).toMatchObject({ box: 1, dueAt: dueAfter(at, 1), mastered: false });
  });

  it('due cards come oldest-due first, without mastered or future ones', () => {
    const a = { ...recordMistake(undefined, input, T0), id: 'a', dueAt: T0 + 5 };
    const b = { ...a, id: 'b', dueAt: T0 + 1 };
    const c = { ...a, id: 'c', dueAt: T0 + 1, createdAt: T0 - 1 };
    const future = { ...a, id: 'f', dueAt: T0 + DAY_MS };
    const mastered = { ...a, id: 'm', dueAt: T0, mastered: true };
    expect(dueCards([a, b, c, future, mastered], T0 + 10).map((card) => card.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });
});
