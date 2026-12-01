/**
 * The coach worker's message API: one typed method table, a request/response envelope, and the
 * handler the worker runs.
 *
 * Spec: `SPEC.md` §5.1. The worker hosts the engine, the bots and the coach; the page talks to it
 * through {@link CoachClient} (`client.ts`). Everything that crosses is plain data — views,
 * actions, verdicts — so it survives the structured clone both ways.
 *
 * The handler is pure: the worker file only wires it to `postMessage`, which is what lets the
 * whole round trip be tested in Node over a real `MessageChannel`.
 */

import type { Action } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { analyzeDecision } from './decisions.js';
import type { Decision } from './decisions.js';
import { analyzeDefense, gradeDefense } from './defense.js';
import { analyzeEfficiency, gradeEfficiency } from './efficiency.js';
import type { EfficiencyAnalysis } from './efficiency.js';
import { analyzeScoring, gradeScoring } from './scoring.js';
import { positionToView } from './position.js';
import type { Position, WinSpec } from './position.js';
import { selfPlay } from './selfplay.js';
import { explain } from './templates.js';
import type {
  DefenseTable,
  DefenseVerdict,
  EfficiencyVerdict,
  ScoringAnswer,
  ScoringTable,
  ScoringVerdict,
  Verdict,
  WaitsAnswer,
  WaitsTable,
  WaitsVerdict,
} from './verdict.js';
import { analyzeWaits, gradeWaits } from './waits.js';

/** Bumped when a method's shape changes, so a stale worker is detectable. */
export const COACH_API_VERSION = 1;

export interface DiscardQuestion {
  view: PlayerView;
  /** Narrow to the offered discards; every tile in hand when absent. */
  legal?: TileStr[];
}

export interface TimingSummary {
  count: number;
  meanMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface BenchmarkResult {
  hands: number;
  decisions: number;
  efficiency: TimingSummary;
}

/** Every request the worker answers. One parameter object per method. */
export interface CoachApi {
  ping(params: Record<string, never>): { version: number };
  /** The view an analyzer takes, for a stored or curated position. */
  view(params: { position: Position }): PlayerView;
  decision(params: { decision: Decision }): Verdict[];
  efficiency(params: DiscardQuestion & { chosen: TileStr }): EfficiencyVerdict;
  waits(params: { view: PlayerView; answer: WaitsAnswer }): WaitsVerdict;
  scoring(params: { view: PlayerView; win: WinSpec; answer: ScoringAnswer }): ScoringVerdict;
  defense(params: DiscardQuestion & { chosen: TileStr }): DefenseVerdict;
  analyzeEfficiency(params: DiscardQuestion): EfficiencyAnalysis;
  analyzeWaits(params: { view: PlayerView }): WaitsTable;
  analyzeScoring(params: { view: PlayerView; win: WinSpec }): ScoringTable;
  analyzeDefense(params: DiscardQuestion): DefenseTable;
  explain(params: { verdict: Verdict }): string;
  /**
   * Play `hands` seeded self-play hands and time the efficiency analysis of every discard
   * decision in them, inside whatever runs this (the worker, for the §9 check).
   */
  benchmark(params: { seed: string; hands: number }): BenchmarkResult;
}

export type CoachMethod = keyof CoachApi;
export type CoachParams<M extends CoachMethod> = Parameters<CoachApi[M]>[0];
export type CoachResult<M extends CoachMethod> = ReturnType<CoachApi[M]>;

export interface CoachRequest<M extends CoachMethod = CoachMethod> {
  id: number;
  method: M;
  params: CoachParams<M>;
}

export type CoachResponse =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** What the host gives the handlers: only a clock, for the benchmark. */
export interface CoachEnvironment {
  now(): number;
}

/** Count, mean, 95th and 99th percentile and maximum of a set of timings. */
export function summarizeTimings(samples: readonly number[]): TimingSummary {
  if (samples.length === 0) return { count: 0, meanMs: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((total, x) => total + x, 0);
  return {
    count: sorted.length,
    meanMs: sum / sorted.length,
    p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!,
    p99Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!,
    maxMs: sorted.at(-1)!,
  };
}

function legalDiscards(options: readonly Action[]): TileStr[] {
  return options.flatMap((o) => (o.type === 'discard' ? [o.tile] : []));
}

/** Seeded self-play, timing one efficiency analysis per discard decision. */
export function runBenchmark(
  params: { seed: string; hands: number },
  env: CoachEnvironment,
): BenchmarkResult {
  const samples: number[] = [];
  let hands = 0;
  let decisions = 0;
  for (let game = 0; hands < params.hands; game++) {
    const played = selfPlay({
      seed: `${params.seed}:${String(game)}`,
      maxHands: params.hands - hands,
      onDecision: ({ view, options, chosen }) => {
        decisions++;
        if (chosen.type !== 'discard') return;
        const legal = legalDiscards(options);
        if (new Set(legal).size <= 1) return;
        const start = env.now();
        gradeEfficiency(analyzeEfficiency(view, legal), chosen.tile);
        samples.push(env.now() - start);
      },
    });
    hands += played.hands;
  }
  return { hands, decisions, efficiency: summarizeTimings(samples) };
}

export function createCoachHandlers(env: CoachEnvironment): CoachApi {
  return {
    ping: () => ({ version: COACH_API_VERSION }),
    view: ({ position }) => positionToView(position),
    decision: ({ decision }) => analyzeDecision(decision),
    efficiency: ({ view, legal, chosen }) =>
      gradeEfficiency(analyzeEfficiency(view, legal), chosen),
    waits: ({ view, answer }) => gradeWaits(analyzeWaits(view), answer),
    scoring: ({ view, win, answer }) => gradeScoring(analyzeScoring(view, win), answer),
    defense: ({ view, legal, chosen }) => gradeDefense(analyzeDefense(view, legal), chosen),
    analyzeEfficiency: ({ view, legal }) => analyzeEfficiency(view, legal),
    analyzeWaits: ({ view }) => analyzeWaits(view),
    analyzeScoring: ({ view, win }) => analyzeScoring(view, win),
    analyzeDefense: ({ view, legal }) => analyzeDefense(view, legal),
    explain: ({ verdict }) => explain(verdict),
    benchmark: (params) => runBenchmark(params, env),
  };
}

/** Answer one request. Never throws: a failure is an `ok: false` response naming the error. */
export function handleCoachRequest(handlers: CoachApi, request: CoachRequest): CoachResponse {
  const id = typeof request?.id === 'number' ? request.id : -1;
  try {
    const method = request.method;
    if (!Object.prototype.hasOwnProperty.call(handlers, method)) {
      throw new RangeError(`Unknown coach method '${String(method)}'`);
    }
    const handler = handlers[method] as (params: unknown) => unknown;
    return { id, ok: true, result: handler(request.params) };
  } catch (error) {
    return {
      id,
      ok: false,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }
}
