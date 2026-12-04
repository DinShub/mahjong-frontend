import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';

import { gradeGameDecision } from '@coach/game.js';
import { createCoachHandlers } from '@coach/protocol.js';
import type { CoachMethod } from '@coach/protocol.js';
import { cardIdFor } from '@coach/srs.js';

import { CoachService } from '@core/coach/coach.service';
import type { GameRecord } from '@core/storage/schema';
import { IDB_FACTORY, STORAGE_MANAGER, StorageService } from '@core/storage/storage.service';

import { GameCoachService } from './game-coach.service';
import type { GameLog } from './table/game-log';
import { playCareless } from './table/testkit';
import type { PlayedGame } from './table/testkit';

/**
 * `GameCoachService` (M4.2, M4.5, M4.7): a decision graded in the worker, stored with its card in
 * one write; a review that fills in what the game never stored; and a deleted game that keeps its
 * cards (AC-R5). Over fake IndexedDB, with the coach's own handlers in-process.
 */

const handlers = createCoachHandlers({ now: () => performance.now() });
const SEED = 'coach-service';
const HUMAN = 1;

describe('GameCoachService', () => {
  let calls: CoachMethod[];
  let coach: GameCoachService;
  let storage: StorageService;
  let played: PlayedGame;

  beforeAll(async () => {
    played = await playCareless(SEED, HUMAN);
  });

  beforeEach(() => {
    calls = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: IDB_FACTORY, useValue: new IDBFactory() },
        {
          provide: STORAGE_MANAGER,
          useValue: { persist: () => Promise.resolve(true) } as unknown as StorageManager,
        },
        {
          provide: CoachService,
          useValue: {
            call: (method: CoachMethod, params: unknown) => {
              calls.push(method);
              return Promise.resolve().then(() =>
                (handlers[method] as (p: unknown) => unknown)(params),
              );
            },
          },
        },
      ],
    });
    coach = TestBed.inject(GameCoachService);
    storage = TestBed.inject(StorageService);
  });

  /** The first decision of the hand the coach makes a card of. */
  function cardDecision(): GameLog['decisions'][number] {
    const found = played.log.decisions.find(
      (decision) => gradeGameDecision(decision).card !== null,
    );
    if (found === undefined)
      throw new Error(`no card-making decision in ${SEED}; pick another seed`);
    return found;
  }

  it('stores a mistake with its card, in one write, and names the card on the decision (AC-G7)', async () => {
    const decision = cardDecision();
    const graded = await coach.grade('g1', decision, { now: 1_000 });

    expect(graded.card).not.toBeNull();
    const cardId = cardIdFor({ kind: 'game', gameId: 'g1', actionIndex: decision.actionIndex });
    expect(graded.record.cardId).toBe(cardId);
    expect(graded.record.verdict?.grade).toMatch(/inaccuracy|mistake|wrong/);

    const [stored] = await storage.decisionsFor('g1');
    expect(stored).toEqual(graded.record);
    const card = await storage.getCard(cardId);
    expect(card?.box).toBe(1);
    expect(card?.origin).toEqual({ kind: 'game', gameId: 'g1', actionIndex: decision.actionIndex });
  });

  it('stores a decision the coach does not grade as an empty verdict list, with no card', async () => {
    const ungraded = played.log.decisions.find(
      (decision) => gradeGameDecision(decision).verdicts.length === 0,
    );
    expect(ungraded, `an ungraded decision (a pass with no win on offer) in ${SEED}`).toBeDefined();
    const graded = await coach.grade('g1', ungraded!);
    expect(graded.record.verdicts).toEqual([]);
    expect(graded.record.verdict).toBeNull();
    expect(graded.record.cardId).toBeUndefined();
    expect(await storage.allCards()).toEqual([]);
  });

  it('keeps the hint the player asked for on the decision (M4.3)', async () => {
    const decision = played.log.decisions[0]!;
    const graded = await coach.grade('g1', decision, { hint: decision.chosen });
    expect(graded.record.hint).toEqual(decision.chosen);
  });

  it('fills in every decision a game never stored, stores them, and reads them back next time (AC-G3)', async () => {
    const first = await coach.decisionsOf(played.log);
    expect(first.map((record) => record.actionIndex)).toEqual(
      played.log.decisions.map((decision) => decision.actionIndex),
    );
    expect(calls.filter((method) => method === 'gameDecision')).toHaveLength(
      played.log.decisions.length,
    );

    calls = [];
    const second = await coach.decisionsOf(played.log);
    expect(second).toEqual(first);
    expect(calls).toEqual([]);
  });

  it('gives review the verdict play gave: one computation on one input (AC-G4)', async () => {
    const decision = cardDecision();
    const inPlay = await coach.grade(played.log.gameId, decision);
    const inReview = (await coach.decisionsOf(played.log)).find(
      (record) => record.actionIndex === decision.actionIndex,
    );
    expect(inReview?.verdicts).toEqual(inPlay.record.verdicts);
  });

  it('regrades a stored decision whose answer is not the one in the log (a take-back the write outran)', async () => {
    const decision = played.log.decisions[0]!;
    const other = decision.options.find(
      (option) => JSON.stringify(option) !== JSON.stringify(decision.chosen),
    );
    expect(other, 'a second option at the first decision').toBeDefined();
    await coach.grade(played.log.gameId, { ...decision, chosen: other! });
    calls = [];
    const [record] = await coach.decisionsOf(played.log);
    expect(record?.choice).toEqual(decision.chosen);
    expect(calls.length).toBe(played.log.decisions.length);
  });

  it('deletes a game and its decisions, and keeps its cards (AC-R5)', async () => {
    const decision = cardDecision();
    const game: GameRecord = {
      id: 'gone',
      seed: SEED,
      config: { length: 'one-hand', botLevel: 'normal', coachMode: 'silent', fastBots: true },
      humanSeat: HUMAN,
      status: 'finished',
      createdAt: 1,
      updatedAt: 2,
      actions: played.actions,
      takebacks: 0,
    };
    await storage.putGame(game);
    const graded = await coach.grade('gone', decision);
    await coach.grade('other', decision);

    await storage.deleteGame('gone');

    expect(await storage.getGame('gone')).toBeUndefined();
    expect(await storage.decisionsFor('gone')).toEqual([]);
    expect(await storage.decisionsFor('other')).toHaveLength(1);
    expect(await storage.getCard(graded.record.cardId!)).toBeDefined();
  });

  it('keeps the grade when the store fails, and says why it was not saved (C5)', async () => {
    const decision = cardDecision();
    vi.spyOn(storage, 'recordDecision').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const graded = await coach.grade('g1', decision);
    expect(graded.result.verdicts.length).toBeGreaterThan(0);
    expect(String(graded.storeError)).toMatch(/QuotaExceeded/);
    expect(graded.card).toBeNull();
    expect(await storage.decisionsFor('g1')).toEqual([]);
  });

  it('shows a decision it cannot grade now as not graded, and reviews the rest (C4)', async () => {
    let failed = false;
    const flaky = TestBed.inject(CoachService) as unknown as {
      call: (method: CoachMethod, params: unknown) => Promise<unknown>;
    };
    const real = flaky.call;
    flaky.call = (method, params) => {
      if (method === 'gameDecision' && !failed) {
        failed = true;
        return Promise.reject(new Error('worker restarted'));
      }
      return real(method, params);
    };
    const records = await coach.decisionsOf(played.log);
    expect(records).toHaveLength(played.log.decisions.length);
    expect(records[0]?.verdicts).toEqual([]);
    expect(records[0]?.verdict).toBeNull();
    // Not stored: the next review grades it.
    const stored = await storage.decisionsFor(played.log.gameId);
    expect(stored.map((record) => record.actionIndex)).not.toContain(records[0]?.actionIndex);
  });

  it('waits for a grade still in flight rather than grading the decision twice (C6)', async () => {
    const decision = cardDecision();
    const live = coach.grade(played.log.gameId, decision);
    const reviewed = await coach.decisionsOf(played.log);
    await live;
    expect(reviewed.find((record) => record.actionIndex === decision.actionIndex)).toBeDefined();
    // One grade of that decision: a new card, with no history. A second grade would have sent it
    // back to box 1 with a wrong answer the learner never gave.
    const card = await storage.getCard(
      cardIdFor({
        kind: 'game',
        gameId: played.log.gameId,
        actionIndex: decision.actionIndex,
      }),
    );
    expect(card).toBeDefined();
    expect(card?.history).toEqual([]);
  });
});
