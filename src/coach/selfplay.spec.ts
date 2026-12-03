/**
 * M3.1 — what the drill generator needs from self-play: a game-wide action index that names a
 * decision exactly, a hook after every applied action, and a way to stop where it is.
 */

import { describe, expect, it } from 'vitest';

import { selfPlay, selfPlayAsync } from './selfplay.js';
import type { SelfPlayApplied, SelfPlayDecision } from './selfplay.js';

describe('selfPlay', () => {
  it('counts every applied action, and a decision’s index is the count before it', () => {
    const applied: number[] = [];
    const decisions: SelfPlayDecision[] = [];
    const result = selfPlay({
      seed: 'sp-spec',
      maxHands: 1,
      onApplied: (a) => applied.push(a.actionIndex),
      onDecision: (d) => decisions.push(d),
    });
    expect(result).toMatchObject({ hands: 1, stopped: false });
    expect(applied).toEqual(Array.from({ length: result.actions }, (_unused, i) => i + 1));
    for (const d of decisions) {
      expect(d.actionIndex).toBeGreaterThanOrEqual(d.step);
      expect(d.actionIndex).toBeLessThan(result.actions);
    }
  });

  it('is deterministic in its seed', () => {
    const trace = () => {
      const out: string[] = [];
      selfPlay({
        seed: 'sp-repeat',
        maxHands: 2,
        onDecision: (d) => out.push(`${String(d.actionIndex)}:${String(d.seat)}:${d.chosen.type}`),
      });
      return out;
    };
    expect(trace()).toEqual(trace());
  });

  it('stops where `until` says, and says so', () => {
    let seen = 0;
    const result = selfPlay({
      seed: 'sp-until',
      until: () => seen >= 5,
      onDecision: () => {
        seen++;
      },
    });
    expect(seen).toBe(5);
    expect(result).toMatchObject({ stopped: true, gameOver: false, decisions: 5 });
  });

  it('gives any seat’s view after an action, with no prompt in it', () => {
    let after: SelfPlayApplied | undefined;
    selfPlay({
      seed: 'sp-view',
      until: () => after !== undefined,
      onApplied: (a) => {
        if (a.action.type === 'discard') after = a;
      },
    });
    expect(after).toBeDefined();
    const view = after!.viewOf(after!.seat);
    expect(view.pendingPrompt).toBeNull();
    expect(view.mySeat).toBe(after!.seat);
    expect(view.players[after!.seat]!.discards.length).toBeGreaterThan(0);
  });

  it('the async form plays the same game', async () => {
    const sync = selfPlay({ seed: 'sp-async', maxHands: 2 });
    const async = await selfPlayAsync({ seed: 'sp-async', maxHands: 2 });
    expect(async).toEqual(sync);
  });
});
