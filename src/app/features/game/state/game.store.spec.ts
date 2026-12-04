import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import type { ClientAction, GameEvent, Seat } from '@contracts/actions';
import type { PlayerView, Prompt, WaitView } from '@contracts/views';

import { SCHEDULER, createTestScheduler } from '@core/time/scheduler';

import { GameStore } from './game.store';
import type { GameSource, GameSourceListener } from './game.store';
import { eventsOf, loadFixture } from './fixtures';

const FIXTURE = loadFixture('chankan');

/**
 * A game the test plays by hand: it records what the store submits and lets the test push what
 * the table would say. A stand-in for `PlayService`'s table source, which is the seam the store
 * is written against.
 */
class FakeSource implements GameSource {
  readonly gameId = FIXTURE.snapshot.tableId;
  readonly seat: Seat = FIXTURE.mySeat as Seat;
  readonly submitted: { promptId: string; action: ClientAction }[] = [];
  currentSeq = FIXTURE.snapshot.seq;
  view: PlayerView = FIXTURE.snapshot;
  openPrompt: Prompt | null = null;
  refusal: string | null = null;
  private listeners: GameSourceListener[] = [];

  viewFor(): PlayerView {
    return { ...this.view, seq: this.currentSeq };
  }

  promptFor(): Prompt | null {
    return this.openPrompt;
  }

  subscribe(listener: GameSourceListener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((other) => other !== listener);
    };
  }

  submit(promptId: string, action: ClientAction): Promise<string | null> {
    this.submitted.push({ promptId, action });
    return Promise.resolve(this.refusal);
  }

  event(seq: number, event: GameEvent): void {
    for (const listener of this.listeners) listener.event(seq, event);
  }

  prompt(prompt: Prompt): void {
    this.openPrompt = prompt;
    for (const listener of this.listeners) listener.prompt(prompt);
  }

  cancel(promptId: string): void {
    for (const listener of this.listeners) listener.promptCancelled(promptId);
  }

  waits(waits: WaitView): void {
    for (const listener of this.listeners) listener.waits(waits);
  }

  get subscribed(): number {
    return this.listeners.length;
  }
}

function promptOf(options: ClientAction[], id = 'p1'): Prompt {
  return {
    promptId: id,
    seat: FIXTURE.mySeat as Seat,
    options,
    deadline: Number.POSITIVE_INFINITY,
    bankRemaining: 0,
  };
}

