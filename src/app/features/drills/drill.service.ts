import { Injectable, inject } from '@angular/core';

import type { CuratedItem } from '@coach/curated.js';
import type { Difficulty, DrillQuestion, DrillSource, Problem } from '@coach/drill.js';
import type { DrillAnswer, DrillResult } from '@coach/drill-grade.js';
import { SNAPSHOT_WINDOW, skillSnapshot } from '@coach/skill.js';
import type { SkillLine } from '@coach/skill.js';
import { cardIdFor, dueCards, recordMistake, reviewCard } from '@coach/srs.js';
import type { CardOrigin, SrsCard } from '@coach/srs.js';

import { CoachService } from '@core/coach/coach.service';
import type { AttemptRecord, CuratedProgressRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { loadCuratedSet } from './curated-sets';
import type { DrillChoice } from './session-spec';

/** One question in a session, with where it came from. */
export interface SessionItem {
  /** Unique in its session. */
  key: string;
  question: DrillQuestion;
  /** What the attempt records it under (`AttemptRecord.problemId`). */
  ref: string;
  /** A generated problem's ID: shown, and linked, so the same position can be opened again. */
  problemId: string | null;
  difficulty: Difficulty | null;
  /** The card a review is answering. */
  card: SrsCard | null;
  curated: { setId: string; setTitle: string; item: CuratedItem } | null;
}

/** What one recorded answer changed. */
export interface Recorded {
  attempt: AttemptRecord;
  /** The card it made, reset or moved. */
  card: SrsCard | null;
}

export function itemFromProblem(problem: Problem, index: number): SessionItem {
  return {
    key: `${String(index)}:${problem.id}`,
    question: { type: problem.type, position: problem.position },
    ref: problem.id,
    problemId: problem.id,
    difficulty: problem.difficulty,
    card: null,
    curated: null,
  };
}

export function itemFromCard(card: SrsCard): SessionItem {
  return {
    key: card.id,
    question: { type: card.drillType, position: card.position },
    ref: card.id,
    problemId: card.origin.kind === 'drill' ? card.origin.problemId : null,
    difficulty: null,
    card,
    curated: null,
  };
}

function attemptId(now: number): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  return `${now.toString(36)}-${random}`;
}

/** The User Timing name of a generated run, from the ask to the answer. */
export const GENERATE_MEASURE = 'mj:drill-generate';

/** A User Timing measure, where the platform has one. Timing is never worth an error. */
function measure(name: string, start: number, detail: unknown): void {
  try {
    performance.measure(name, { start, end: performance.now(), detail });
  } catch {
    // An environment without User Timing Level 3 (an old browser, a test DOM): nothing to record.
  }
}

/**
 * Drills, between the screens and the two things they need: the coach worker, which makes and
 * grades problems, and storage, which keeps answers, cards and curated progress (M3.4–M3.11).
 *
 * **Time is `Date.now()` and nothing else**, read when an answer is recorded or a due list is made,
 * so moving the browser's clock forward a day (AC-D5) is all it takes to make a card due.
 */
@Injectable({ providedIn: 'root' })
export class DrillService {
  private readonly coach = inject(CoachService);
  private readonly storage = inject(StorageService);

  /**
   * Generated runs by their arguments. The generator is deterministic, so a run asked for twice is
   * the same run: the setup screen starts the first problem while the learner is still choosing,
   * and the session page picks it up from here instead of making it again (AC-D4).
   */
  private readonly runs = new Map<string, Promise<Problem[]>>();

  generate(
    seed: string,
    type: DrillChoice,
    difficulty: Difficulty,
    count: number,
  ): Promise<Problem[]> {
    const key = `${seed}|${type}|${difficulty}|${String(count)}`;
    let run = this.runs.get(key);
    if (run === undefined) {
      const started = performance.now();
      run = this.coach.call('generate', { seed, type, difficulty, count });
      // A User Timing entry per run, from the ask to the answer (the worker's boot included): it
      // is how AC-D4 is measured on a production build, and it shows in DevTools' Performance panel.
      run.then(
        () => {
          measure(GENERATE_MEASURE, started, { seed, type, difficulty, count });
        },
        () => undefined,
      );
      this.runs.set(key, run);
      // A failed run is not kept: the next ask tries again with a fresh worker.
      run.catch(() => this.runs.delete(key));
      // Bounded: a long setup session that changes its mind a hundred times keeps the latest few.
      if (this.runs.size > 16) this.runs.delete(this.runs.keys().next().value!);
    }
    return run;
  }

