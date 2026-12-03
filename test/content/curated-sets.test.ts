/**
 * M3.9, AC-D6 — every curated set that ships: it loads under the strict schema (so it carries no
 * answer field), and the engine produces a verdict for every item, whose model answer it then
 * grades right. A set that fails here would fail the learner at the table.
 *
 * The app registry (`src/app/features/drills/curated-sets.ts`) must list exactly these files.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { curatedQuestion, curatedVerdictProblems, parseCuratedSet } from '@coach/curated.js';
import { gradeDrill, modelAnswer } from '@coach/drill-grade.js';

const DIR = join(import.meta.dirname, '..', '..', 'src', 'content', 'sets');
const FILES = readdirSync(DIR)
  .filter((name) => name.endsWith('.json'))
  .sort();

function raw(file: string): unknown {
  return JSON.parse(readFileSync(join(DIR, file), 'utf8'));
}

describe('the curated sets that ship', () => {
  it('are the three starter sets, each named after its id', () => {
    expect(FILES).toEqual(['fu-counting.json', 'suji-and-kabe.json', 'tricky-waits.json']);
    for (const file of FILES) expect(`${parseCuratedSet(raw(file)).id}.json`).toBe(file);
  });

  it('carry no answer field anywhere: the content is positions and notes only', () => {
    for (const file of FILES) {
      expect(readFileSync(join(DIR, file), 'utf8')).not.toMatch(/"answer"\s*:/);
    }
  });

  describe.each(FILES)('%s', (file) => {
    const set = parseCuratedSet(raw(file));

    it('gets an engine verdict for every item (AC-D6)', () => {
      expect(curatedVerdictProblems(set)).toEqual([]);
    });

    it.each(set.items.map((item) => [item.id, item] as const))(
      '%s: the engine’s own answer grades right',
      (_id, item) => {
        const question = curatedQuestion(item);
        expect(gradeDrill(question, modelAnswer(question)).correct).toBe(true);
      },
    );

    it('every item has a title, and set and item ids are unique slugs', () => {
      expect(set.title.length).toBeGreaterThan(0);
      expect(new Set(set.items.map((item) => item.id)).size).toBe(set.items.length);
    });
  });

  it('Tricky waits teaches the shapes its name promises, and one hand that is not ready', () => {
    const set = parseCuratedSet(raw('tricky-waits.json'));
    const ids = set.items.map((item) => item.id);
    expect(ids).toEqual(
      expect.arrayContaining(['nobetan', 'entotsu', 'nine-gates', 'looks-ready']),
    );
    const looksReady = set.items.find((item) => item.id === 'looks-ready')!;
    expect(modelAnswer(curatedQuestion(looksReady))).toEqual({
      type: 'waits',
      answer: 'not-tenpai',
    });
  });

  it('Suji and kabe asks only defense, and Fu counting only scoring', () => {
    expect(
      parseCuratedSet(raw('suji-and-kabe.json')).items.every((i) => i.type === 'defense'),
    ).toBe(true);
    expect(parseCuratedSet(raw('fu-counting.json')).items.every((i) => i.type === 'scoring')).toBe(
      true,
    );
  });
});
