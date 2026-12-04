import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

/**
 * **[M6.5]** The rendered half of the contrast audit (audit card A11Y-02).
 *
 * axe's `color-contrast` rule measures text on a flat colour and gives up — *incomplete*, not a
 * failure — on text over a gradient, which in dark Mochi is every heading, lede and prompt in the
 * room. So nothing measured them, and the unit audit (`contrast.spec.ts`) only checks the pairs it
 * is told about: a component that draws a new pair is checked by neither.
 *
 * This reads what the page really draws: for each visible piece of text, its colour, and every
 * colour behind it — a flat background, or each stop of a gradient — with translucency and opacity
 * composited as the browser does.
 * Each is mapped back to the palette tokens it is. {@link `e2e/contrast.spec.ts`} then holds every
 * rendered pair to two things: the ratio itself, and a line in the unit audit's list.
 */

export interface RenderedText {
  /** A short, readable path to the element, for the failure message. */
  where: string;
  text: string;
  /** `rgb(r, g, b)` of the text, alpha folded in against the background it is checked on. */
  foreground: string;
  /** Each colour the text can sit on: one, or a gradient's stops. */
  backgrounds: string[];
  /** Large text, for which AA asks 3:1 (24 px, or 18.66 px bold). */
  large: boolean;
}

export interface Target {
  where: string;
  text: string;
  width: number;
  height: number;
}

/**
 * **[M6.6]** Every control on the page smaller than 24 × 24 CSS px as drawn, transforms included
 * (WCAG 2.5.8, audit card A11Y-06). Skipped, as 2.5.8 skips them: a link inside a sentence (the
 * *inline* exception), and what cannot be used — hidden, disabled, or under a modal's inert page.
 * A checkbox is measured itself, not with its label: the card asks for the box to be raised.
 */
export async function smallTargets(page: Page): Promise<Target[]> {
  return page.evaluate(() => {
    const selector = [
      'button',
      'a[href]',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      'summary',
      '[role="button"]',
      '[role="radio"]',
      '[role="checkbox"]',
      '[role="switch"]',
      '[role="tab"]',
      '[role="slider"]',
    ].join(', ');
    const out: { where: string; text: string; width: number; height: number }[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (element.closest('[aria-hidden="true"], [inert]') !== null) continue;
      if (element.matches(':disabled, [aria-disabled="true"]')) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(element);
      if (style.clipPath !== 'none' || style.clip.startsWith('rect')) continue;
      const box = element.getBoundingClientRect();
      if (box.width <= 1 && box.height <= 1) continue;
      // Inline: a link whose block reads on past it is part of a sentence.
      if (element.tagName === 'A' && style.display === 'inline') {
        const block = element.parentElement;
        const own = element.textContent?.trim().length ?? 0;
        if (block !== null && (block.textContent?.trim().length ?? 0) > own + 2) continue;
      }
      // 24 px, less a hundredth for sub-pixel layout (a 24 px box can measure 23.997); no more.
      if (box.width >= 23.99 && box.height >= 23.99) continue;
      const id = element.getAttribute('data-testid');
      const cls = [...element.classList]
        .filter((c) => !c.startsWith('ng-'))
        .slice(0, 2)
        .join('.');
      out.push({
        where: `${element.tagName.toLowerCase()}${id === null ? '' : `[${id}]`}${cls === '' ? '' : `.${cls}`}${element instanceof HTMLInputElement ? `(${element.type})` : ''}`,
        text: (element.textContent ?? element.getAttribute('aria-label') ?? '').trim().slice(0, 30),
        width: Math.round(box.width * 10) / 10,
        height: Math.round(box.height * 10) / 10,
      });
    }
    return out;
  });
}

/** Every `--token` on `:root` in `styles.scss`, as written there. */
export function paletteTokens(): string[] {
  const css = readFileSync(
    fileURLToPath(new URL('../../src/styles.scss', import.meta.url)),
    'utf8',
  );
  const block = /\n:root \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  const body = block.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...body.matchAll(/(--[\w-]+):/g)].map((match) => match[1]!);
}

