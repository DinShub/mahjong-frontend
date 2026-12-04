import { Injectable, inject } from '@angular/core';

import { SettingsService } from '@core/settings/settings.service';

/**
 * The motion table of `docs/08-graphics-ux.md` §4, as data.
 *
 * All of it runs on the Web Animations API rather than CSS transitions, for the reason that
 * section gives: *"an interrupted CSS transition on a re-render produces the wrong final
 * position; explicit animations can be cancelled and finished deterministically."* An `Animation`
 * object can be told to `finish()`, and the event queue does exactly that when it catches up.
 */
export type MotionName =
  | 'draw'
  | 'discard'
  | 'tsumogiri'
  | 'call'
  | 'riichi'
  | 'dora'
  | 'agari'
  | 'score'
  | 'overlay'
  | 'bubble'
  | 'hop'
  | 'tag'
  | 'buddy';

export interface Motion {
  keyframes: Keyframe[];
  duration: number;
  easing: string;
  /** Delay before it starts, in ms. */
  delay?: number;
  /**
   * Mochi's moments (docs/08 §4): *"a click or key press finishes any of these at once, and none
   * of them waits on input."* A skippable motion is finished by the next pointer press or key,
   * anywhere on the page, so a player who has seen it once never waits for it again.
   */
  skippable?: boolean;
}

const ARC_OUT = 'cubic-bezier(0.22, 0.9, 0.28, 1)';
/** Mochi's spring, for things that pop (docs/08 §4). */
const SPRING_SOFT = 'cubic-bezier(0.3, 1.4, 0.5, 1)';

