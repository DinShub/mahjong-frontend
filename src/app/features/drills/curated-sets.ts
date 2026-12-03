import type { CuratedSet } from '@coach/curated.js';
import type { DrillType } from '@coach/drill.js';

import fuCounting from '../../../content/sets/fu-counting.json';
import sujiAndKabe from '../../../content/sets/suji-and-kabe.json';
import trickyWaits from '../../../content/sets/tricky-waits.json';

/** What the setup screen lists for a set, read straight off its file. */
export interface CuratedSetSummary {
  id: string;
  title: string;
  description: string;
  size: number;
  /** The question types in it, in the order they first appear. */
  types: DrillType[];
}

/**
 * The curated sets that ship (M3.9, `SPEC.md` §7.2): `src/content/sets/*.json`, listed by hand.
 *
 * `test/content/curated-sets.test.ts` holds the directory to exactly these three and proves every
 * item gets an engine verdict (AC-D6), so the files are trusted here — the setup screen lists them
 * without parsing. A session still parses its set through the strict loader before asking anything
 * ({@link loadCuratedSet}), and the loader comes in with it: zod is only downloaded by the learner
 * who opens a curated set.
 */
const RAW: readonly unknown[] = [trickyWaits, sujiAndKabe, fuCounting];

interface RawSet {
  id: string;
  title: string;
  description: string;
  items: { type: string }[];
}

export const CURATED_SETS: readonly CuratedSetSummary[] = RAW.map((raw) => {
  const set = raw as RawSet;
  return {
    id: set.id,
    title: set.title,
    description: set.description,
    size: set.items.length,
    types: [...new Set(set.items.map((item) => item.type as DrillType))],
  };
});

export function curatedSummary(id: string): CuratedSetSummary | undefined {
  return CURATED_SETS.find((set) => set.id === id);
}

/** A set by id, parsed and checked. `undefined` for an id no set has. */
export async function loadCuratedSet(id: string): Promise<CuratedSet | undefined> {
  const index = CURATED_SETS.findIndex((set) => set.id === id);
  if (index < 0) return undefined;
  const { parseCuratedSet } = await import('@coach/curated.js');
  return parseCuratedSet(RAW[index]);
}