describe('GameStore', () => {
  let source: FakeSource;
  let scheduler: ReturnType<typeof createTestScheduler>;
  let store: GameStore;
  const events = eventsOf(FIXTURE);

  beforeEach(() => {
    source = new FakeSource();
    scheduler = createTestScheduler();
    TestBed.configureTestingModule({ providers: [{ provide: SCHEDULER, useValue: scheduler }] });
    store = TestBed.inject(GameStore);
  });

  function attachMidGame(): void {
    source.currentSeq = events[0]!.seq - 1;
    store.attach(source);
  }

  function playAll(steps = events): void {
    for (const step of steps) source.event(step.seq, step.event);
    scheduler.flush();
  }

  it('adopts the source’s view of a game already under way', () => {
    attachMidGame();
    expect(store.view()?.tableId).toBe(FIXTURE.snapshot.tableId);
    expect(store.mySeat()).toBe(FIXTURE.mySeat);
    expect(store.view()?.seq).toBe(source.currentSeq);
  });

  it('re-asks the question a resumed game had open', () => {
    source.openPrompt = promptOf([{ type: 'pass' }], 'p7');
    attachMidGame();
    expect(store.prompt()?.promptId).toBe('p7');
    expect(store.canAct()).toBe(true);
  });

  it('folds a game that has not dealt yet from its first event', () => {
    source.currentSeq = 0;
    store.attach(source);
    expect(store.view()).toBeNull();
    expect(store.mySeat()).toBe(FIXTURE.mySeat);

    source.event(1, {
      t: 'game-start',
      config: FIXTURE.snapshot.config,
      players: FIXTURE.snapshot.players.map((seat) => seat.player),
      seedHash: 'h',
      seed: 'secret-seed',
    });
    scheduler.flush();
    expect(store.view()?.mySeat).toBe(FIXTURE.mySeat);
  });

  it('applies events in order behind the view', () => {
    attachMidGame();
    const [first, second] = events;
    source.event(first!.seq, first!.event);
    scheduler.flush();
    source.event(second!.seq, second!.event);
    scheduler.flush();
    expect(store.view()?.lastEventSeq).toBe(second!.seq);
  });

  it('drops a duplicate rather than applying it twice', () => {
    attachMidGame();
    const [first] = events;
    source.event(first!.seq, first!.event);
    scheduler.flush();
    const wall = store.wallRemaining();

    source.event(first!.seq, first!.event);
    scheduler.flush();
    expect(store.wallRemaining()).toBe(wall);
  });

  it('re-adopts the source’s view on a seq gap instead of guessing', () => {
    attachMidGame();
    const [first] = events;
    source.event(first!.seq, first!.event);
    scheduler.flush();

    source.currentSeq = first!.seq + 4;
    source.event(first!.seq + 4, events[4]!.event);
    expect(store.view()?.seq).toBe(first!.seq + 4);
    expect(store.queue.pending()).toBe(0);
  });

  it('never shows another seat’s concealed tiles, even when the source sends them', () => {
    source.currentSeq = 0;
    store.attach(source);
    const mine = FIXTURE.mySeat as Seat;
    const other = ((mine + 1) % 4) as Seat;
    source.event(1, {
      t: 'game-start',
      config: FIXTURE.snapshot.config,
      players: FIXTURE.snapshot.players.map((seat) => seat.player),
      seedHash: 'h',
      seed: 's',
    });
    source.event(2, {
      t: 'hand-start',
      handIndex: 0,
      round: 0,
      kyoku: 1,
      honba: 0,
      riichiSticks: 0,
      dealer: 0,
      scores: [25_000, 25_000, 25_000, 25_000],
      hands: [0, 1, 2, 3].map(() => [
        '1m',
        '2m',
        '3m',
        '4m',
        '5m',
        '6m',
        '7m',
        '8m',
        '9m',
        '1p',
        '2p',
        '3p',
        '4p',
      ]),
      doraIndicator: '1z',
    });
    source.event(3, { t: 'draw', seat: other, tile: '5z', fromRinshan: false, wallRemaining: 69 });
    scheduler.flush();

    const view = store.view()!;
    expect(view.players[mine]?.hand).toHaveLength(13);
    expect(view.players[other]?.hand).toBeNull();
    expect(view.players[other]?.drawn).toBeNull();
    expect(JSON.stringify(view)).not.toContain('5z');
  });

  // -------------------------------------------------------------------------

  it('sends the prompt id with the action', async () => {
    attachMidGame();
    source.prompt(promptOf([{ type: 'pass' }]));
    await store.submit({ type: 'pass' });
    expect(source.submitted).toEqual([{ promptId: 'p1', action: { type: 'pass' } }]);
  });

  it('refuses to submit twice for the same prompt', async () => {
    attachMidGame();
    source.prompt(promptOf([{ type: 'pass' }]));
    await store.submit({ type: 'pass' });
    await store.submit({ type: 'pass' });
    expect(source.submitted).toHaveLength(1);
  });

  it('clears a prompt the table withdrew, and keeps it when another is cancelled', () => {
    attachMidGame();
    source.prompt(promptOf([{ type: 'pass' }], 'p2'));
    source.cancel('p1');
    expect(store.prompt()?.promptId).toBe('p2');
    source.cancel('p2');
    expect(store.prompt()).toBeNull();
  });

  it('shows a refusal and re-reads the table when an action was illegal', async () => {
    attachMidGame();
    source.refusal = 'ILLEGAL_ACTION';
    source.prompt(promptOf([{ type: 'pass' }]));
    source.openPrompt = promptOf([{ type: 'pass' }], 'p9');
    await store.submit({ type: 'pass' });

    expect(store.actionError()).toContain('ILLEGAL_ACTION');
    expect(store.prompt()?.promptId).toBe('p9');
  });

  it('treats a stale prompt as ordinary, not as an error to show', async () => {
    attachMidGame();
    source.refusal = 'STALE_PROMPT';
    source.prompt(promptOf([{ type: 'pass' }]));
    await store.submit({ type: 'pass' });
    expect(store.actionError()).toBeNull();
  });

  it('lays the seat’s own waits straight onto the view', () => {
    attachMidGame();
    source.waits({ tiles: ['3s', '6s'], inMyDiscards: ['3s'], furiten: true });
    expect(store.view()?.myWaits).toEqual({
      tiles: ['3s', '6s'],
      inMyDiscards: ['3s'],
      furiten: true,
    });
  });

  // -------------------------------------------------------------------------

  describe('pre-selection', () => {
    beforeEach(() => {
      attachMidGame();
    });

    const actions = (): unknown[] => source.submitted.map((entry) => entry.action);

    it('fires auto-pass the instant a matching prompt arrives', () => {
      store.togglePreSelection('autoPass');
      source.prompt(promptOf([{ type: 'chi', tiles: ['3m', '4m'] }, { type: 'pass' }]));
      expect(actions()).toEqual([{ type: 'pass' }]);
    });

    it('never passes on a win', () => {
      store.togglePreSelection('autoPass');
      source.prompt(promptOf([{ type: 'ron' }, { type: 'pass' }]));
      expect(actions()).toEqual([]);
    });

    it('takes a win when auto-win is armed', () => {
      store.togglePreSelection('autoWin');
      source.prompt(promptOf([{ type: 'ron' }, { type: 'pass' }]));
      expect(actions()).toEqual([{ type: 'ron' }]);
    });

    it('stands down from auto-discard when a decision is on offer', () => {
      store.togglePreSelection('autoTsumogiri');
      source.prompt(promptOf([{ type: 'tsumo' }, { type: 'discard', tile: '1m' }]));
      expect(actions()).toEqual([]);
      source.prompt(promptOf([{ type: 'kyuushu' }, { type: 'discard', tile: '1m' }], 'p2'));
      expect(actions()).toEqual([]);
    });

    it('is cleared when the hand ends', () => {
      store.togglePreSelection('autoPass');
      expect(store.preSelection().autoPass).toBe(true);
      source.event(source.currentSeq + 1, {
        t: 'hand-end',
        nextDealer: 0,
        nextHonba: 1,
        riichiSticks: 0,
      });
      scheduler.flush();
      expect(store.preSelection().autoPass).toBe(false);
    });
  });

  // -------------------------------------------------------------------------

  it('puts a result away when the player continues', () => {
    attachMidGame();
    playAll();
    expect(store.lastAgari() ?? store.lastRyuukyoku()).not.toBeNull();

    store.dismissOverlay();
    // The last hand of a game has no `hand-start` behind it to clear the overlay, so "Continue"
    // has to do it or the button does nothing.
    expect(store.lastAgari()).toBeNull();
    expect(store.lastRyuukyoku()).toBeNull();
  });

  it('withholds the standings until the hand that produced them has been read', () => {
    attachMidGame();
    playAll();
    expect(store.lastAgari() ?? store.lastRyuukyoku(), 'a result is on screen').not.toBeNull();

    source.event(events.at(-1)!.seq + 1, {
      t: 'game-end',
      placements: [
        { seat: 0, place: 1, finalScore: 40_000, netScore: 60 },
        { seat: 1, place: 2, finalScore: 30_000, netScore: 10 },
        { seat: 2, place: 3, finalScore: 20_000, netScore: -10 },
        { seat: 3, place: 4, finalScore: 10_000, netScore: -60 },
      ],
      seed: 'the-seed',
    });

    // Held back: the scoreboard would otherwise cover the winning hand that explains it.
    expect(store.finalStandings()).toBeNull();

    store.dismissOverlay();
    scheduler.flush();
    expect(store.finalStandings()?.placements).toHaveLength(4);
    expect(store.finalStandings()?.seed).toBe('the-seed');
  });

  it('publishes the score changes a result caused, and clears them next hand', () => {
    attachMidGame();
    playAll();

    const deltas = store.scoreDeltas();
    expect(deltas).toHaveLength(4);
    // A seat that neither paid nor was paid shows nothing rather than a ±0.
    expect(deltas.some((delta) => delta !== null)).toBe(true);
    expect(deltas.every((delta) => delta !== 0)).toBe(true);

    source.event(events.at(-1)!.seq + 1, {
      t: 'hand-start',
      handIndex: 9,
      round: 0,
      kyoku: 4,
      honba: 0,
      riichiSticks: 0,
      dealer: 3,
      scores: [25_000, 25_000, 25_000, 25_000],
      hands: [null, null, null, null],
      doraIndicator: '1z',
    });
    scheduler.flush();
    expect(store.scoreDeltas()).toEqual([]);
  });

  it('forgets everything, and stops listening, on detach', () => {
    attachMidGame();
    expect(source.subscribed).toBe(1);
    store.detach();
    expect(store.view()).toBeNull();
    expect(store.tableId()).toBeNull();
    expect(store.prompt()).toBeNull();
    expect(source.subscribed).toBe(0);
  });

  it('plays a whole recorded hand through the queue and lands on the engine state', () => {
    attachMidGame();
    playAll();
    expect(store.view()?.scores).toEqual(FIXTURE.final.scores);
    expect(store.view()?.phase).toBe(FIXTURE.final.phase);
    expect(store.lastAgari() ?? store.lastRyuukyoku()).not.toBeNull();
  });

  it('reads safe defaults before a game, and the view’s own fields once one is attached', () => {
    expect(store.mySeat()).toBeNull();
    expect(store.isSpectator()).toBe(true);
    expect(store.phase()).toBe('waiting');
    expect(store.scores()).toEqual([0, 0, 0, 0]);
    expect(store.players()).toEqual([]);
    expect(store.doraIndicators()).toEqual([]);
    expect(store.wallRemaining()).toBe(0);
    expect(store.turn()).toBeNull();
    expect(store.me()).toBeNull();
    expect(store.myHand()).toEqual([]);
    expect(store.myDrawn()).toBeNull();
    expect(store.canAct()).toBe(false);

    attachMidGame();
    const view = FIXTURE.snapshot;
    const mine = view.players[FIXTURE.mySeat]!;
    expect(store.isSpectator()).toBe(false);
    expect(store.phase()).toBe(view.phase);
    expect(store.scores()).toEqual(view.scores);
    expect(store.players()).toEqual(view.players.map((seat) => seat.player));
    expect(store.doraIndicators()).toEqual(view.doraIndicators);
    expect(store.wallRemaining()).toBe(view.wallRemaining);
    expect(store.turn()).toBe(view.turn);
    expect(store.me()?.seat).toBe(FIXTURE.mySeat);
    expect(store.myHand()).toEqual(mine.hand);
    expect(store.myDrawn()).toBe(mine.drawn);
    // The seat's own place is position 0, the bottom of the screen.
    expect(store.seatToPos()(FIXTURE.mySeat as Seat)).toBe(0);
  });

  it('discards the drawn tile when auto-discard is armed and nothing else is on offer', () => {
    const seat = FIXTURE.mySeat as Seat;
    source.view = {
      ...FIXTURE.snapshot,
      players: FIXTURE.snapshot.players.map((player) =>
        player.seat === seat ? { ...player, drawn: '9s' } : player,
      ),
    };
    attachMidGame();
    store.togglePreSelection('autoTsumogiri');
    source.prompt(
      promptOf([
        { type: 'discard', tile: '1m' },
        { type: 'discard', tile: '9s', riichi: true },
        { type: 'discard', tile: '9s' },
      ]),
    );
    // The drawn tile, and not its riichi form: declaring riichi is never automatic.
    expect(source.submitted.map((entry) => entry.action)).toEqual([
      { type: 'discard', tile: '9s' },
    ]);
  });

  it('surfaces the last applied event for the live region', () => {
    attachMidGame();
    playAll(events.slice(0, 6));
    expect(store.lastEvent()?.t).toBe(events[5]?.event.t);
  });
});