  /** Start the first problem of a session the learner is about to open. Errors wait for the page. */
  prefetch(seed: string, type: DrillChoice, difficulty: Difficulty): void {
    this.generate(seed, type, difficulty, 1).catch(() => undefined);
  }

  /** One problem by its ID, rebuilt (AC-D3). */
  problem(id: string): Promise<Problem> {
    return this.coach.call('problem', { id });
  }

  grade(question: DrillQuestion, answer: DrillAnswer): Promise<DrillResult> {
    return this.coach.call('grade', { question, answer });
  }

  /** Cards due now, oldest due first, of one type or all. */
  async due(type: DrillChoice = 'mixed', now = Date.now()): Promise<SrsCard[]> {
    const due = dueCards(await this.storage.allCards(), now);
    return type === 'mixed' ? due : due.filter((card) => card.drillType === type);
  }

  /** A curated set's questions, in the set's order; `null` for a set that does not exist. */
  async curatedItems(setId: string): Promise<{ title: string; items: SessionItem[] } | null> {
    const set = await loadCuratedSet(setId);
    if (set === undefined) return null;
    return {
      title: set.title,
      items: set.items.map((item) => ({
        key: item.id,
        question: { type: item.type, position: item.position },
        ref: `curated:${set.id}:${item.id}`,
        problemId: null,
        difficulty: null,
        card: null,
        curated: { setId: set.id, setTitle: set.title, item },
      })),
    };
  }

  /**
   * Keep one answer, with what it changes (M3.10, M3.11). A wrong answer makes a card, or sends
   * the existing card for the same problem back to box 1 (AC-D5). An answer to a card under review
   * moves that card: up a box when right, back to box 1 when wrong. A curated item keeps its best.
   */
  async record(
    item: SessionItem,
    source: DrillSource,
    answer: DrillAnswer,
    result: DrillResult,
    now = Date.now(),
  ): Promise<Recorded> {
    const { question } = item;
    const attempt: AttemptRecord = {
      id: attemptId(now),
      drillType: question.type,
      source,
      problemId: item.ref,
      position: question.position,
      answer,
      verdict: result.verdict,
      correct: result.correct,
      at: now,
    };

    // The card and the curated best are worked out from what is stored, inside the transaction
    // that writes them.
    let card: { id: string; update: (stored: SrsCard | undefined) => SrsCard | null } | undefined;
    if (item.card !== null) {
      const reviewed = item.card;
      card = {
        id: reviewed.id,
        update: (stored) => reviewCard(stored ?? reviewed, result.correct, now),
      };
    } else if (!result.correct) {
      const origin: CardOrigin =
        item.curated === null
          ? { kind: 'drill', problemId: item.ref, source }
          : { kind: 'curated', setId: item.curated.setId, itemId: item.curated.item.id };
      card = {
        id: cardIdFor(origin),
        update: (stored) =>
          recordMistake(
            stored,
            { drillType: question.type, position: question.position, origin },
            now,
          ),
      };
    }

    let progress:
      | {
          key: [string, string];
          update: (stored: CuratedProgressRecord | undefined) => CuratedProgressRecord;
        }
      | undefined;
    if (item.curated !== null) {
      const { setId, item: curated } = item.curated;
      progress = {
        key: [setId, curated.id],
        update: (before) =>
          before?.best.correct === true
            ? before
            : { setId, itemId: curated.id, best: { correct: result.correct, at: now } },
      };
    }

    const written = await this.storage.recordAnswer({
      attempt,
      ...(card === undefined ? {} : { card }),
      ...(progress === undefined ? {} : { progress }),
    });
    return { attempt, card: written.card };
  }

  /** Home's skill snapshot: accuracy per drill type over its last 50 answers (AC-H1, M3.11). */
  async snapshot(): Promise<SkillLine[]> {
    const attempts = await this.storage.listAttempts();
    return skillSnapshot(
      attempts.map((a) => ({ drillType: a.drillType, correct: a.correct, at: a.at })),
      SNAPSHOT_WINDOW,
    );
  }
}
