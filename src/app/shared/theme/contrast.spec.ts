import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { contrastRatio, parseHex } from './contrast';
import { GRAPHIC_PAIRS, TEXT_PAIRS } from './contrast-pairs';

/**
 * The contrast audit, as a test rather than a one-off spreadsheet.
 *
 * There is one look, dark Mochi (`SPEC.md` A21), set once on `:root` in `styles.scss`. This reads
 * that block, resolves every `var()` the way the browser would, and holds each pair that actually
 * appears on screen to WCAG AA: 4.5:1 for text, 3:1 for boundaries and graphical objects. Doing it
 * by eye once is how a palette passes on the day it is checked and fails three commits later, when a
 * token is nudged a shade to look nicer.
 */

function rootTokens(): Record<string, string> {
  const css = readFileSync(join(process.cwd(), 'src', 'styles.scss'), 'utf8');
  const block = /\n:root \{([\s\S]*?)\n\}/.exec(css);
  expect(block, 'no `:root {` token block in styles.scss').not.toBeNull();

  const tokens: Record<string, string> = {};
  // Comments first: a `;` or a `--name:` inside one is not a declaration.
  const body = block![1]!.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    tokens[name!] = value!.trim();
  }
  return tokens;
}

/** `var(--a)` → whatever `--a` is, followed as far as it goes. */
function resolve(tokens: Record<string, string>, name: string): string | undefined {
  let value = tokens[name];
  for (let depth = 0; value !== undefined && depth < 10; depth += 1) {
    const reference = /^var\((--[\w-]+)\)$/.exec(value);
    if (reference === null) return value;
    value = tokens[reference[1]!];
  }
  return value;
}

// [M6.5] The pairs live in `contrast-pairs.ts`, so `e2e/contrast.spec.ts` can check that every
// pair a screen renders is one of them.

describe('dark Mochi contrast', () => {
  const tokens = rootTokens();

  it('is one block on :root, with no theme class left', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'styles.scss'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(css).not.toMatch(/\.theme-(classic-green|dark)/);
    expect(css).not.toMatch(/prefers-color-scheme/);
  });

  it('defines every token the pairs reference, as a colour', () => {
    for (const pair of [...TEXT_PAIRS, ...GRAPHIC_PAIRS]) {
      for (const name of [pair.foreground, pair.background]) {
        const value = resolve(tokens, name);
        expect(value, `${name} is missing`).toBeDefined();
        expect(
          parseHex(value ?? ''),
          `${name} = ${String(value)} is not a hex colour`,
        ).not.toBeNull();
      }
    }
  });

  for (const pair of [...TEXT_PAIRS, ...GRAPHIC_PAIRS]) {
    it(`${pair.what} meets ${String(pair.minimum)}:1`, () => {
      const foreground = parseHex(resolve(tokens, pair.foreground) ?? '');
      const background = parseHex(resolve(tokens, pair.background) ?? '');
      expect(foreground).not.toBeNull();
      expect(background).not.toBeNull();
      const ratio = contrastRatio(foreground!, background!);
      // [S08] The ratio as computed, not rounded: rounding first would pass 4.495:1, which AA fails.
      expect(ratio, `${pair.foreground} on ${pair.background}`).toBeGreaterThanOrEqual(
        pair.minimum,
      );
    });
  }

  it('maps the app tokens onto the palette as docs/08 §6 says', () => {
    expect(tokens['--mj-felt']).toBe('var(--tray)');
    expect(tokens['--mj-surface']).toBe('var(--card)');
    expect(tokens['--mj-text']).toBe('var(--plum)');
    expect(tokens['--mj-text-muted']).toBe('var(--muted)');
    expect(tokens['--mj-danger']).toBe('var(--berry)');
    expect(tokens['--mj-ok']).toBe('var(--jade)');
    expect(tokens['--mj-accent']).toBe('var(--butter)');
  });

  it('computes the reference ratios correctly', () => {
    expect(contrastRatio(parseHex('#000')!, parseHex('#fff')!)).toBeCloseTo(21, 5);
    expect(contrastRatio(parseHex('#fff')!, parseHex('#fff')!)).toBeCloseTo(1, 5);
  });
});
