import { Injectable, inject } from '@angular/core';

import type { GameDecisionResult, Hint } from '@coach/game.js';
import { cardIdFor, recordMistake } from '@coach/srs.js';
import type { CardOrigin } from '@coach/srs.js';
import type { Action } from '@contracts/actions';
import type { PlayerView } from '@contracts/views';

import { CoachService } from '@core/coach/coach.service';
import { decisionId } from '@core/storage/schema';
import type { DecisionRecord, SrsCardRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import type { GameLog } from './table/game-log';
import type { HumanDecision } from './table/local-table';

export interface GradedDecision {
  record: DecisionRecord;
  result: GameDecisionResult;
  /** The card the mistake made or sent back to box 1, if it made one. */
  card: SrsCardRecord | null;
  /**
   * Why the record could not be stored, when it could not (a full disk, a revoked permission). The
   * grade itself stands: a flag still shows it, and review grades the decision again (S06, C5).
   */
  storeError?: unknown;
}

/**
 * The coach during and after a game (M4.2–M4.5): every human decision graded in the worker and
 * stored, a mistake's card made in the same write, and the hint.
 *
 * All the judging is the worker's (`coach/game.ts`). This only carries the decision there and the
 * answer to IndexedDB, so the verdict stored in play, the one shown in a flag, and the one review
 * shows are one computation on one input (AC-G4).
 */
@Injectable({ providedIn: 'root' })
export class GameCoachService {
  private readonly coach = inject(CoachService);
  private readonly storage = inject(StorageService);
  /** Grades still on their way to storage, by game: review waits for them before it reads. */
  private readonly inflight = new Map<string, Set<Promise<unknown>>>();

  /** Grade one decision and store it, with its card if it makes one. */
  grade(
    gameId: string,
    decision: HumanDecision,
    options: { hint?: Action | null; now?: number } = {},
  ): Promise<GradedDecision> {
    const job = this.gradeAndStore(gameId, decision, options);
    const jobs = this.inflight.get(gameId) ?? new Set<Promise<unknown>>();
    this.inflight.set(gameId, jobs);
    jobs.add(job);
    const settled = (): void => {
      jobs.delete(job);
      if (jobs.size === 0 && this.inflight.get(gameId) === jobs) this.inflight.delete(gameId);
    };
    job.then(settled, settled);
    return job;
  }

  private async gradeAndStore(
    gameId: string,
    decision: HumanDecision,
    options: { hint?: Action | null; now?: number } = {},
  ): Promise<GradedDecision> {
    const now = options.now ?? Date.now();
    const result = await this.coach.call('gameDecision', {
      decision: { view: decision.view, options: decision.options, chosen: decision.chosen },
    });
    const origin: CardOrigin = { kind: 'game', gameId, actionIndex: decision.actionIndex };
    const card = result.card;
    const record: DecisionRecord = {
      id: decisionId(gameId, decision.actionIndex),
      gameId,
      actionIndex: decision.actionIndex,
      kind: decision.chosen.type,
      choice: decision.chosen,
      verdicts: result.verdicts,
      verdict: result.verdicts[0] ?? null,
      ...(options.hint === undefined ? {} : { hint: options.hint }),
      ...(card === null ? {} : { cardId: cardIdFor(origin) }),
      at: now,
    };
    let written: { card: SrsCardRecord | null };
    try {
      written = await this.storage.recordDecision({
        decision: record,
        ...(card === null
          ? {}
          : {
              card: {
                id: cardIdFor(origin),
                update: (stored) =>
                  recordMistake(
                    stored,
                    { drillType: card.type, position: card.position, origin },
                    now,
                  ),
              },
            }),
      });
    } catch (storeError) {
      return { record, result, card: null, storeError };
    }
    return { record, result, card: written.card };
  }

  /**
   * Start the worker now rather than on the first decision. In *flag every mistake* the table waits
   * on every grade, and the first would otherwise wait for the worker to load too (C7).
   */
  warmUp(): void {
    this.coach.call('ping', {}).catch(() => undefined);
  }

  /** **[M4.3]** The best move from the learner's view. */
  hint(view: PlayerView, options: readonly Action[]): Promise<Hint> {
    return this.coach.call('hint', { view, options: [...options] });
  }

  /**
   * Every decision of a replayed game, graded: the stored records, and a fresh grade for any the
   * game did not get round to storing (a tab closed while the worker was thinking). What is
   * filled in is stored, cards and all, so the next review reads it straight back (AC-G3).
   *
   * A grade the game itself still has in flight is waited for, not made twice: two writes of one
   * mistake would put a wrong answer in its card's history that the learner never gave (C6). A
   * decision the coach cannot grade now is shown *not graded* rather than failing the whole review
   * (C4); it is not stored, so the next review tries again.
   */
  async decisionsOf(log: GameLog): Promise<DecisionRecord[]> {
    await Promise.allSettled([...(this.inflight.get(log.gameId) ?? [])]);
    const stored = new Map(
      (await this.storage.decisionsFor(log.gameId)).map((record) => [record.actionIndex, record]),
    );
    const out: DecisionRecord[] = [];
    for (const decision of log.decisions) {
      const known = stored.get(decision.actionIndex);
      // A record for another answer at this index is stale (a take-back the write outran): regrade.
      const current =
        known !== undefined && JSON.stringify(known.choice) === JSON.stringify(decision.chosen)
          ? known
          : undefined;
      out.push(current ?? (await this.regrade(log.gameId, decision)));
    }
    return out;
  }

  private async regrade(gameId: string, decision: HumanDecision): Promise<DecisionRecord> {
    try {
      return (await this.grade(gameId, decision)).record;
    } catch {
      return {
        id: decisionId(gameId, decision.actionIndex),
        gameId,
        actionIndex: decision.actionIndex,
        kind: decision.chosen.type,
        choice: decision.chosen,
        verdicts: [],
        verdict: null,
        at: Date.now(),
      };
    }
  }
}
