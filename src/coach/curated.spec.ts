/**
 * M3.9 — the curated set schema. It is strict: an item that carries an `answer` (or anything else
 * the schema does not name) does not load (AC-D6, A6c). Positions must be legal and the right shape
 * for their question.
 */

import { describe, expect, it } from 'vitest';

import {
  CURATED_FORMAT,
  CuratedSetError,
  curatedQuestion,
  curatedVerdictProblems,
  parseCuratedSet,
} from './curated.js';
import { position } from './testkit.js';
import type { PositionSpec } from './testkit.js';
import type { WinSpec } from './position.js';

function setWith(items: unknown[], patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: CURATED_FORMAT,
    version: 1,
    id: 'spec-set',
    title: 'Spec set',
    description: 'Fixtures.',
    items,
    ...patch,
  };
}

const waitsItem = (spec: PositionSpec = { hand: '1234m567p234678s', dora: ['1z'] }) => ({
  id: 'nobetan',
  type: 'waits',
  title: 'Four in a row',
  position: position(spec),
});

function problemsOf(raw: unknown): string[] {
  try {
    parseCuratedSet(raw);
    return [];
  } catch (error) {
    expect(error).toBeInstanceOf(CuratedSetError);
    return (error as CuratedSetError).problems;
  }
}

describe('parseCuratedSet', () => {
  it('loads a good set, keeping the note only when there is one', () => {
    const set = parseCuratedSet(setWith([{ ...waitsItem(), note: 'Read it both ways.' }]));
    expect(set).toMatchObject({ id: 'spec-set', title: 'Spec set', description: 'Fixtures.' });
    expect(set.items[0]).toMatchObject({
      id: 'nobetan',
      type: 'waits',
      note: 'Read it both ways.',
    });
    expect(parseCuratedSet(setWith([waitsItem()])).items[0]).not.toHaveProperty('note');
    expect(curatedQuestion(set.items[0]!)).toEqual({
      type: 'waits',
      position: set.items[0]!.position,
    });
    expect(curatedVerdictProblems(set)).toEqual([]);
  });

  it('has no answer field: an item carrying one does not load (AC-D6)', () => {
    const problems = problemsOf(setWith([{ ...waitsItem(), answer: ['1m', '4m'] }]));
    expect(problems.join('\n')).toMatch(/items\.0.*answer/s);
  });

  it('refuses anything else it does not know, at any depth', () => {
    expect(problemsOf(setWith([waitsItem()], { extra: 1 })).length).toBeGreaterThan(0);
    const seat = {
      ...waitsItem(),
      position: {
        ...waitsItem().position,
        seats: [
          { melds: '', pond: '', riichi: false, ippatsu: false, score: 25000, waits: ['1m'] },
          ...waitsItem().position.seats.slice(1),
        ],
      },
    };
    expect(problemsOf(setWith([seat])).join()).toMatch(/seats\.0/);
  });

  it('refuses the wrong format, an empty set, bad ids and non-tiles', () => {
    expect(problemsOf(setWith([waitsItem()], { format: 'other' })).length).toBeGreaterThan(0);
    expect(problemsOf(setWith([])).length).toBeGreaterThan(0);
    expect(problemsOf(setWith([{ ...waitsItem(), id: 'Not A Slug' }])).join()).toMatch(/hyphens/);
    const badTile = {
      ...waitsItem(),
      position: { ...waitsItem().position, doraIndicators: ['8z'] },
    };
    expect(problemsOf(setWith([badTile])).join()).toMatch(/not a tile/);
    expect(problemsOf('nope')).toEqual([expect.stringContaining('(root)')]);
  });

  it('refuses a repeated id and an illegal position', () => {
    expect(problemsOf(setWith([waitsItem(), waitsItem()]))).toEqual(['nobetan: the id repeats']);
    const fifth = waitsItem({ hand: '1111m567p234678s', dora: ['1m'] });
    expect(problemsOf(setWith([fifth])).join()).toMatch(/5 copies of 1m/);
  });

  it('refuses a position of the wrong shape for its question', () => {
    const drawnWaits = waitsItem({ hand: '1234m567p23467s', drawn: '8s', dora: ['1z'] });
    expect(problemsOf(setWith([drawnWaits])).join()).toMatch(/between turns/);

    const restingCut = { ...waitsItem(), type: 'efficiency' };
    expect(problemsOf(setWith([restingCut])).join()).toMatch(/give it a drawn tile/);

    const quietDefense = {
      ...waitsItem({ hand: '1234m567p23467s', drawn: '8s', dora: ['1z'] }),
      type: 'defense',
    };
    expect(problemsOf(setWith([quietDefense])).join()).toMatch(/opponent in riichi/);

    const win: WinSpec = { tile: '1m', tsumo: false, riichi: 'none', uraIndicators: [] };
    const cutWithWin = {
      ...waitsItem({ hand: '234m567p23467s', drawn: '8s', dora: ['1z'], win }),
      type: 'efficiency',
    };
    expect(problemsOf(setWith([cutWithWin])).join()).toMatch(/has no win/);

    const scoringNoWin = { ...waitsItem(), type: 'scoring' };
    expect(problemsOf(setWith([scoringNoWin])).join()).toMatch(/with its win/);
  });

  it('a set the engine cannot answer shows up in curatedVerdictProblems', () => {
    // A legal tsumo position whose tiles do not win: it loads, but has no verdict.
    const set = parseCuratedSet(
      setWith([
        {
          id: 'no-win',
          type: 'scoring',
          title: 'Not a win',
          position: position({
            hand: '13m456789p23488s',
            seat: 1,
            dora: ['1z'],
            win: { tile: '9m', tsumo: true, riichi: 'none', uraIndicators: [] },
          }),
        },
      ]),
    );
    expect(curatedVerdictProblems(set)).toEqual([
      expect.stringMatching(/^no-win: .*not a winning hand/),
    ]);
  });
});
