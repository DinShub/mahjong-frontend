/**
 * The coach's analysis run: every decision of N self-play hands through every analyzer, with the
 * engine's own state as the check (`TASKS.md` M2.12).
 *
 * For each decision of each seat:
 * - `analyzeDecision` — the verdicts a coached game will store — and a template for each verdict;
 * - the `Position` round trip (view → position → view → position);
 * - waits, whenever the hand is between turns, compared with the engine's `handWaits` on the real
 *   hand;
 * - defense, whenever someone is in riichi and there is a discard to choose;
 * - scoring, for every win, compared with the engine's own `evaluateWin` on the real state: same
 *   yaku, han, fu and payment.
 *
 * Nothing may throw and nothing may disagree. `scripts/coach-soak.ts` runs it at 1,000 hands;
 * `analysis-run.test.ts` is the PR-sized version.
 */

import { tileIdToStr } from '@contracts/tiles.js';
import type { Action } from '@contracts/actions.js';
import type { TileId, TileStr } from '@contracts/tiles.js';

import { buildWinContext, evaluateWin, handWaits, kindToStr } from '@engine/index.js';
import type { GameState } from '@engine/index.js';

import {
  analyzeDecision,
  analyzeDefense,
  analyzeScoring,
  analyzeWaits,
  defenseThreats,
  explain,
  positionFromView,
  positionProblems,
  positionToView,
  restingSize,
  selfPlayAsync,
  summarizeTimings,
} from '@coach/index.js';
import type { Grade, TimingSummary, VerdictKind, WinSpec } from '@coach/index.js';
import type { PlayerView } from '@contracts/views.js';

export interface AnalysisRunResult {
  hands: number;
  games: number;
  decisions: number;
  verdicts: Partial<Record<VerdictKind, number>>;
  grades: Partial<Record<Grade, number>>;
  positionRoundTrips: number;
  waitsChecked: number;
  defenseAnalysed: number;
  winsScored: number;
  /** Time of `analyzeDecision` for every discard whose verdict is efficiency (§9: < 20 ms). */
  efficiencyVerdict: TimingSummary;
  /** Anything that threw or disagreed with the engine, with the seed and step that reproduce it. */
  failures: string[];
}

export interface AnalysisRunOptions {
  hands: number;
  seed: string;
  now?: () => number;
  /** Stop collecting failures after this many (the run itself carries on). */
  maxFailures?: number;
}

function bump<K extends string>(record: Partial<Record<K, number>>, key: K): void {
  record[key] = (record[key] ?? 0) + 1;
}

/** The win the engine would score for this answer, as the coach is asked about it. */
function winOf(
  state: GameState,
  seat: GameState['turn'],
  chosen: Action,
): { tile: TileId; spec: WinSpec } | null {
  let tile: TileId | null;
  let tsumo: boolean;
  let chankan = false;
  if (chosen.type === 'tsumo') {
    tile = state.hands[seat].drawn;
    tsumo = true;
  } else if (chosen.type === 'ron') {
    tsumo = false;
    if (state.pendingKan !== null) {
      tile = state.pendingKan.tile;
      chankan = true;
    } else {
      tile = state.pendingDiscard?.tile ?? null;
    }
  } else {
    return null;
  }
  if (tile === null) return null;
  const ctx = buildWinContext(state, seat, tile, tsumo, { isChankan: chankan });
  return {
    tile,
    spec: {
      tile: tileIdToStr(tile),
      tsumo,
      riichi: ctx.riichi,
      ippatsu: ctx.ippatsu,
      haitei: ctx.isHaitei,
      houtei: ctx.isHoutei,
      rinshan: ctx.isRinshan,
      chankan: ctx.isChankan,
      tenhou: ctx.isTenhou,
      chiihou: ctx.isChiihou,
      uraIndicators: ctx.uraIndicators.map(tileIdToStr),
    },
  };
}