export const MOTIONS: Readonly<Record<MotionName, Motion>> = {
  // The tile arrives at the hand's right edge from the wall.
  draw: {
    keyframes: [
      { transform: 'translate(26px, -14px) scale(0.94)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    duration: 140,
    easing: ARC_OUT,
  },
  // Into the pond from the direction of its owner's hand, with the slight rotation of a real throw.
  discard: {
    keyframes: [
      { transform: 'translateY(-52px) rotate(-8deg) scale(1.04)', opacity: 0.2 },
      { transform: 'none', opacity: 1 },
    ],
    duration: 180,
    easing: ARC_OUT,
  },
  tsumogiri: {
    keyframes: [
      { transform: 'translate(28px, -52px) rotate(6deg)', opacity: 0.2 },
      { transform: 'none', opacity: 1 },
    ],
    duration: 180,
    easing: ARC_OUT,
  },
  // The meld assembles: it comes in from the pond side and settles.
  call: {
    keyframes: [
      { transform: 'translateX(-70px) scale(0.9)', opacity: 0 },
      { transform: 'translateX(6px) scale(1.02)', opacity: 1, offset: 0.7 },
      { transform: 'none', opacity: 1 },
    ],
    duration: 320,
    easing: ARC_OUT,
  },
  riichi: {
    keyframes: [
      { transform: 'translateY(-40px) rotate(0deg)', opacity: 0 },
      { transform: 'translateY(-8px) rotate(90deg)', opacity: 1, offset: 0.6 },
      // UX-04: end where the tile rests — rotated (tile.component's `:host(.rotated)`). Ending
      // on `none` un-rotated it over the last 40 % and snapped it back when the animation let go.
      { transform: 'translateY(0) rotate(90deg)' },
    ],
    duration: 500,
    easing: ARC_OUT,
  },
  // The indicator flips face-up on its Y axis.
  dora: {
    keyframes: [
      { transform: 'perspective(320px) rotateY(90deg)', opacity: 0.4 },
      { transform: 'perspective(320px) rotateY(0deg)', opacity: 1 },
    ],
    duration: 400,
    easing: 'ease-out',
  },
  agari: {
    keyframes: [
      { transform: 'translateY(38px) scale(0.97)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    duration: 1200,
    easing: ARC_OUT,
  },
  score: {
    keyframes: [
      { transform: 'translateY(8px)', opacity: 0 },
      { transform: 'translateY(-10px)', opacity: 1, offset: 0.3 },
      { transform: 'translateY(-18px)', opacity: 0 },
    ],
    duration: 600,
    easing: 'ease-out',
  },
  overlay: {
    keyframes: [{ opacity: 0 }, { opacity: 1 }],
    duration: 180,
    easing: 'ease-out',
  },

  // --- Mochi (D.11): the prototype's own values ---------------------------------------------
  // The coach speaks: the bubble pops out of the coach tile, 40% → 104% → 100%.
  bubble: {
    keyframes: [
      { transform: 'scale(0.4)', opacity: 0 },
      { transform: 'scale(1.04)', opacity: 1, offset: 0.7 },
      { transform: 'scale(1)', opacity: 1 },
    ],
    duration: 480,
    delay: 120,
    easing: SPRING_SOFT,
    skippable: true,
  },
  // …and the coach bobs as it does.
  buddy: {
    keyframes: [
      { transform: 'translateY(0)' },
      { transform: 'translateY(-10px)' },
      { transform: 'translateY(0)' },
    ],
    duration: 360,
    easing: 'ease-out',
    skippable: true,
  },
  // The better cut hops twice in your hand…
  hop: {
    keyframes: [
      { transform: 'none' },
      { transform: 'translateY(-16px)', offset: 0.2 },
      { transform: 'none', offset: 0.42 },
      { transform: 'translateY(-10px)', offset: 0.6 },
      { transform: 'none', offset: 0.8 },
      { transform: 'none' },
    ],
    duration: 1000,
    delay: 500,
    easing: 'ease-in-out',
    skippable: true,
  },
  // …and the "this one" tag rises in over it, then holds.
  tag: {
    keyframes: [
      { opacity: 0, transform: 'translateY(8px)' },
      { opacity: 1, transform: 'none' },
    ],
    duration: 300,
    delay: 650,
    easing: 'ease-out',
    skippable: true,
  },
};

@Injectable({ providedIn: 'root' })
export class MotionService {
  private readonly settings = inject(SettingsService);

  /** True when animation should be skipped entirely — the state still applies, instantly. */
  get reduced(): boolean {
    return this.settings.reducedMotion();
  }

  /**
   * Play one of the named motions. Returns the `Animation` so a caller can `finish()` it — which
   * is what the catch-up path does, and the reason none of this is a CSS transition.
   */
  play(
    element: Element,
    name: MotionName,
    overrides: KeyframeAnimationOptions = {},
  ): Animation | null {
    if (this.reduced) return null;
    const motion = MOTIONS[name];
    const target = element as Element & {
      animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Animation;
    };
    // jsdom has no Web Animations API; a component test asserts state, not tweens.
    if (typeof target.animate !== 'function') return null;
    const animation = target.animate(motion.keyframes, {
      duration: motion.duration,
      easing: motion.easing,
      // A delayed entrance holds its first frame until it starts, or the element would flash in
      // at full size and then pop.
      fill: motion.delay !== undefined ? 'backwards' : 'none',
      ...(motion.delay !== undefined ? { delay: motion.delay } : {}),
      ...overrides,
    });
    if (motion.skippable === true) finishOnInput(animation);
    return animation;
  }
}

/**
 * Finish `animation` at the next pointer press or key, wherever it lands (docs/08 §4). Capture
 * phase, so it runs before anything the press goes on to do, and never cancels the press itself:
 * the click still reaches its button, it just no longer has a moving thing under it.
 */
export function finishOnInput(animation: Animation): void {
  const target = globalThis as typeof globalThis & EventTarget;
  const finish = (): void => {
    try {
      animation.finish();
    } catch {
      // An animation with an infinite duration cannot be finished; none of ours is.
    }
  };
  const options = { capture: true } as const;
  const stop = (): void => {
    target.removeEventListener('pointerdown', finish, options);
    target.removeEventListener('keydown', finish, options);
  };
  target.addEventListener('pointerdown', finish, options);
  target.addEventListener('keydown', finish, options);
  animation.finished.then(stop, stop);
}
