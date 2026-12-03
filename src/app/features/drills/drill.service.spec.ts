import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import type { Problem } from '@coach/drill.js';
import { gradeDrill, modelAnswer } from '@coach/drill-grade.js';
import type { DrillAnswer } from '@coach/drill-grade.js';
import { DAY_MS, dueAfter } from '@coach/srs.js';

import { CoachService } from '@core/coach/coach.service';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';

import { DrillService, itemFromCard, itemFromProblem } from './drill.service';
import type { SessionItem } from './drill.service';

/**
 * The drill service against real storage (an in-memory IndexedDB) and the real grader. Only the
 * coach worker is stood in for: what it makes and grades is the coach's own business, tested in
 * `src/coach`, and end to end in `e2e/drills.spec.ts`.
 */

const T0 = Date.UTC(2026, 11, 3, 9);
const NOT_TENPAI: DrillAnswer = { type: 'waits', answer: 'not-tenpai' };

function setup(call: (method: string, params: unknown) => Promise<unknown> = vi.fn()): {
  drills: DrillService;
  storage: StorageService;
} {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: IDB_FACTORY, useValue: new IDBFactory() },
      {
        provide: STORAGE_MANAGER,
        useValue: { persist: () => Promise.resolve(true) } as unknown as StorageManager,
      },
      { provide: CoachService, useValue: { call } },
    ],
  });
  return { drills: TestBed.inject(DrillService), storage: TestBed.inject(StorageService) };
}

/** The first tricky-waits item (a nobetan, tenpai) as a curated session item. */
async function curatedItem(drills: DrillService): Promise<SessionItem> {
  const set = await drills.curatedItems('tricky-waits');
  return set!.items[0]!;
}

/** The same position, as a generated problem. */
async function generatedItem(drills: DrillService, id = 'seed-a:12:1:waits'): Promise<SessionItem> {
  const { question } = await curatedItem(drills);
  const problem: Problem = { ...question, id, difficulty: 'normal' };
  return itemFromProblem(problem, 0);
}

