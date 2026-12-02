import { describe, expect, it, vi } from 'vitest';

import { MOTIONS, finishOnInput } from './motion';

/**
 * D.11 (docs/08 §4): Mochi's moments — the bubble pop, the coach's bob, the better-cut hop and its
 * tag — are finished by the next pointer press or key, and nothing else about them changes input.
 */

function fakeAnimation(): {
  animation: Animation;
  finish: ReturnType<typeof vi.fn>;
  end: () => void;
} {
  let end = (): void => undefined;
  const finished = new Promise<Animation>((resolve) => {
    end = () => resolve(animation);
  });
  const finish = vi.fn(() => end());
  const animation = { finish, finished } as unknown as Animation;
  return { animation, finish, end };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('finishOnInput', () => {
  it('finishes the animation on the next key press, then stops listening', async () => {
    const { animation, finish } = fakeAnimation();
    finishOnInput(animation);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    expect(finish).toHaveBeenCalledTimes(1);

    await flush();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    window.dispatchEvent(new Event('pointerdown'));
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('finishes it on a pointer press, anywhere on the page, without stopping the press', () => {
    const { animation, finish } = fakeAnimation();
    finishOnInput(animation);
    const press = new Event('pointerdown', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(press);
    expect(finish).toHaveBeenCalledTimes(1);
    // The press goes on to whatever it was for.
    expect(press.defaultPrevented).toBe(false);
  });

  it('lets go of its listeners when the animation ends by itself', async () => {
    const { animation, finish, end } = fakeAnimation();
    finishOnInput(animation);
    end();
    await flush();
    finish.mockClear();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(finish).not.toHaveBeenCalled();
  });
});

describe('the Mochi motions', () => {
  it('use the prototype’s values, and every one of them can be finished by input', () => {
    expect(MOTIONS.bubble.duration).toBe(480);
    expect(MOTIONS.bubble.easing).toBe('cubic-bezier(0.3, 1.4, 0.5, 1)');
    expect(MOTIONS.bubble.keyframes.map((k) => k['transform'])).toEqual([
      'scale(0.4)',
      'scale(1.04)',
      'scale(1)',
    ]);
    expect(MOTIONS.hop.duration).toBe(1000);
    for (const name of ['bubble', 'buddy', 'hop', 'tag'] as const) {
      expect(MOTIONS[name].skippable, name).toBe(true);
    }
    // The game's own motions keep their old behaviour.
    expect(MOTIONS.discard.skippable).toBeUndefined();
  });
});