export async function runAnalysis(options: AnalysisRunOptions): Promise<AnalysisRunResult> {
  const now = options.now ?? (() => performance.now());
  const maxFailures = options.maxFailures ?? 20;
  const result: AnalysisRunResult = {
    hands: 0,
    games: 0,
    decisions: 0,
    verdicts: {},
    grades: {},
    positionRoundTrips: 0,
    waitsChecked: 0,
    defenseAnalysed: 0,
    winsScored: 0,
    efficiencyVerdict: summarizeTimings([]),
    failures: [],
  };
  const samples: number[] = [];
  const fail = (where: string, message: string): void => {
    if (result.failures.length < maxFailures) result.failures.push(`${where}: ${message}`);
  };

  for (let game = 0; result.hands < options.hands; game++) {
    const seed = `${options.seed}:${String(game)}`;
    const played = await selfPlayAsync({
      seed,
      maxHands: options.hands - result.hands,
      onDecision: ({ state, seat, view, options: offered, chosen, handIndex, step }) => {
        const where = `seed ${seed} hand ${String(handIndex)} step ${String(step)} seat ${String(seat)}`;
        result.decisions++;
        try {
          checkDecision(state, seat, view, offered, chosen, where);
        } catch (error) {
          fail(where, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
        }
      },
    });
    result.hands += played.hands;
    result.games++;
  }

  function checkDecision(
    state: GameState,
    seat: GameState['turn'],
    view: PlayerView,
    offered: readonly Action[],
    chosen: Action,
    where: string,
  ): void {
    // The verdicts a coached game stores, timed where the verdict is efficiency.
    const start = now();
    const verdicts = analyzeDecision({ view, options: offered, chosen });
    const elapsed = now() - start;
    if (verdicts[0]?.kind === 'efficiency') samples.push(elapsed);
    for (const verdict of verdicts) {
      bump(result.verdicts, verdict.kind);
      bump(result.grades, verdict.grade);
      const text = explain(verdict);
      if (/undefined|NaN|\[object/.test(text)) fail(where, `template for ${verdict.kind}: ${text}`);
    }

    // Position round trip.
    const position = positionFromView(view);
    const again = positionFromView(positionToView(position));
    if (JSON.stringify(again) !== JSON.stringify(position))
      fail(where, 'position round trip changed it');
    result.positionRoundTrips++;

    const me = view.players[seat]!;
    const held = (me.hand?.length ?? 0) + (me.drawn === null ? 0 : 1);
    const resting = restingSize(me.melds.length);

    // Waits, against the engine's own reading of the real hand.
    if (held === resting) {
      const coach = analyzeWaits(view)
        .waits.map((w) => w.tile)
        .join(',');
      const engine = handWaits(state.hands[seat]).map(kindToStr).join(',');
      if (coach !== engine) fail(where, `waits ${coach} vs engine ${engine}`);
      result.waitsChecked++;
    }

    // Defense, whenever there is a riichi and a discard to choose.
    const legal: TileStr[] = offered.flatMap((o) => (o.type === 'discard' ? [o.tile] : []));
    if (held === resting + 1 && new Set(legal).size > 1 && defenseThreats(view).length > 0) {
      const table = analyzeDefense(view, legal);
      if (table.rows.length === 0) fail(where, 'defense table is empty');
      result.defenseAnalysed++;
    }

    // Scoring, against the engine's own score of the same win.
    const win = winOf(state, seat, chosen);
    if (win !== null) {
      const engine = evaluateWin(state, seat, win.tile, win.spec.tsumo, {
        isChankan: win.spec.chankan === true,
      });
      if (engine === null) {
        fail(where, `the engine offered a win it does not score (${win.spec.tile})`);
        return;
      }
      const coach = analyzeScoring(view, win.spec);
      const engineYaku = [
        ...engine.yakuman,
        ...engine.yaku.map((y) => `${y.name}:${String(y.han)}`),
      ]
        .sort()
        .join(',');
      const coachYaku = [...coach.yakuman, ...coach.yaku.map((y) => `${y.name}:${String(y.han)}`)]
        .sort()
        .join(',');
      // Each payer's share, not only the total: a dealer/non-dealer swap would sum the same.
      const p = engine.payments;
      const shares = coach.payments;
      const sameShares = win.spec.tsumo
        ? shares.nonDealer === p.fromEach && shares.dealer === p.fromDealer
        : shares.ron === p.fromDiscarder;
      // The scoring question a drill would store for this win must itself be a valid position: the
      // hand before the win, and the win (a tsumo's drawn tile is the winning tile, not a 15th).
      const problems = positionProblems({ ...positionFromView(view), drawn: null, win: win.spec });
      if (problems.length > 0) fail(where, `scoring position: ${problems.join('; ')}`);
      if (
        !sameShares ||
        coach.han !== engine.han ||
        coach.fu !== engine.fu ||
        coach.payments.total !== engine.payments.total ||
        coachYaku !== engineYaku ||
        coach.dora !== engine.dora ||
        coach.uraDora !== engine.uraDora ||
        coach.redDora !== engine.redDora
      ) {
        fail(
          where,
          `scoring ${coachYaku} ${String(coach.han)}/${String(coach.fu)} = ${String(coach.payments.total)} vs engine ${engineYaku} ${String(engine.han)}/${String(engine.fu)} = ${String(engine.payments.total)}`,
        );
      }
      result.winsScored++;
    }
  }

  result.efficiencyVerdict = summarizeTimings(samples);
  return result;
}