describe('DrillService.record', () => {
  it('a wrong answer is kept, and makes a card due a day later (AC-D5)', async () => {
    const { drills, storage } = setup();
    const item = await generatedItem(drills);
    const result = gradeDrill(item.question, NOT_TENPAI);
    expect(result.correct).toBe(false);

    const recorded = await drills.record(item, 'generated', NOT_TENPAI, result, T0);
    expect(recorded.card).toMatchObject({
      id: 'drill:seed-a:12:1:waits',
      box: 1,
      dueAt: dueAfter(T0, 1),
      origin: { kind: 'drill', problemId: 'seed-a:12:1:waits', source: 'generated' },
    });
    expect(await storage.allCards()).toEqual([recorded.card]);
    expect(await storage.listAttempts()).toEqual([recorded.attempt]);
    expect(recorded.attempt).toMatchObject({
      drillType: 'waits',
      source: 'generated',
      problemId: 'seed-a:12:1:waits',
      correct: false,
      at: T0,
    });

    expect(await drills.due('mixed', dueAfter(T0, 1) - 1)).toEqual([]);
    expect((await drills.due('mixed', dueAfter(T0, 1))).map((c) => c.id)).toEqual([
      'drill:seed-a:12:1:waits',
    ]);
    expect(await drills.due('efficiency', T0 + DAY_MS)).toEqual([]);
    expect(await drills.due('waits', T0 + DAY_MS)).toHaveLength(1);
  });

  it('a right answer is kept, and makes no card', async () => {
    const { drills, storage } = setup();
    const item = await generatedItem(drills);
    const answer = modelAnswer(item.question);
    const result = gradeDrill(item.question, answer);
    expect(result.correct).toBe(true);

    const recorded = await drills.record(item, 'generated', answer, result, T0);
    expect(recorded.card).toBeNull();
    expect(await storage.allCards()).toEqual([]);
    expect(await storage.listAttempts()).toHaveLength(1);
  });

  it('the same problem wrong twice is one card, sent back to box 1', async () => {
    const { drills, storage } = setup();
    const item = await generatedItem(drills);
    const wrong = gradeDrill(item.question, NOT_TENPAI);
    await drills.record(item, 'generated', NOT_TENPAI, wrong, T0);
    const again = await drills.record(item, 'generated', NOT_TENPAI, wrong, T0 + 5 * DAY_MS);

    expect(await storage.allCards()).toHaveLength(1);
    expect(again.card).toMatchObject({ box: 1, dueAt: dueAfter(T0 + 5 * DAY_MS, 1) });
    expect(again.card!.history).toHaveLength(1);
    expect(await storage.listAttempts()).toHaveLength(2);
  });

  it('a review moves its card: up a box when right, back to box 1 when wrong', async () => {
    const { drills, storage } = setup();
    const item = await generatedItem(drills);
    const made = await drills.record(
      item,
      'generated',
      NOT_TENPAI,
      gradeDrill(item.question, NOT_TENPAI),
      T0,
    );

    // A day later, the card comes back in a review, and is answered right.
    const review = itemFromCard(made.card!);
    expect(review.problemId).toBe('seed-a:12:1:waits');
    const right = modelAnswer(review.question);
    const up = await drills.record(
      review,
      'mistakes',
      right,
      gradeDrill(review.question, right),
      T0 + DAY_MS,
    );
    expect(up.card).toMatchObject({ box: 2, dueAt: dueAfter(T0 + DAY_MS, 3) });
    expect(up.attempt.source).toBe('mistakes');
    expect(up.attempt.problemId).toBe(made.card!.id);

    // The stored card, not the one the session started with, is what the next review moves.
    const down = await drills.record(
      review,
      'mistakes',
      NOT_TENPAI,
      gradeDrill(review.question, NOT_TENPAI),
      T0 + 4 * DAY_MS,
    );
    expect(down.card).toMatchObject({ box: 1, dueAt: dueAfter(T0 + 4 * DAY_MS, 1) });
    expect(down.card!.history.map((h) => h.box)).toEqual([1, 2]);
    expect(await storage.getCard(made.card!.id)).toEqual(down.card);
  });

  it('a curated item keeps its best answer, and a wrong one makes a curated card', async () => {
    const { drills, storage } = setup();
    const item = await curatedItem(drills);
    expect(item.ref).toBe('curated:tricky-waits:nobetan');

    const wrong = await drills.record(
      item,
      'curated',
      NOT_TENPAI,
      gradeDrill(item.question, NOT_TENPAI),
      T0,
    );
    expect(wrong.card).toMatchObject({
      id: 'curated:tricky-waits:nobetan',
      origin: { kind: 'curated', setId: 'tricky-waits', itemId: 'nobetan' },
    });
    expect(await storage.getCuratedProgress('tricky-waits', 'nobetan')).toEqual({
      setId: 'tricky-waits',
      itemId: 'nobetan',
      best: { correct: false, at: T0 },
    });

    const right = modelAnswer(item.question);
    await drills.record(item, 'curated', right, gradeDrill(item.question, right), T0 + 1);
    await drills.record(item, 'curated', NOT_TENPAI, gradeDrill(item.question, NOT_TENPAI), T0 + 2);
    // Once right, always counted right: a later slip does not undo it.
    expect((await storage.getCuratedProgress('tricky-waits', 'nobetan'))?.best).toEqual({
      correct: true,
      at: T0 + 1,
    });
    expect(await storage.allCuratedProgress()).toHaveLength(1);
  });

  it('two answers to one card at once both move it: the second sees the first (S05)', async () => {
    const { drills, storage } = setup();
    const item = await generatedItem(drills);
    const made = await drills.record(
      item,
      'generated',
      NOT_TENPAI,
      gradeDrill(item.question, NOT_TENPAI),
      T0,
    );
    // Two tabs reviewing the same card, both from box 1: the card is read in the transaction that
    // writes it, so the second answer moves the card the first one left.
    const review = itemFromCard(made.card!);
    const right = modelAnswer(review.question);
    const graded = gradeDrill(review.question, right);
    const now = dueAfter(T0, 1);
    await Promise.all([
      drills.record(review, 'mistakes', right, graded, now),
      drills.record(review, 'mistakes', right, graded, now + 1),
    ]);
    const card = await storage.getCard(made.card!.id);
    expect(card?.box).toBe(3);
    expect(card?.history.map((h) => h.box)).toEqual([1, 2]);
  });

  it('writes nothing when any part of an answer fails (S05)', async () => {
    const { drills, storage } = setup();
    const item = await generatedItem(drills);
    const result = gradeDrill(item.question, NOT_TENPAI);
    const { attempt } = await drills.record(item, 'generated', NOT_TENPAI, result, T0);
    await expect(
      storage.recordAnswer({
        attempt: { ...attempt, id: 'second' },
        card: {
          id: 'drill:seed-a:12:1:waits',
          update: () => {
            throw new Error('no card for you');
          },
        },
      }),
    ).rejects.toThrow('no card for you');
    expect((await storage.listAttempts()).map((a) => a.id)).toEqual([attempt.id]);
  });

  it('feeds the skill snapshot, per type', async () => {
    const { drills } = setup();
    const item = await generatedItem(drills);
    const right = modelAnswer(item.question);
    await drills.record(item, 'generated', right, gradeDrill(item.question, right), T0);
    await drills.record(
      item,
      'generated',
      NOT_TENPAI,
      gradeDrill(item.question, NOT_TENPAI),
      T0 + 1,
    );
    const lines = await drills.snapshot();
    expect(lines.find((line) => line.type === 'waits')).toEqual({
      type: 'waits',
      answered: 2,
      correct: 1,
      accuracy: 0.5,
    });
    expect(lines.find((line) => line.type === 'scoring')?.accuracy).toBeNull();
  });
});

