import { Location } from '@angular/common';
import { Injectable, InjectionToken, inject } from '@angular/core';

import type { DrillAnswer, DrillResult } from '@coach/drill-grade.js';
import { isDrillType } from '@coach/drill.js';
import { COACH_API_VERSION } from '@coach/protocol.js';

import {
  TAB_RUN_INDEX_KEY,
  TAB_RUN_KEY_PREFIX,
  dataEpoch,
  localStore,
  sessionStore,
} from '@core/storage/data-replaced';

import { readHistoryState, writeHistoryState } from '@shared/nav/history-state';

import type { SessionItem } from './drill.service';

/**
 * **[S10, L.8, `SPEC.md` A34]** A drill session's place, kept so that *Back* comes back to it.
 *
 * The URL says which problems a session has (AC-D3); this says how far the learner got: the
 * problems as dealt, the one they are on, the score so far, a graded answer's result, the summary.
 * It is kept per tab, in `sessionStorage`, under a run id that lives in the history entry's state
 * (`shared/nav/history-state.ts`). So Back, Forward and a reload of that entry find it, and a fresh
 * visit (the Drills page, Home, a link, *Another session*) is a new entry, a new run, and starts at
 * the first problem as it always did.
 *
 * What is not kept: a half-made answer (an unanswered problem comes back empty), and anything
 * Claude said (A10: in memory only; *Explain* is offered again).
 *
 * **Never a wrong place.** A run is resumed only when everything about it still holds: its format,
 * the coach's API version, the session it was for (the URL), and the data epoch (an Import or a
 * Reset since it began means its cards and answers are from replaced data). Anything else, and
 * anything that does not read back, starts the session fresh. A write that fails (a full
 * `sessionStorage`) drops the run rather than leave an older place behind. The epoch is the one the
 * data was in when the page began to deal (`resume`, the first thing `load` does), not when the
 * deal came back: an Import in another tab in between makes the run an old one.
 *
 * Import and Reset delete every run a tab keeps (`core/storage/data-replaced.ts`). A browser that
 * refuses storage altogether (a sandboxed frame, site data blocked) keeps nothing, and a session
 * there plays as it did before L.8.
 */

/** The history-state key holding this entry's run id. */
export const RUN_STATE_KEY = 'mjDrillRun';
/** Where a run is kept in `sessionStorage`: this, then its id. */
export const RUN_KEY_PREFIX = TAB_RUN_KEY_PREFIX;
/** The ids kept, newest first; older runs are deleted past {@link MAX_RUNS}. */
export const RUN_INDEX_KEY = TAB_RUN_INDEX_KEY;
/** A tab keeps this many runs: enough to go back through a few sessions. */
export const MAX_RUNS = 8;
/** Bumped whenever {@link DrillRunSnapshot}'s shape changes. */
export const RUN_FORMAT = 1;

/** The `sessionStorage` a run is kept in; a test gives its own. Never throws. */
export const RUN_STORAGE = new InjectionToken<() => Storage | undefined>('mj.drill-run.storage', {
  providedIn: 'root',
  factory: () => sessionStore,
});

/** The `localStorage` the data epoch is read from; a test gives its own. Never throws. */
export const EPOCH_STORAGE = new InjectionToken<() => Storage | undefined>(
  'mj.drill-run.epoch-storage',
  { providedIn: 'root', factory: () => localStore },
);

/** The phases a session is kept in. Loading and grading are on the way to one of these. */
export type KeptPhase = 'answering' | 'graded' | 'done';

/** One answer's line in the score. */
export interface AnsweredLine {
  correct: boolean;
  carded: boolean;
}

/** How far a session got: what the page needs to stand where it stood. */
export interface DrillRunSnapshot {
  items: SessionItem[];
  /** How many problems the session will have. */
  total: number;
  /** The problem on screen: being answered, graded, or (when done) the last one. */
  index: number;
  phase: KeptPhase;
  answered: AnsweredLine[];
  /** The graded answer's result, when `phase` is `graded`. */
  result: DrillResult | null;
  /** The answer that result is for. */
  answer: DrillAnswer | null;
  saved: boolean;
  saveError: string | null;
  restNote: string | null;
  /**
   * Whether a generated session's rest has come back (or failed). If not, the resumed page asks
   * for it again: the seed makes the same problems.
   */
  restSettled: boolean;
  setTitle: string | null;
}

