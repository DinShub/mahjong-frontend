import { SEATS, STANDARD_RULES } from '@contracts/actions';
import type { Action, GameEvent, Seat } from '@contracts/actions';
import type { Prompt } from '@contracts/views';

import { INSTANT_TIMERS } from '@bots/index';
import type { Timers } from '@bots/index';
import { applyAction, createGameState, legalActions, prng, startHand } from '@engine/index';
import type { GameState } from '@engine/index';

import { LocalTable } from './local-table';
import type { HumanDecision, LocalTableOptions, LoggedAction } from './local-table';

/**
 * `LocalTable` (M0.11).
 *
 * Every game here runs on `INSTANT_TIMERS` — the bots still decide exactly as they would in the
 * page, they just do not pretend to think about it — and the human is a scripted player whose
 * every choice is a pure function of the question it is asked, so a game is a pure function of its
 * seed and can be cut and resumed anywhere.
 */

const HUMAN: Seat = 0;

// Most of these play one or more whole games; under coverage instrumentation one game can take
// several seconds, past vitest's 5 s default.
vi.setConfig({ testTimeout: 60_000 });

/** A scripted player: deterministic per prompt, and it uses every kind of option it is offered. */
function scriptedChoice(prompt: Prompt, seq: number): Action {
  // Keyed by the game's position and the question, never by the prompt's id: a resumed table
  // numbers its prompts from 1 again, and the same question must get the same answer.
  const rng = prng(`human:${String(seq)}:${JSON.stringify(prompt.options)}`);
  const win = prompt.options.find((option) => option.type === 'tsumo' || option.type === 'ron');
  if (win !== undefined) return win;
  return prompt.options[rng.nextBelow(prompt.options.length)]!;
}

interface Played {
  table: LocalTable;
  events: { seq: number; event: GameEvent }[];
  actions: LoggedAction[];
  /** The `seq` before each logged action was applied, index-aligned with `actions`. */
  seqBefore: number[];
}

function build(
  options: Partial<LocalTableOptions> & { seed: string },
  played?: Pick<Played, 'events' | 'actions' | 'seqBefore'>,
): Played {
  const record = played ?? { events: [], actions: [], seqBefore: [] };
  const table: LocalTable = new LocalTable({
    length: 'tonpuusen',
    humanSeat: HUMAN,
    fastBots: true,
    timers: INSTANT_TIMERS,
    ...options,
    listener: {
      event: (seq, event) => record.events.push({ seq, event }),
      action: (entry) => {
        record.seqBefore.push(table.currentSeq);
        record.actions.push(entry);
      },
      ...options.listener,
    },
  });
  return { table, ...record };
}

/** Answer every human prompt with `choose` until the game ends. */
async function playOut(
  played: Played,
  choose: (prompt: Prompt, seq: number) => Action = scriptedChoice,
): Promise<Played> {
  const { table } = played;
  table.start();
  for (let step = 0; step < 10_000; step++) {
    await table.whenSettled();
    if (table.failed !== null) throw table.failed;
    if (table.gameOver) return played;
    const seat = table.humanSeat;
    const prompt = seat === null ? null : table.promptFor(seat);
    if (prompt === null) throw new Error('settled, not over, and nobody human is being asked');
    const rejection = await table.submit(prompt.promptId, choose(prompt, table.currentSeq));
    expect(rejection).toBeNull();
  }
  throw new Error('the game did not end');
}