/** The computed `rgb(…)` of each token, read in the page, so it matches `getComputedStyle`. */
export async function tokenColours(page: Page, tokens: string[]): Promise<Map<string, string[]>> {
  const pairs = await page.evaluate((names) => {
    const probe = document.createElement('i');
    document.body.append(probe);
    const out: [string, string][] = [];
    for (const name of names) {
      probe.style.color = '';
      probe.style.color = `var(${name})`;
      const value = getComputedStyle(probe).color;
      // An unset or non-colour token resolves to the inherited colour; keep only real colours.
      if (getComputedStyle(document.documentElement).getPropertyValue(name).trim() !== '') {
        out.push([value, name]);
      }
    }
    probe.remove();
    return out;
  }, tokens);
  const byColour = new Map<string, string[]>();
  for (const [colour, name] of pairs) {
    byColour.set(colour, [...(byColour.get(colour) ?? []), name]);
  }
  return byColour;
}

/**
 * The visible text on the page, each with its colour and what it sits on. Skipped, as WCAG 1.4.3
 * skips them: text that is not visible (screen-reader-only, `aria-hidden` decoration), disabled
 * controls, and text inside an image (tiles are pictures).
 *
 * **[S08]** Also the text a field shows — its value, or its `::placeholder` when empty — which is
 * no text node, so the walk alone never saw it. And opacity is applied as the browser applies it:
 * to a whole group, the element's own background and everything inside it, faded toward what is
 * behind the group. Folding it into the text colour alone measured a faded panel's text against the
 * panel's unfaded background, and passed a real failure (S08 review).
 */