interface StoredRun extends DrillRunSnapshot {
  format: number;
  coach: number;
  id: string;
  session: string;
  epoch: string | null;
}

const PHASES: readonly KeptPhase[] = ['answering', 'graded', 'done'];

/** A fresh run id: 48 random bits. */
export function newRunId(random: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 12; i++) out += Math.floor(random() * 16).toString(16);
  return out;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** Whether a kept item has what the page reads from it. */
function isItem(value: unknown): value is SessionItem {
  if (!isObject(value) || typeof value['key'] !== 'string' || typeof value['ref'] !== 'string') {
    return false;
  }
  const question = value['question'];
  return isObject(question) && isDrillType(question['type']) && isObject(question['position']);
}

function isLine(value: unknown): value is AnsweredLine {
  return (
    isObject(value) && typeof value['correct'] === 'boolean' && typeof value['carded'] === 'boolean'
  );
}

/** Whether a stored value is a whole run for this id, session and epoch. */
export function isRunFor(
  value: unknown,
  id: string,
  session: string,
  epoch: string | null,
): value is StoredRun {
  if (value === null || typeof value !== 'object') return false;
  const run = value as Partial<StoredRun>;
  if (
    run.format !== RUN_FORMAT ||
    run.coach !== COACH_API_VERSION ||
    run.id !== id ||
    run.session !== session ||
    (run.epoch ?? null) !== epoch
  ) {
    return false;
  }
  if (!Array.isArray(run.items) || run.items.length === 0 || !Array.isArray(run.answered)) {
    return false;
  }
  if (!PHASES.includes(run.phase as KeptPhase)) return false;
  const { index, total } = run;
  if (!Number.isInteger(index) || index! < 0 || index! >= run.items.length) return false;
  if (!Number.isInteger(total) || total! < run.items.length) return false;
  if (run.answered.length > run.items.length) return false;
  if (!run.items.every(isItem) || !run.answered.every(isLine)) return false;
  if (run.phase === 'graded') {
    const { result, answer } = run as { result: unknown; answer: unknown };
    if (!isObject(result) || !isObject(result['verdict'])) return false;
    if (!isObject(answer) || answer['type'] !== run.items[index!]!.question.type) return false;
  }
  return true;
}

/**
 * The page's handle on its run: one per drill session page (a component provider), holding the
 * id of the run it is writing.
 */
@Injectable()
export class DrillRunStore {
  private readonly location = inject(Location);
  private readonly storage = inject(RUN_STORAGE);
  private readonly epochStorage = inject(EPOCH_STORAGE);

  private id: string | null = null;
  private session: string | null = null;
  private epoch: string | null = null;
  /** The epoch when the page began to deal: what a run it starts is kept under. */
  private dealtUnder: string | null | undefined = undefined;

  /** The run being written, if any: a save that lands after the page has gone needs it. */
  get runId(): string | null {
    return this.id;
  }

  /**
   * The run this history entry holds for `session`, if there is a whole one; it becomes the run
   * that {@link save} writes. `null` starts the session fresh. Called first thing on every load,
   * it also notes the data epoch the load begins under.
   */
  resume(session: string): DrillRunSnapshot | null {
    this.id = null;
    const epoch = dataEpoch(this.epochStorage());
    this.dealtUnder = epoch;
    const id = readHistoryState(this.location, RUN_STATE_KEY);
    if (typeof id !== 'string') return null;
    let stored: unknown;
    try {
      const raw = this.storage()?.getItem(RUN_KEY_PREFIX + id) ?? null;
      stored = raw === null ? null : JSON.parse(raw);
    } catch {
      return null;
    }
    if (!isRunFor(stored, id, session, epoch)) return null;
    this.id = id;
    this.session = session;
    this.epoch = epoch;
    const {
      items,
      total,
      index,
      phase,
      answered,
      result,
      answer,
      saved,
      saveError,
      restNote,
      restSettled,
      setTitle,
    } = stored;
    return {
      items,
      total,
      index,
      phase,
      answered,
      result: result ?? null,
      answer: answer ?? null,
      saved: saved === true,
      saveError: saveError ?? null,
      restNote: restNote ?? null,
      restSettled: restSettled === true,
      setTitle: setTitle ?? null,
    };
  }

