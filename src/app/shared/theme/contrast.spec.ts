import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AA_LARGE, AA_TEXT, contrastRatio, parseHex } from './contrast';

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

interface Pair {
  foreground: string;
  background: string;
  minimum: number;
  what: string;
}

const text = (foreground: string, background: string, what: string): Pair => ({
  foreground,
  background,
  minimum: AA_TEXT,
  what,
});

const graphic = (foreground: string, background: string, what: string): Pair => ({
  foreground,
  background,
  minimum: AA_LARGE,
  what,
});

/** Everything a player has to read. Each must be at least 4.5:1 (D.1). */
const TEXT_PAIRS: Pair[] = [
  text('--plum', '--bg', 'text in the room'),
  text('--plum', '--glow', 'text in the glow behind the tray'),
  text('--plum', '--card', 'text on a card'),
  text('--plum', '--well', 'text in a well'),
  text('--plum', '--lilac', 'text on a soft fill and a plain button'),
  text('--plum', '--tray', 'text on the tray'),
  text('--plum', '--tray-hi', 'text at the lit middle of the tray'),
  text('--muted', '--bg', 'secondary text in the room'),
  text('--muted', '--card', 'secondary text on a card'),
  text('--muted', '--well', 'secondary text in a well'),
  text('--muted', '--lilac', 'secondary text on a soft fill'),
  text('--muted', '--tray', 'secondary text on the tray'),
  text('--berry', '--card', 'a slip, on a card'),
  text('--berry', '--berry-soft', 'the grade tag of a slip, and a `yours` chip'),
  text('--berry', '--bg', 'an error message in the room'),
  text('--jade', '--card', 'a gain, on a card'),
  text('--jade', '--jade-soft', 'a `best` chip'),
  text('--go-ink', '--go', 'the primary button and the "this one" tag'),
  text('--face-ink', '--tile', 'ink on a tile and on the coach'),
  text('--face-ink', '--av-0', 'the dealer avatar'),
  text('--face-ink', '--av-1', 'an avatar'),
  text('--face-ink', '--av-2', 'an avatar'),
  text('--face-ink', '--av-3', 'an avatar'),
  text('--face-ink', '--berry', 'the leave button'),
  text('--riichi-ink', '--riichi', 'the riichi tag'),
  text('--butter', '--card', 'the accent on a card'),
  text('--plum', '--berry-soft', 'text in a slip chip'),
  text('--plum', '--jade-soft', 'text in a best chip'),
  // Added after the S04a review: pairs the coach bubble's chips really draw.
  text('--muted', '--berry-soft', 'a secondary line in a `yours` chip'),
  text('--muted', '--jade-soft', 'a secondary line in a `best` chip'),
  text('--jade', '--well', 'a gain in a well (score changes, chips)'),
  text('--berry', '--well', 'a loss in a well'),
  text('--mj-hc-man', '--tile', 'a high-contrast man numeral'),
  text('--mj-hc-pin', '--tile', 'a high-contrast pin numeral'),
  text('--mj-hc-sou', '--tile', 'a high-contrast sou numeral'),
  // The app's own names, through the mapping: what every component written before D still reads.
  text('--mj-text', '--mj-felt', 'text on the felt'),
  text('--mj-text', '--mj-surface', 'text on a panel'),
  text('--mj-text', '--mj-surface-raised', 'button text'),
  text('--mj-text-muted', '--mj-surface', 'secondary text on a panel'),
  text('--mj-text-muted', '--mj-felt', 'secondary text on the felt'),
  text('--mj-accent-ink', '--mj-accent', 'text on the accent'),
  text('--mj-danger', '--mj-surface', 'an error message'),
  text('--mj-ok', '--mj-surface', 'a positive score change'),
];

/** Boundaries and graphical objects: AA asks for 3:1. */
const GRAPHIC_PAIRS: Pair[] = [
  graphic('--plum', '--bg', 'the focus ring in the room'),
  graphic('--plum', '--tray', 'the focus ring on the tray'),
  graphic('--tile', '--tray', 'a tile against the tray'),
  graphic('--back-edge', '--tray', "the edge of an opponent's tile back"),
  graphic('--back', '--card', 'a face-down tile on a card'),
  graphic('--riichi', '--tray', 'the riichi marker'),
  graphic('--mj-riichi-stick', '--card', 'a riichi stick on the dial'),
  graphic('--butter', '--tray', 'the turn ring'),
  graphic('--butter', '--card', 'the turn ring on a plate'),
  graphic('--berry', '--tray', "the flagged discard's ring in the pond"),
  graphic('--jade', '--bg', "the better cut's ring in the hand"),
  graphic('--line', '--card', 'a border on a card'),
  graphic('--mj-face-red', '--tile', 'a red five'),
  graphic('--mj-face-green', '--tile', 'hatsu'),
  graphic('--mj-face-blue', '--tile', 'a pin ring'),
];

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
      expect(
        Math.round(ratio * 100) / 100,
        `${pair.foreground} on ${pair.background}`,
      ).toBeGreaterThanOrEqual(pair.minimum);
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
