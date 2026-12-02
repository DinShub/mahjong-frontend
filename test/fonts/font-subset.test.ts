import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// @ts-expect-error — a plain-JS build script with no declarations; its exports are tested here.
import * as build from '../../scripts/build-font-subset.mjs';

/**
 * TASKS D.3, `SPEC.md` A23, docs/08 §6 and §8: M PLUS Rounded 1c ships as three self-hosted subset
 * `woff2` files, ≤ 150 KB together, holding Latin, the four winds, `局` and the kanji in
 * `yaku-names.ts` — every one the font has.
 *
 * The coverage checks read the shipped woff2 files themselves (HarfBuzz, through the build
 * script's `codePointsOf`). The first version of this test trusted the manifest, and the S04a
 * review found the manifest listing two kanji, 發 and 槓, that no subset held: the font has no
 * glyph for either. They are declared now, as `UPSTREAM_GAPS`, and drawn in the system font.
 */
const {
  BUDGET_BYTES,
  SUBSET_WEIGHTS,
  UPSTREAM_GAPS,
  codePointsOf,
  committedText,
  subsetFile,
  subsetText,
  yakuCharacters,
} = build as {
  BUDGET_BYTES: number;
  SUBSET_WEIGHTS: number[];
  UPSTREAM_GAPS: string;
  codePointsOf: (bytes: Buffer) => Promise<Set<number>>;
  committedText: () => string | null;
  subsetFile: (weight: number) => string;
  subsetText: () => string;
  yakuCharacters: (source?: string) => Set<string>;
};

const mapped = async (weight: number): Promise<Set<number>> =>
  codePointsOf(readFileSync(subsetFile(weight)));

describe('the M PLUS Rounded 1c subsets', () => {
  const committed = committedText() ?? '';

  it('are what the build would cut today (the same check as `npm run check:font`)', () => {
    expect(committed).toBe(subsetText());
  });

  it('each really map every character the manifest lists, read from the woff2 itself', async () => {
    for (const weight of SUBSET_WEIGHTS) {
      const has = await mapped(weight);
      const lacking = [...committed].filter((char) => !has.has(char.codePointAt(0)!));
      expect(lacking, `the ${String(weight)} subset lacks these`).toEqual([]);
    }
  });

  it('hold Latin, the four winds and 局', async () => {
    for (const weight of SUBSET_WEIGHTS) {
      const has = await mapped(weight);
      for (let code = 0x20; code <= 0x7e; code += 1) expect(has.has(code)).toBe(true);
      for (const char of '東南西北局') expect(has.has(char.codePointAt(0)!), char).toBe(true);
    }
  });

  it('hold every kanji in yaku-names.ts that the font has, and declare the two it lacks', async () => {
    const chars = yakuCharacters();
    // The table really is read: a handful of the names, each character on its own.
    for (const char of '立直断幺九混一色国士無双役満') expect(chars.has(char)).toBe(true);
    // The gaps are exactly the two the pinned font has no glyph for, and both are yaku kanji.
    expect([...UPSTREAM_GAPS].sort()).toEqual(['槓', '發'].sort());
    for (const gap of UPSTREAM_GAPS) expect(chars.has(gap), gap).toBe(true);

    const has = await mapped(500);
    for (const char of chars) {
      if (UPSTREAM_GAPS.includes(char)) {
        expect(has.has(char.codePointAt(0)!), `${char} is declared missing but present`).toBe(
          false,
        );
      } else {
        expect(has.has(char.codePointAt(0)!), `${char} is not in the subset`).toBe(true);
      }
    }
  });

  it('are three woff2 files, 150 KB or less together', () => {
    let total = 0;
    for (const weight of SUBSET_WEIGHTS) {
      const file = subsetFile(weight);
      const bytes = readFileSync(file);
      expect(bytes.subarray(0, 4).toString('latin1'), `${file} is not woff2`).toBe('wOF2');
      total += statSync(file).size;
    }
    expect(BUDGET_BYTES).toBe(150 * 1024);
    expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
  });

  it('are declared once per weight in styles.scss, from this site, with swap', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'styles.scss'), 'utf8');
    const faces = [...css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map((match) => match[1]!);
    expect(faces).toHaveLength(3);
    for (const weight of SUBSET_WEIGHTS) {
      const face = faces.find((body) => body.includes(`font-weight: ${String(weight)};`));
      expect(face, `no @font-face for ${String(weight)}`).toBeDefined();
      expect(face).toContain(`url('/fonts/mplus-rounded-1c-${String(weight)}.woff2')`);
      expect(face).toContain('font-display: swap');
    }
    expect(css).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it('preloads the 500 weight, and only that one', () => {
    const html = readFileSync(join(process.cwd(), 'src', 'index.html'), 'utf8');
    const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*as="font"[^>]*>/g)].map(
      (match) => match[0],
    );
    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toContain('fonts/mplus-rounded-1c-500.woff2');
    expect(preloads[0]).toContain('crossorigin');
  });
});