  /** A new run for this history entry, starting from `snapshot`. */
  start(session: string, snapshot: DrillRunSnapshot): void {
    this.id = null;
    // No storage (refused, or none): nothing could come back to the run, so none is started.
    if (this.storage() === undefined) return;
    const id = newRunId();
    this.id = id;
    this.session = session;
    this.epoch = this.dealtUnder !== undefined ? this.dealtUnder : dataEpoch(this.epochStorage());
    try {
      writeHistoryState(this.location, RUN_STATE_KEY, id);
    } catch {
      // No history to write to: nothing can come back to this run, so keep nothing.
      this.id = null;
      return;
    }
    this.save(snapshot);
  }

  /** Keep the run's place. A failure drops the run: an older place must never come back. */
  save(snapshot: DrillRunSnapshot): void {
    const { id, session } = this;
    if (id === null || session === null) return;
    const storage = this.storage();
    if (storage === undefined) return;
    const run: StoredRun = {
      format: RUN_FORMAT,
      coach: COACH_API_VERSION,
      id,
      session,
      epoch: this.epoch,
      ...snapshot,
    };
    let text: string;
    try {
      text = JSON.stringify(run);
    } catch {
      this.drop(storage, id);
      return;
    }
    const ids = this.index(storage).filter((other) => other !== id);
    try {
      storage.setItem(RUN_KEY_PREFIX + id, text);
    } catch {
      // Full: make room by letting this tab's other runs go, and try once more.
      for (const other of ids) this.remove(storage, RUN_KEY_PREFIX + other);
      ids.length = 0;
      try {
        storage.setItem(RUN_KEY_PREFIX + id, text);
      } catch {
        this.drop(storage, id);
        this.writeIndex(storage, []);
        return;
      }
    }
    const kept = [id, ...ids];
    for (const old of kept.slice(MAX_RUNS)) this.remove(storage, RUN_KEY_PREFIX + old);
    this.writeIndex(storage, kept.slice(0, MAX_RUNS));
  }

  /**
   * The outcome of a save that landed after its page had gone (the learner left while IndexedDB
   * was writing), merged into the kept run for answer `slot`. Only that answer's line changes, and
   * the saved flag and error only if the run still stands on that answer's result: a newer place
   * the resumed page has kept since is not overwritten.
   */
  settleLate(
    id: string,
    slot: number,
    index: number,
    outcome: { carded: boolean; saveError: string | null },
  ): void {
    const storage = this.storage();
    if (storage === undefined) return;
    const key = RUN_KEY_PREFIX + id;
    let run: unknown;
    try {
      const raw = storage.getItem(key);
      run = raw === null ? null : JSON.parse(raw);
    } catch {
      return;
    }
    if (!isObject(run)) return;
    const answered: unknown = run['answered'];
    if (!Array.isArray(answered)) return;
    const line: unknown = answered[slot];
    if (isLine(line)) line.carded = outcome.carded;
    if (run['phase'] === 'graded' && run['index'] === index) {
      run['saved'] = outcome.saveError === null;
      run['saveError'] = outcome.saveError;
    }
    try {
      storage.setItem(key, JSON.stringify(run));
    } catch {
      // Not written: the run would say less than happened, so it goes.
      this.remove(storage, key);
    }
  }

  /**
   * Let this entry's run go: *Another session* of the same URL starts a new one. The history entry
   * no longer names it, so a reload starts fresh too.
   */
  discard(): void {
    const storage = this.storage();
    const id = this.id ?? readHistoryState(this.location, RUN_STATE_KEY);
    this.id = null;
    if (typeof id === 'string' && storage !== undefined) {
      this.remove(storage, RUN_KEY_PREFIX + id);
      this.writeIndex(
        storage,
        this.index(storage).filter((other) => other !== id),
      );
    }
    try {
      writeHistoryState(this.location, RUN_STATE_KEY, undefined);
    } catch {
      // Nothing to take out.
    }
  }

  private drop(storage: Storage, id: string): void {
    this.remove(storage, RUN_KEY_PREFIX + id);
    this.id = null;
  }

  private index(storage: Storage): string[] {
    try {
      const raw = storage.getItem(RUN_INDEX_KEY);
      const ids: unknown = raw === null ? [] : JSON.parse(raw);
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  private writeIndex(storage: Storage, ids: string[]): void {
    try {
      storage.setItem(RUN_INDEX_KEY, JSON.stringify(ids));
    } catch {
      // The runs themselves are what matter; an index that cannot be written only means older
      // runs are not tidied until the next write that can.
    }
  }

  private remove(storage: Storage, key: string): void {
    try {
      storage.removeItem(key);
    } catch {
      // Nothing more to do.
    }
  }
}
