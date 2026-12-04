import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';

import { gradeDrill } from '@coach/drill-grade.js';
import { COACH_API_VERSION } from '@coach/protocol.js';
import { position } from '@coach/testkit.js';

import { DATA_EPOCH_KEY } from '@core/storage/data-replaced';

import {
  DrillRunStore,
  EPOCH_STORAGE,
  MAX_RUNS,
  RUN_FORMAT,
  RUN_INDEX_KEY,
  RUN_KEY_PREFIX,
  RUN_STATE_KEY,
  RUN_STORAGE,
  isRunFor,
} from './drill-run';
import type { DrillRunSnapshot } from './drill-run';
import { itemFromProblem } from './drill.service';

/**
 * **[S10, L.8, `SPEC.md` A34]** A drill session's kept place: found again only by the history
 * entry that made it, only for the same session and data, and never an older place than the last.
 * The page's use of it is `drill-session.component.resume.spec.ts`; the browser's real Back,
 * Forward and reload are `e2e/resume.spec.ts`.
 */

/** A `Storage` over a map, refusing any write that takes it past `limit` characters. */
class MemoryStorage implements Storage {
  readonly map = new Map<string, string>();
  constructor(public limit = Number.POSITIVE_INFINITY) {}
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    let used = value.length + key.length;
    for (const [k, v] of this.map) if (k !== key) used += k.length + v.length;
    if (used > this.limit) throw new DOMException('full', 'QuotaExceededError');
    this.map.set(key, value);
  }
}

/** The history entry: its state, as `Location` shows it, and what replaced it. */
class FakeLocation {
  state: unknown = { navigationId: 3, ɵrouterPageId: 2 };
  readonly replaced: { path: string; state: unknown }[] = [];
  getState(): unknown {
    return this.state;
  }
  path(): string {
    return '/drills/play?source=curated&set=starter';
  }
  replaceState(path: string, _query: string, state: unknown): void {
    this.replaced.push({ path, state });
    this.state = state;
  }
}

const WAITS = itemFromProblem(
  {
    id: 'kept-0:40:1:waits',
    type: 'waits',
    difficulty: 'normal',
    position: position({ hand: '1234m567p234678s', seat: 1, dora: ['3z'] }),
  },
  0,
);
const SESSION = 'source=curated&set=starter';

function snapshot(over: Partial<DrillRunSnapshot> = {}): DrillRunSnapshot {
  return {
    items: [WAITS, { ...WAITS, key: '1:other' }],
    total: 2,
    index: 0,
    phase: 'answering',
    answered: [],
    result: null,
    answer: null,
    saved: false,
    saveError: null,
    restNote: null,
    restSettled: true,
    setTitle: 'Starter',
    ...over,
  };
}