describe('DrillService.generate', () => {
  it('asks the worker once for the same run, and again after a failure', async () => {
    let fail = true;
    const call = vi.fn(() =>
      fail ? Promise.reject(new Error('worker gone')) : Promise.resolve([] as Problem[]),
    );
    const { drills } = setup(call);

    await expect(drills.generate('s', 'waits', 'normal', 1)).rejects.toThrow('worker gone');
    fail = false;
    const first = drills.generate('s', 'waits', 'normal', 1);
    expect(drills.generate('s', 'waits', 'normal', 1)).toBe(first);
    await first;
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenLastCalledWith('generate', {
      seed: 's',
      type: 'waits',
      difficulty: 'normal',
      count: 1,
    });

    // A prefetch is the same run the session will ask for; its failure is the page's to report.
    drills.prefetch('t', 'mixed', 'hard');
    void drills.generate('t', 'mixed', 'hard', 1);
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('keeps the latest sixteen runs', async () => {
    const call = vi.fn(() => Promise.resolve([] as Problem[]));
    const { drills } = setup(call);
    for (let n = 0; n < 17; n++) await drills.generate(`s${String(n)}`, 'waits', 'normal', 1);
    await drills.generate('s16', 'waits', 'normal', 1);
    expect(call).toHaveBeenCalledTimes(17);
    await drills.generate('s0', 'waits', 'normal', 1);
    expect(call).toHaveBeenCalledTimes(18);
  });

  it('asks the worker to rebuild and to grade', async () => {
    const call = vi.fn(() => Promise.resolve(null));
    const { drills } = setup(call);
    const item = await generatedItem(drills);
    await drills.problem('a:1:0:waits');
    await drills.grade(item.question, NOT_TENPAI);
    expect(call).toHaveBeenNthCalledWith(1, 'problem', { id: 'a:1:0:waits' });
    expect(call).toHaveBeenNthCalledWith(2, 'grade', {
      question: item.question,
      answer: NOT_TENPAI,
    });
  });

  it('has no curated set by a name that does not exist', async () => {
    const { drills } = setup();
    expect(await drills.curatedItems('no-such-set')).toBeNull();
  });
});