describe('LocalTable', () => {
  it('plays a seeded all-bot tonpuusen to the end', async () => {
    const played = build({ seed: 'local-all-bots', humanSeat: null });
    await playOut(played);

    const kinds = played.events.map(({ event }) => event.t);
    expect(kinds[0]).toBe('game-start');
    expect(kinds.at(-1)).toBe('game-end');
    expect(kinds.filter((kind) => kind === 'hand-start').length).toBeGreaterThanOrEqual(4);
    // `seq` is gapless from 1.
    expect(played.events.map(({ seq }) => seq)).toEqual(played.events.map((_, index) => index + 1));
    const end = played.events.at(-1)!.event;
    expect(end.t === 'game-end' && end.placements.length).toBe(4);
  });

  it('plays a seeded game of one human and three bots to the end', async () => {
    const prompts: Prompt[] = [];
    const played = build({ seed: 'local-human', listener: { prompt: (p) => prompts.push(p) } });
    await playOut(played);

    expect(played.table.gameOver).toBe(true);
    expect(prompts.length).toBeGreaterThan(20);
    // Only the human's prompts leave the table, and none of them carries a clock.
    expect(prompts.every((prompt) => prompt.seat === HUMAN)).toBe(true);
    expect(prompts.every((prompt) => prompt.deadline === Number.POSITIVE_INFINITY)).toBe(true);
    // The human's actions are in the log next to the bots'.
    const seats = new Set(played.actions.map((entry) => entry.seat));
    expect([...seats].sort()).toEqual([0, 1, 2, 3]);
    expect(played.events.at(-1)!.event.t).toBe('game-end');
  });

  it('is a pure function of its seed', async () => {
    const a = await playOut(build({ seed: 'local-repeat' }));
    const b = await playOut(build({ seed: 'local-repeat' }));
    expect(b.actions).toEqual(a.actions);
    expect(b.events).toEqual(a.events);
  });

  it('refuses a stale prompt and an action that was not offered', async () => {
    const played = build({ seed: 'local-refusals' });
    played.table.start();
    await played.table.whenSettled();

    const prompt = played.table.promptFor(HUMAN)!;
    expect(prompt).not.toBeNull();
    expect(await played.table.submit('p-nope', prompt.options[0]!)).toBe('STALE_PROMPT');
    expect(await played.table.submit(prompt.promptId, { type: 'tsumo' })).toBe('ILLEGAL_ACTION');

    // The refusals changed nothing: the same question is still open, and answering it works once.
    expect(played.table.promptFor(HUMAN)).toEqual(prompt);
    const discard = prompt.options.find((option) => option.type === 'discard')!;
    expect(await played.table.submit(prompt.promptId, discard)).toBeNull();
    expect(await played.table.submit(prompt.promptId, discard)).toBe('STALE_PROMPT');
    played.table.dispose();
  });

  it('cancels the human prompt it no longer needs answered', async () => {
    const cancelled: string[] = [];
    const prompts: Prompt[] = [];
    const played = build({
      seed: 'local-cancel',
      listener: { prompt: (p) => prompts.push(p), promptCancelled: (id) => cancelled.push(id) },
    });
    await playOut(played);
    // A hand ending under an open call window withdraws it; over a whole game that happens.
    for (const id of cancelled) expect(prompts.some((prompt) => prompt.promptId === id)).toBe(true);
  });

  it('tells the human about its own waits, and only when they change', async () => {
    const waits: string[] = [];
    const played = build({
      seed: 'local-waits',
      listener: { waits: (w) => waits.push(JSON.stringify(w)) },
    });
    await playOut(played);
    expect(waits.length).toBeGreaterThan(0);
    for (let index = 1; index < waits.length; index++) {
      expect(waits[index]).not.toBe(waits[index - 1]);
    }
  });

  it('gives Fast bots the same game as paced bots', async () => {
    const fast = await playOut(build({ seed: 'local-pacing', fastBots: true }));
    // Paced, on timers that do not actually wait: the pacing stream is drawn from, the decision
    // stream must not notice.
    const paced = await playOut(build({ seed: 'local-pacing', fastBots: false }));
    expect(paced.actions).toEqual(fast.actions);
  });

  describe('resuming from a saved log', () => {
    it('continues exactly as the unbroken game did, wherever it is cut', async () => {
      const unbroken = await playOut(build({ seed: 'local-resume' }));
      const total = unbroken.actions.length;
      // Spread over the game, plus every point inside the first multi-seat call window.
      const cuts = new Set([
        1,
        2,
        5,
        17,
        40,
        Math.floor(total / 3),
        Math.floor(total / 2),
        total - 3,
      ]);
      const window = firstWindow(unbroken);
      if (window !== null) for (let cut = window.from + 1; cut < window.to; cut++) cuts.add(cut);

      for (const cut of [...cuts].filter((value) => value > 0 && value < total)) {
        const prefix = unbroken.actions.slice(0, cut);
        const resumed = build({ seed: 'local-resume', actions: prefix });
        const resumedAt = resumed.table.currentSeq;
        await playOut(resumed);

        expect(resumed.table.actions, `actions after a cut at ${String(cut)}`).toEqual(
          unbroken.actions,
        );
        expect(resumed.events, `events after a cut at ${String(cut)}`).toEqual(
          unbroken.events.filter(({ seq }) => seq > resumedAt),
        );
      }
    }, 120_000);

    it('shows the human the same hand, ponds and scores it had before the reload', async () => {
      const played = build({ seed: 'local-view' });
      played.table.start();
      // Ten human decisions in, the page reloads.
      for (let turn = 0; turn < 10; turn++) {
        await played.table.whenSettled();
        const prompt = played.table.promptFor(HUMAN)!;
        await played.table.submit(prompt.promptId, scriptedChoice(prompt, played.table.currentSeq));
      }
      await played.table.whenSettled();
      const before = played.table.viewFor(HUMAN);
      played.table.dispose();

      const resumed = build({ seed: 'local-view', actions: played.actions });
      resumed.table.start();
      await resumed.table.whenSettled();
      const after = resumed.table.viewFor(HUMAN);

      expect(after.players[HUMAN]!.hand).toEqual(before.players[HUMAN]!.hand);
      expect(after.players.map((seat) => seat.discards)).toEqual(
        before.players.map((seat) => seat.discards),
      );
      expect(after.scores).toEqual(before.scores);
      expect(after.wallRemaining).toBe(before.wallRemaining);
      // …and it is asked the same question again.
      expect(after.pendingPrompt?.options).toEqual(before.pendingPrompt?.options);
    });

    it('refuses a log the engine cannot replay', () => {
      expect(
        () =>
          new LocalTable({
            seed: 'local-bad-log',
            length: 'tonpuusen',
            humanSeat: HUMAN,
            actions: [{ seat: 2, action: { type: 'tsumo' } }],
          }),
      ).toThrow(/cannot be replayed at action 0/);
    });
  });

  describe('call windows', () => {
    it('leaves priority to the engine: answer order never changes a window’s outcome', async () => {
      // A window that more than one seat answers is a few per game, so play until there are
      // enough of them to mean something.
      let checked = 0;
      for (let game = 0; game < 10 && checked < 8; game++) {
        const seed = `local-windows-${String(game)}`;
        const played = await playOut(build({ seed }));
        const windows = allWindows(played).filter(
          ({ from, to }) => new Set(played.actions.slice(from, to).map((e) => e.seat)).size > 1,
        );
        for (const { from, to } of windows) {
          const group = played.actions.slice(from, to);
          const forward = stateAfter(seed, played.actions.slice(0, from));
          const reverse = stateAfter(seed, played.actions.slice(0, from));
          const a = group.flatMap((entry) => applyAction(forward, entry.seat, entry.action));
          // In the other order a decisive answer (a ron nobody can outrank) may close the window
          // first, and the answers behind it have nothing left to apply — the table refuses those
          // as stale. What must not change is what the window produces.
          const b = [...group]
            .reverse()
            .flatMap((entry) =>
              legalActions(reverse, entry.seat).length === 0
                ? []
                : applyAction(reverse, entry.seat, entry.action),
            );
          expect(b, `${seed}: window at actions ${String(from)}…${String(to - 1)}`).toEqual(a);
          checked++;
        }
      }
      expect(checked).toBeGreaterThanOrEqual(8);
    }, 120_000);

    it('does not resolve a window on the human’s answer while a bot is still deciding', async () => {
      const gate = new GatedTimers();
      const played = build({ seed: 'local-human-first', fastBots: false, timers: gate });
      played.table.start();

      let checked = false;
      for (let step = 0; step < 20_000 && !played.table.gameOver && !checked; step++) {
        await flush();
        const prompt = played.table.promptFor(HUMAN);
        const botsAsked = SEATS.filter(
          (seat) => seat !== HUMAN && played.table.promptFor(seat) !== null,
        );
        if (prompt !== null && botsAsked.length > 0 && isCallWindow(prompt)) {
          // The human answers first, while the bots are held mid-thought.
          const before = played.events.length;
          const claim = prompt.options.find((option) => option.type !== 'pass')!;
          expect(await played.table.submit(prompt.promptId, claim)).toBeNull();
          await flush();
          expect(played.events.length, 'the window resolved before the bots answered').toBe(before);
          for (const seat of botsAsked) expect(played.table.promptFor(seat)).not.toBeNull();

          gate.open();
          await played.table.whenSettled();
          expect(played.events.length).toBeGreaterThan(before);
          checked = true;
          break;
        }
        if (prompt !== null && botsAsked.length === 0) {
          await played.table.submit(prompt.promptId, passOrDiscard(prompt));
        } else {
          gate.release();
        }
      }
      expect(checked, 'no call window where the human and a bot were both asked').toBe(true);
      played.table.dispose();
    });
  });

  describe('human decisions (M4.2) and holding (M4.4)', () => {
    it('reports every human answer, before it is applied, with the view and options it came from', async () => {
      const decisions: HumanDecision[] = [];
      const played = build({
        seed: 'local-decisions',
        listener: {
          decision: (decision) => {
            // Not applied yet: the log is exactly as long as the index the answer will take.
            expect(played.actions.length).toBe(decision.actionIndex);
            decisions.push(decision);
          },
        },
      });
      await playOut(played);

      const answers = played.actions
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => entry.seat === HUMAN && entry.action.type !== 'draw');
      expect(decisions.map((d) => d.actionIndex)).toEqual(answers.map(({ index }) => index));
      for (const decision of decisions) {
        expect(decision.view.mySeat).toBe(HUMAN);
        expect(decision.view.pendingPrompt?.options).toEqual(decision.options);
        // What was chosen is one of the things that was offered.
        expect(decision.options).toContainEqual(decision.chosen);
      }
    });

    it('applies the held answer and then waits: nothing moves until release', async () => {
      // The listener is built before the table it holds: it reaches it through this.
      const holder: { table?: LocalTable } = {};
      const played = build({
        seed: 'local-hold',
        listener: { decision: () => holder.table?.hold() },
      });
      const table = played.table;
      holder.table = table;
      table.start();
      await table.whenSettled();
      const prompt = table.promptFor(HUMAN);
      if (prompt === null) throw new Error('the dealer was not asked to discard');

      const before = played.actions.length;
      expect(await table.submit(prompt.promptId, passOrDiscard(prompt))).toBeNull();
      await table.whenSettled();
      await flush();
      expect(table.isHeld).toBe(true);
      // The human's own answer is in the log, and nothing after it.
      expect(played.actions.length).toBe(before + 1);
      expect(played.actions.at(-1)?.seat).toBe(HUMAN);

      table.release();
      await table.whenSettled();
      expect(table.isHeld).toBe(false);
      expect(played.actions.length).toBeGreaterThan(before + 1);
      table.dispose();
    });

    it('plays the same game held and released at every decision as it does unheld', async () => {
      const unheld = await playOut(build({ seed: 'local-hold-same' }));

      const holder: { table?: LocalTable } = {};
      const held = build({
        seed: 'local-hold-same',
        listener: { decision: () => holder.table?.hold() },
      });
      const table = held.table;
      holder.table = table;
      table.start();
      let holds = 0;
      for (let step = 0; step < 10_000 && !table.gameOver; step++) {
        await table.whenSettled();
        if (table.failed !== null) throw table.failed;
        if (table.isHeld) {
          holds++;
          table.release();
          continue;
        }
        if (table.gameOver) break;
        const prompt = table.promptFor(HUMAN)!;
        await table.submit(prompt.promptId, scriptedChoice(prompt, table.currentSeq));
      }
      expect(table.gameOver).toBe(true);
      expect(holds).toBeGreaterThan(10);
      expect(held.actions).toEqual(unheld.actions);
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Runs of consecutive actions applied at the same `seq`: the answers to one call window. Passes
 * and pending claims emit nothing, so a window's answers share a `seq` — and so does the draw that
 * follows a window everyone passed on, which is the table's own action and not an answer.
 */
function allWindows(played: Pick<Played, 'actions' | 'seqBefore'>): { from: number; to: number }[] {
  const { actions, seqBefore } = played;
  const windows: { from: number; to: number }[] = [];
  let from = 0;
  for (let index = 1; index <= seqBefore.length; index++) {
    const joins =
      index < seqBefore.length &&
      seqBefore[index] === seqBefore[from] &&
      actions[index]!.action.type !== 'draw';
    if (joins) continue;
    if (index - from > 1) windows.push({ from, to: index });
    from = index;
  }
  return windows;
}

function firstWindow(
  played: Pick<Played, 'actions' | 'seqBefore'>,
): { from: number; to: number } | null {
  return allWindows(played).find(({ from, to }) => to - from > 1) ?? null;
}

/** The engine state after a log prefix, dealt the same way the table deals. */
function stateAfter(seed: string, actions: readonly LoggedAction[]): GameState {
  const state = createGameState(seed, { ...STANDARD_RULES, length: 'tonpuusen' });
  startHand(state);
  for (const entry of actions) {
    if (state.phase === 'hand-end' && !state.gameOver) startHand(state);
    applyAction(state, entry.seat, entry.action);
  }
  return state;
}

function isCallWindow(prompt: Prompt): boolean {
  return (
    prompt.options.some((option) => option.type === 'pass') &&
    prompt.options.some((option) => ['chi', 'pon', 'daiminkan', 'ron'].includes(option.type))
  );
}

function passOrDiscard(prompt: Prompt): Action {
  return (
    prompt.options.find((option) => option.type === 'pass') ??
    prompt.options.find((option) => option.type === 'discard') ??
    prompt.options[0]!
  );
}

/** Lets microtasks and zero-delay timers run. */
async function flush(): Promise<void> {
  for (let index = 0; index < 5; index++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Timers whose waits resolve only when the test says so — or at once, after {@link open}. */
class GatedTimers implements Timers {
  private pending: (() => void)[] = [];
  private isOpen = false;

  delay(): { promise: Promise<void>; cancel: () => void } {
    if (this.isOpen) return { promise: Promise.resolve(), cancel: () => undefined };
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.pending.push(resolve);
    return { promise, cancel: () => undefined };
  }

  open(): void {
    this.isOpen = true;
    this.release();
  }

  release(): void {
    const pending = this.pending;
    this.pending = [];
    for (const resolve of pending) resolve();
  }
}
