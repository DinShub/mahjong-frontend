import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { analyzeEfficiency, gradeEfficiency } from '@coach/efficiency.js';
import { viewOf } from '@coach/testkit.js';
import type { TileStr } from '@contracts/tiles';

import { STORAGE_KEY } from '@core/i18n/locale';

import { MOTIONS } from '@shared/motion/motion';

import { HandComponent } from './hand.component';

/**
 * Regression review (S04a, milestone D): the better-cut mark (`betterTile` → `betterSlot`).
 *
 * The coach names a *face*, and `efficiency.ts` names it "as the learner holds it" (`heldAs`,
 * efficiency.ts:124-129): the plain `5p` whenever the hand holds a plain 5p, and `0p` only when
 * the red one is the only five held. The hand must ring that face. It matches by *kind* instead
 * (`tileStrToKind`), and the hand sorts the red five first (`compareTileStr`), so a plain-5p
 * recommendation rings the red five — the coach visibly tells the learner to throw their dora.
 */

function render(hand: readonly TileStr[], drawn: TileStr | null, better: TileStr | null) {
  TestBed.configureTestingModule({ imports: [HandComponent] });
  const fixture = TestBed.createComponent(HandComponent);
  fixture.componentRef.setInput('hand', hand);
  fixture.componentRef.setInput('drawn', drawn);
  fixture.componentRef.setInput('interactive', true);
  fixture.componentRef.setInput('betterTile', better);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const ringed = (root: HTMLElement): string[] =>
  [...root.querySelectorAll('mj-tile.better')].map((el) => el.getAttribute('data-tile') ?? '?');

describe('HandComponent — the better cut on a red five (review R1, R5)', () => {
  afterEach(() => {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
    TestBed.resetTestingModule();
  });

  it('rings the plain 5p the analyzer names, not the red 0p beside it (a real verdict)', () => {
    // A real analyzer verdict: 1-2-3-4-0-5-6p, 3m, 2-4-5-7-9s, 3z; drawn 2p. The best cut is a 5p,
    // and because a plain 5p is held the coach names it `5p` (heldAs), not `0p`.
    const view = viewOf({ hand: '3p3z4p4s9s6p5s1p7s3m2s0p5p', drawn: '2p' });
    const verdict = gradeEfficiency(analyzeEfficiency(view), '3m');
    expect(verdict.better?.[0]).toBe('5p');

    const me = view.players[0]!;
    const root = render(me.hand as TileStr[], me.drawn as TileStr | null, verdict.better![0]!);

    // One ring, on the tile the coach named.
    expect(ringed(root)).toEqual(['5p']);
    const tag = root.querySelector('[data-testid="this-one"]');
    expect(tag?.closest('.slot')?.querySelector('mj-tile')?.getAttribute('data-tile')).toBe('5p');
  });

  it('rings the drawn plain 5p (a tsumogiri) rather than the red 0p in the hand', () => {
    // The same fourteen tiles, but the plain 5p is the one just drawn. The coach still names `5p`
    // — cut the tile you drew — and the mark lands on the red five inside the hand instead: the
    // wrong face *and* the wrong place (tedashi vs tsumogiri is what opponents read).
    const view = viewOf({ hand: '3p3z4p4s9s6p5s1p7s3m2s0p2p', drawn: '5p' });
    const verdict = gradeEfficiency(analyzeEfficiency(view), '3m');
    expect(verdict.better?.[0]).toBe('5p');

    const me = view.players[0]!;
    const root = render(me.hand as TileStr[], me.drawn as TileStr | null, verdict.better![0]!);

    expect(ringed(root)).toEqual(['5p']);
    expect(root.querySelector('mj-tile.better')?.getAttribute('data-testid')).toBe('hand-0');
  });
});

describe('HandComponent — the better-cut hop (review R1, R5)', () => {
  const realAnimate = (Element.prototype as { animate?: unknown }).animate;

  afterEach(() => {
    (Element.prototype as { animate?: unknown }).animate = realAnimate;
    TestBed.resetTestingModule();
  });

  it('hops for each new mark, even when the new mark lands on the same slot as the last', () => {
    // jsdom has no Web Animations; a stub that records what was played on what.
    const played: { motion: Keyframe[]; tile: string | null }[] = [];
    (Element.prototype as { animate?: unknown }).animate = function (
      this: Element,
      keyframes: Keyframe[],
    ) {
      played.push({ motion: keyframes, tile: this.getAttribute('data-tile') });
      return { finished: new Promise(() => undefined), finish: () => undefined } as unknown;
    };
    const hops = () => played.filter((p) => p.motion === MOTIONS.hop.keyframes);

    TestBed.configureTestingModule({ imports: [HandComponent] });
    const fixture = TestBed.createComponent(HandComponent);
    // Drill 1: the coach marks 9s, the 13th tile of the sorted hand.
    fixture.componentRef.setInput('hand', [
      ...'1m 2m 3m 4p 5p 6p 7p 8p 9p 2s 3s 4s 9s'.split(' '),
    ] as TileStr[]);
    fixture.componentRef.setInput('betterTile', '9s');
    fixture.detectChanges();
    expect(hops().map((h) => h.tile)).toEqual(['9s']);

    // Drill 2: a new hand, a new verdict, and the mark is 7z — also the 13th tile.
    fixture.componentRef.setInput('hand', [
      ...'1m 1m 2p 3p 4p 6s 7s 8s 1z 1z 5z 6z 7z'.split(' '),
    ] as TileStr[]);
    fixture.componentRef.setInput('betterTile', '7z');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('mj-tile.better')?.getAttribute('data-tile')).toBe(
      '7z',
    );
    expect(hops().map((h) => h.tile)).toEqual(['9s', '7z']);
  });
});
