import type { Page } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { renderedText } from '../../../../e2e/support/contrast';

import { contrastRatio } from './contrast';
import type { Rgb } from './contrast';

/**
 * **[M6.5, S08 review]** The rendered contrast audit's own arithmetic.
 *
 * `opacity` fades a whole group: the background it is set on, and everything inside, fades toward
 * whatever is behind the group just as the text does. `renderedText` once folded it into the text
 * colour alone, so a faded panel — the usual way to show a "quiet" control — was measured on a
 * background it does not have, and a real AA failure passed. This holds the fix.
 *
 * `renderedText` is the function the Playwright spec runs inside the page (`page.evaluate`); here it
 * runs in jsdom with the few layout APIs jsdom lacks stubbed, every style set inline, so the
 * computed values are exactly the ones written.
 */

const fakePage = { evaluate: async (fn: () => unknown) => fn() } as unknown as Page;

function rgb(css: string): Rgb {
  const [r, g, b] = (/(\d+), (\d+), (\d+)/.exec(css) ?? []).slice(1).map(Number);
  return { r: r!, g: g!, b: b! } as Rgb;
}

const BASE = 'opacity: 1; clip-path: none; font-size: 16px; font-weight: 400;';

describe('S08 review: the rendered contrast audit', () => {
  const saved = {
    check: (Element.prototype as { checkVisibility?: unknown }).checkVisibility,
    rect: Element.prototype.getBoundingClientRect,
  };

  beforeEach(() => {
    (Element.prototype as unknown as { checkVisibility: () => boolean }).checkVisibility = () =>
      true;
    Element.prototype.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 20, width: 120, height: 20 }) as DOMRect;
    document.documentElement.setAttribute('style', `${BASE} background-color: rgb(255, 255, 255);`);
    document.body.setAttribute('style', `${BASE} background-color: rgb(255, 255, 255);`);
  });

  afterEach(() => {
    (Element.prototype as { checkVisibility?: unknown }).checkVisibility = saved.check;
    Element.prototype.getBoundingClientRect = saved.rect;
    document.body.innerHTML = '';
    document.body.removeAttribute('style');
    document.documentElement.removeAttribute('style');
  });

  it('a faded panel is measured on the background it really shows, not its unfaded one', async () => {
    // White text on a black panel at half opacity, on a white page. On screen the panel is
    // rgb(128, 128, 128) and the text stays white: 3.9:1, under AA's 4.5:1.
    document.body.innerHTML = `
      <div style="${BASE} opacity: 0.5; background-color: rgb(0, 0, 0);">
        <span style="${BASE} color: rgb(255, 255, 255);">Quiet option</span>
      </div>`;
    const onScreen = contrastRatio(
      { r: 255, g: 255, b: 255 } as Rgb,
      {
        r: 128,
        g: 128,
        b: 128,
      } as Rgb,
    );
    expect(onScreen).toBeLessThan(4.5);

    const items = (await renderedText(fakePage)).filter((item) => item.text === 'Quiet option');
    expect(items).toHaveLength(1);
    const measured = contrastRatio(rgb(items[0]!.foreground), rgb(items[0]!.backgrounds[0]!));
    // The audit must see a failure where the screen has one.
    expect(measured, `${items[0]!.foreground} on ${items[0]!.backgrounds[0]!}`).toBeLessThan(4.5);
  });
});