describe('DrillRunStore', () => {
  let session: MemoryStorage;
  let local: MemoryStorage;
  let location: FakeLocation;

  function store(): DrillRunStore {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        DrillRunStore,
        { provide: Location, useValue: location },
        { provide: RUN_STORAGE, useValue: () => session },
        { provide: EPOCH_STORAGE, useValue: () => local },
      ],
    });
    return TestBed.inject(DrillRunStore);
  }

  beforeEach(() => {
    session = new MemoryStorage();
    local = new MemoryStorage();
    location = new FakeLocation();
  });

  it('starts a run under a new id in the history entry, keeping the router’s own keys', () => {
    store().start(SESSION, snapshot());
    const state = location.state as Record<string, unknown>;
    expect(state['navigationId']).toBe(3);
    expect(state['ɵrouterPageId']).toBe(2);
    expect(typeof state[RUN_STATE_KEY]).toBe('string');
    expect(location.replaced[0]?.path).toBe('/drills/play?source=curated&set=starter');
    const id = state[RUN_STATE_KEY] as string;
    expect(JSON.parse(session.getItem(RUN_INDEX_KEY)!)).toEqual([id]);
    expect(session.getItem(RUN_KEY_PREFIX + id)).not.toBeNull();
  });

  it('gives the last place back to the same entry: Back, Forward and a reload', () => {
    const first = store();
    first.start(SESSION, snapshot());
    const result = gradeDrill(WAITS.question, { type: 'waits', answer: 'not-tenpai' });
    first.save(
      snapshot({
        phase: 'graded',
        answered: [{ correct: result.correct, carded: true }],
        result,
        answer: { type: 'waits', answer: 'not-tenpai' },
        saved: true,
      }),
    );
    // A new page (the component came back), same entry.
    const back = store().resume(SESSION);
    expect(back).not.toBeNull();
    expect(back!.phase).toBe('graded');
    expect(back!.answered).toEqual([{ correct: result.correct, carded: true }]);
    expect(back!.result).toEqual(result);
    expect(back!.saved).toBe(true);
    expect(back!.setTitle).toBe('Starter');
  });

  it('a fresh visit is a new entry with no run: nothing comes back', () => {
    store().start(SESSION, snapshot({ index: 1 }));
    location.state = { navigationId: 9, ɵrouterPageId: 3 };
    expect(store().resume(SESSION)).toBeNull();
  });

  it('a run for another session, format, coach or data epoch is not resumed', () => {
    store().start(SESSION, snapshot());
    expect(store().resume('source=curated&set=other')).toBeNull();
    expect(store().resume(SESSION)).not.toBeNull();

    // An Import or a Reset since the run began.
    local.setItem(DATA_EPOCH_KEY, '1765000000000');
    expect(store().resume(SESSION)).toBeNull();
    local.removeItem(DATA_EPOCH_KEY);
    expect(store().resume(SESSION)).not.toBeNull();

    const id = (location.state as Record<string, string>)[RUN_STATE_KEY]!;
    const kept = JSON.parse(session.getItem(RUN_KEY_PREFIX + id)!) as Record<string, unknown>;
    for (const [key, value] of [
      ['format', RUN_FORMAT + 1],
      ['coach', COACH_API_VERSION + 1],
    ] as const) {
      session.setItem(RUN_KEY_PREFIX + id, JSON.stringify({ ...kept, [key]: value }));
      expect(store().resume(SESSION)).toBeNull();
    }
  });

  it('anything that does not read back as a whole run starts fresh', () => {
    store().start(SESSION, snapshot());
    const id = (location.state as Record<string, string>)[RUN_STATE_KEY]!;
    const kept = JSON.parse(session.getItem(RUN_KEY_PREFIX + id)!) as Record<string, unknown>;
    const broken: unknown[] = [
      '{not json',
      'null',
      JSON.stringify({ ...kept, items: [] }),
      JSON.stringify({ ...kept, index: 2 }),
      JSON.stringify({ ...kept, index: -1 }),
      JSON.stringify({ ...kept, total: 1 }),
      JSON.stringify({ ...kept, phase: 'grading' }),
      JSON.stringify({ ...kept, phase: 'graded', result: null }),
      JSON.stringify({ ...kept, answered: [{}, {}, {}] }),
    ];
    for (const text of broken) {
      session.setItem(RUN_KEY_PREFIX + id, text as string);
      expect(store().resume(SESSION), String(text)).toBeNull();
    }
    session.removeItem(RUN_KEY_PREFIX + id);
    expect(store().resume(SESSION)).toBeNull();
    expect(isRunFor({ ...kept }, id, SESSION, null)).toBe(true);
  });

  it(`keeps a tab's newest ${String(MAX_RUNS)} runs and deletes the older ones`, () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_RUNS + 3; i++) {
      location.state = { navigationId: i };
      store().start(SESSION, snapshot());
      ids.push((location.state as Record<string, string>)[RUN_STATE_KEY]!);
    }
    const index = JSON.parse(session.getItem(RUN_INDEX_KEY)!) as string[];
    expect(index).toEqual(ids.slice(-MAX_RUNS).reverse());
    for (const old of ids.slice(0, 3)) expect(session.getItem(RUN_KEY_PREFIX + old)).toBeNull();
    for (const kept of index) expect(session.getItem(RUN_KEY_PREFIX + kept)).not.toBeNull();
  });

  it('when storage is full it lets the other runs go; when that is not enough, the run itself', () => {
    const one = JSON.stringify(snapshot()).length + 200;
    session.limit = one * 2.5;
    location.state = { navigationId: 1 };
    store().start(SESSION, snapshot());
    const older = (location.state as Record<string, string>)[RUN_STATE_KEY]!;
    location.state = { navigationId: 2 };
    store().start(SESSION, snapshot());
    location.state = { navigationId: 3 };
    const third = store();
    third.start(SESSION, snapshot());
    const newest = (location.state as Record<string, string>)[RUN_STATE_KEY]!;
    expect(session.getItem(RUN_KEY_PREFIX + older)).toBeNull();
    expect(store().resume(SESSION)).not.toBeNull();

    // Too big even alone: the run goes, so an older place of it can never come back.
    const big = snapshot({ index: 1, restNote: 'x'.repeat(one * 3) });
    third.save(big);
    expect(session.getItem(RUN_KEY_PREFIX + newest)).toBeNull();
    expect(store().resume(SESSION)).toBeNull();
    // And nothing more is written for it.
    third.save(snapshot({ index: 1 }));
    expect(session.getItem(RUN_KEY_PREFIX + newest)).toBeNull();
  });

  it('discard lets the entry’s run go: a reload of the entry starts fresh', () => {
    const page = store();
    page.start(SESSION, snapshot({ phase: 'done', index: 1 }));
    const id = (location.state as Record<string, string>)[RUN_STATE_KEY]!;
    page.discard();
    expect((location.state as Record<string, unknown>)[RUN_STATE_KEY]).toBeUndefined();
    expect((location.state as Record<string, unknown>)['navigationId']).toBe(3);
    expect(session.getItem(RUN_KEY_PREFIX + id)).toBeNull();
    expect(JSON.parse(session.getItem(RUN_INDEX_KEY)!)).toEqual([]);
    expect(store().resume(SESSION)).toBeNull();
  });

  it('with no sessionStorage at all, a session simply does not come back', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        DrillRunStore,
        { provide: Location, useValue: location },
        { provide: RUN_STORAGE, useValue: () => undefined },
        { provide: EPOCH_STORAGE, useValue: () => undefined },
      ],
    });
    const page = TestBed.inject(DrillRunStore);
    expect(() => {
      page.start(SESSION, snapshot());
    }).not.toThrow();
    expect(page.resume(SESSION)).toBeNull();
    // Nothing named in the history entry either: there is nothing to come back to.
    expect((location.state as Record<string, unknown>)[RUN_STATE_KEY]).toBeUndefined();
  });

  it('keeps a run under the epoch its deal began in: an Import during the deal makes it old', () => {
    const page = store();
    // The page begins to deal (resume finds nothing) …
    expect(page.resume(SESSION)).toBeNull();
    // … another tab imports while the worker deals …
    local.setItem(DATA_EPOCH_KEY, '1765000000001');
    // … and the deal, from the old data, comes back.
    page.start(SESSION, snapshot());
    expect(store().resume(SESSION)).toBeNull();
  });

  it('reads back only runs whose items, lines and graded answer have what the page reads', () => {
    store().start(SESSION, snapshot());
    const id = (location.state as Record<string, string>)[RUN_STATE_KEY]!;
    const kept = JSON.parse(session.getItem(RUN_KEY_PREFIX + id)!) as Record<string, unknown>;
    const result = gradeDrill(WAITS.question, { type: 'waits', answer: 'not-tenpai' });
    const graded = {
      ...kept,
      phase: 'graded',
      answered: [{ correct: false, carded: true }],
      result,
      answer: { type: 'waits', answer: 'not-tenpai' },
    };
    const write = (value: unknown) => {
      session.setItem(RUN_KEY_PREFIX + id, JSON.stringify(value));
    };
    write(graded);
    expect(store().resume(SESSION)).not.toBeNull();
    for (const broken of [
      { ...kept, items: [{ ...WAITS, question: { type: 'riichi', position: {} } }, WAITS] },
      { ...kept, items: [{ ...WAITS, key: 3 }, WAITS] },
      { ...kept, items: [{ ...WAITS, question: { type: 'waits' } }, WAITS] },
      { ...graded, answered: [{ correct: 'no', carded: true }] },
      { ...graded, result: { correct: false } },
      { ...graded, answer: { type: 'efficiency', tile: '1m' } },
    ]) {
      write(broken);
      expect(store().resume(SESSION)).toBeNull();
    }
  });

  it('merges a save that landed after its page left, without overwriting a newer place', () => {
    const page = store();
    page.start(SESSION, snapshot());
    const id = page.runId!;
    const result = gradeDrill(WAITS.question, { type: 'waits', answer: 'not-tenpai' });
    page.save(
      snapshot({
        phase: 'graded',
        answered: [{ correct: false, carded: false }],
        result,
        answer: { type: 'waits', answer: 'not-tenpai' },
      }),
    );
    // Saved: the line is carded and the result says saved.
    page.settleLate(id, 0, 0, { carded: true, saveError: null });
    let back = store().resume(SESSION)!;
    expect(back.answered).toEqual([{ correct: false, carded: true }]);
    expect(back.saved).toBe(true);
    expect(back.saveError).toBeNull();

    // Failed: said on the result it is about.
    page.settleLate(id, 0, 0, { carded: false, saveError: 'could not be saved' });
    back = store().resume(SESSION)!;
    expect(back.saved).toBe(false);
    expect(back.saveError).toBe('could not be saved');

    // The resumed page has moved on to problem 2: only the line changes.
    page.save(snapshot({ index: 1, answered: [{ correct: false, carded: false }] }));
    page.settleLate(id, 0, 0, { carded: true, saveError: 'late' });
    back = store().resume(SESSION)!;
    expect(back.index).toBe(1);
    expect(back.phase).toBe('answering');
    expect(back.answered).toEqual([{ correct: false, carded: true }]);
    expect(back.saveError).toBeNull();

    // A run that is gone stays gone.
    page.discard();
    page.settleLate(id, 0, 0, { carded: true, saveError: null });
    expect(session.getItem(RUN_KEY_PREFIX + id)).toBeNull();
  });
});