export async function renderedText(page: Page): Promise<RenderedText[]> {
  return page.evaluate(() => {
    type Rgba = [number, number, number, number];

    const parse = (value: string): Rgba | null => {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      if (match === null) return null;
      const parts = match[1]!
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number);
      return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
    };
    /** `top` painted over `under`, unrounded: rounding happens once, when the colour is reported. */
    const over = (top: Rgba, under: Rgba): Rgba => {
      const a = top[3];
      return [
        top[0] * a + under[0] * (1 - a),
        top[1] * a + under[1] * (1 - a),
        top[2] * a + under[2] * (1 - a),
        1,
      ];
    };
    const css = (colour: Rgba): string =>
      `rgb(${String(Math.round(colour[0]))}, ${String(Math.round(colour[1]))}, ${String(Math.round(colour[2]))})`;
    const gradientStops = (image: string): Rgba[] =>
      image === 'none' || image === ''
        ? []
        : [...image.matchAll(/rgba?\([^)]+\)/g)]
            .map((match) => parse(match[0]))
            .filter((c): c is Rgba => c !== null);

    interface Paint {
      colour: Rgba | null;
      stops: Rgba[];
      opacity: number;
    }
    /** From the root down to `element`: the background each paints, and its opacity. */
    const chain = (element: Element): Paint[] => {
      const nodes: Element[] = [];
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        nodes.unshift(node);
      }
      return nodes.map((node) => {
        const style = getComputedStyle(node);
        const colour = parse(style.backgroundColor);
        const opacity = Number(style.opacity);
        return {
          colour: colour !== null && colour[3] > 0 ? colour : null,
          stops: gradientStops(style.backgroundImage),
          opacity: Number.isFinite(opacity) && style.opacity !== '' ? opacity : 1,
        };
      });
    };
    /** Every way to take one stop of each gradient in the chain (at most 64): one background each. */
    const picks = (paints: Paint[]): (Rgba | null)[][] => {
      let out: (Rgba | null)[][] = [[]];
      for (const paint of paints) {
        const options: (Rgba | null)[] = paint.stops.length === 0 ? [null] : paint.stops;
        out = out.flatMap((picked) => options.map((stop) => [...picked, stop])).slice(0, 64);
      }
      return out;
    };
    /**
     * The colour at one point of the element's box, `ink` on top when given. Each node paints its
     * background colour, then its gradient (CSS paints the image over the colour); a node with
     * opacity opens a group that is faded onto what was behind it when the group closes, innermost
     * first — after the text, which is inside every group on the chain. An unpainted page is white.
     */
    const composite = (paints: Paint[], picked: (Rgba | null)[], ink: Rgba | null): Rgba => {
      let state: Rgba = [255, 255, 255, 1];
      const groups: { outside: Rgba; opacity: number }[] = [];
      paints.forEach((paint, index) => {
        if (paint.opacity < 1) groups.push({ outside: state, opacity: paint.opacity });
        if (paint.colour !== null) state = over(paint.colour, state);
        const stop = picked[index];
        if (stop !== null && stop !== undefined) state = over(stop, state);
      });
      if (ink !== null) state = over(ink, state);
      for (const group of groups.reverse()) {
        state = over([state[0], state[1], state[2], group.opacity], group.outside);
      }
      return state;
    };

    const label = (element: Element): string => {
      const parts: string[] = [];
      for (
        let node: Element | null = element;
        node !== null && parts.length < 4;
        node = node.parentElement
      ) {
        const id = node.getAttribute('data-testid');
        const cls = [...node.classList]
          .filter((c) => !c.startsWith('ng-'))
          .slice(0, 2)
          .join('.');
        parts.unshift(
          `${node.tagName.toLowerCase()}${id === null ? '' : `[${id}]`}${cls === '' ? '' : `.${cls}`}`,
        );
        if (id !== null) break;
      }
      return parts.join(' > ');
    };

    /** Whether WCAG 1.4.3 asks anything of text in `element`. */
    const measured = (element: Element): boolean => {
      if (element.closest('[aria-hidden="true"], script, style, template, svg, option') !== null)
        return false;
      if (element.closest(':disabled, [aria-disabled="true"]') !== null) return false;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        return false;
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) return false;
      const style = getComputedStyle(element);
      return style.clipPath === 'none' && !style.clip.startsWith('rect');
    };

    const out: {
      where: string;
      text: string;
      foreground: string;
      backgrounds: string[];
      large: boolean;
    }[] = [];
    /** One entry per distinct pair `element`'s text makes, over each background it can sit on. */
    const add = (
      element: Element,
      text: string,
      colour: Rgba,
      style: CSSStyleDeclaration,
    ): void => {
      const paints = chain(element);
      const size = Number.parseFloat(style.fontSize);
      const bold = Number(style.fontWeight) >= 700;
      const seen = new Set<string>();
      for (const picked of picks(paints)) {
        const foreground = css(composite(paints, picked, colour));
        const background = css(composite(paints, picked, null));
        if (seen.has(`${foreground}|${background}`)) continue;
        seen.add(`${foreground}|${background}`);
        out.push({
          where: label(element),
          text: text.slice(0, 40),
          foreground,
          backgrounds: [background],
          large: size >= 24 || (bold && size >= 18.66),
        });
      }
    };

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const done = new Set<Element>();
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      const content = text.textContent?.trim() ?? '';
      const element = text.parentElement;
      if (content === '' || element === null || done.has(element)) continue;
      done.add(element);
      if (!measured(element)) continue;
      const style = getComputedStyle(element);
      const colour = parse(style.color);
      if (colour !== null) add(element, content, colour, style);
    }

    // What a field shows is not a text node: its value, or its placeholder while it is empty.
    const NOT_TEXT = ['checkbox', 'radio', 'range', 'file', 'color', 'hidden', 'image'];
    for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input, textarea',
    )) {
      if (field instanceof HTMLInputElement && NOT_TEXT.includes(field.type)) continue;
      if (!measured(field)) continue;
      const empty = field.value === '';
      const shown = empty ? field.placeholder : field.value;
      if (shown.trim() === '') continue;
      const style = getComputedStyle(field, empty ? '::placeholder' : null);
      const colour = parse(style.color);
      // A password's characters are dots: never copy what was typed into a report.
      const text = field.type === 'password' && !empty ? '••••' : shown.trim();
      if (colour !== null) add(field, `${empty ? 'placeholder: ' : ''}${text}`, colour, style);
    }
    return out;
  });
}
