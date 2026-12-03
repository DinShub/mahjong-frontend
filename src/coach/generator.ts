/**
 * The drill generator: seeded bot self-play → candidate positions → a filter and a difficulty band
 * per question type (`SPEC.md` §7.2, A6a, `TASKS.md` M3.1).
 *
 * It runs in the coach worker. Self-play is `baseline_v1` at `normal`, with no pacing and no
 * deadline (§5.3), and every bot decision is keyed to the position (`selfplay.ts`), so the same
 * seed always plays the same game: a problem's ID — `seed:actionIndex:seat:type` — rebuilds it.
 *
 * Where the candidates are, per type:
 *
 * | Type       | Taken at                                   | Kept when                                   |
 * |------------|--------------------------------------------|---------------------------------------------|
 * | efficiency | a closed seat's own discard, after a draw, nobody in riichi | 1–3 shanten, and two cuts keep that shanten with different ukeire |
 * | waits      | just after a closed seat discards          | tenpai                                      |
 * | scoring    | a seat's tsumo or ron                      | always (and no more than two with the same yaku in a run) |
 * | defense    | a seat's own discard, after a draw, with an opponent in riichi | the hand spans ≥ 2 tiers |
 *
 * Bands (`constants.ts → DRILL_BANDS`): efficiency by the gap between the best cut and the next;
 * waits by the number of waits and a long one-suit run; scoring by fu complexity; defense by how
 * many tiles are T0 and how many tiers the hand spans.
 *
 * A run takes at most one problem of each type from any one hand, so a session is not ten views of
 * the same hand growing; an efficiency problem is the first one in its hand after a seeded random
 * number of actions. A run is deterministic in its seed, and asking for more problems never
 * changes the first ones: the page asks for one, shows it, and asks for the rest behind it.
 */

import { tileIdToStr } from '@contracts/tiles.js';
import type { Action, Seat } from '@contracts/actions.js';
import type { TileId } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { buildWinContext, prng, shanten } from '@engine/index.js';
import type { GameState, TileCounts } from '@engine/index.js';

import { DRILL_BANDS } from './constants.js';
import { analyzeDefense } from './defense.js';
import { formatProblemId, parseProblemId } from './drill.js';
import type { Difficulty, DrillType, Problem } from './drill.js';
import { DRILL_TYPES } from './drill.js';
import { analyzeEfficiency } from './efficiency.js';
import type { EfficiencyAnalysis } from './efficiency.js';
import { learnerHand } from './hand.js';
import { oneSuitProblem } from './one-suit.js';
import { positionFromView, positionToView } from './position.js';
import type { Position, WinSpec } from './position.js';
import { analyzeScoring, yakuIdsOf } from './scoring.js';
import { selfPlay, selfPlayAsync } from './selfplay.js';
import type { SelfPlayApplied, SelfPlayDecision } from './selfplay.js';
import type { DefenseTable, ScoringTable, WaitsTable } from './verdict.js';
import { analyzeWaits } from './waits.js';

// ---------------------------------------------------------------------------
// Bands
// ---------------------------------------------------------------------------

/**
 * An efficiency position's band, or `null` when it is not a problem: the hand must be 1–3 shanten,
 * and at least two cuts must keep that shanten with different ukeire, or there is nothing to find.
 */
export function efficiencyBand(analysis: EfficiencyAnalysis): Difficulty | null {
  const { minShanten, bestUkeire } = analysis;
  const bands = DRILL_BANDS.efficiency;
  if (minShanten < bands.minShanten || minShanten > bands.maxShanten || bestUkeire <= 0) {
    return null;
  }
  const next = analysis.rows.find((row) => row.shanten === minShanten && row.ukeire < bestUkeire);
  if (next === undefined) return null;
  const gap = (bestUkeire - next.ukeire) / bestUkeire;
  if (gap >= bands.easyGap) return 'easy';
  if (gap < bands.hardGap) return 'hard';
  return 'normal';
}

/** The most tiles in one suit whose ranks run with no gap (`3455678m` is 7). */
export function longestRun(counts: TileCounts): number {
  let best = 0;
  for (let suit = 0; suit < 3; suit++) {
    let run = 0;
    for (let rank = 0; rank < 9; rank++) {
      const n = counts[suit * 9 + rank]!;
      run = n === 0 ? 0 : run + n;
      best = Math.max(best, run);
    }
  }
  return best;
}

/**
 * A waits position's band, or `null` when the hand is not tenpai. Hard from three waits or a
 * five-tile run in one suit; two waits is normal; one is easy.
 */
export function waitsBand(table: WaitsTable, counts: TileCounts): Difficulty | null {
  if (!table.tenpai) return null;
  const bands = DRILL_BANDS.waits;
  if (table.waits.length >= bands.hardWaits || longestRun(counts) >= bands.hardRun) return 'hard';
  return table.waits.length === 2 ? 'normal' : 'easy';
}

/**
 * A win's band, by how hard its fu is (§7.2). Easy: mangan or more, where fu cannot matter. Hard:
 * a closed ron on a kanchan, any kan, a value pair, or an open hand with no fu that is rounded up
 * to 30. Everything else is normal.
 */
export function scoringBand(table: ScoringTable): Difficulty {
  if (table.limitName !== null || !table.fuMatters) return 'easy';
  const labels = table.fuParts.map((part) => part.label);
  const closedRon = labels.includes('menzen ron');
  const hard =
    (closedRon && labels.includes('kanchan wait')) ||
    labels.some((label) => label.endsWith('kantsu')) ||
    labels.includes('value pair') ||
    labels.includes('double wind pair') ||
    (table.fuRaw === 20 && table.fu === 30);
  return hard ? 'hard' : 'normal';
}

/**
 * A defense position's band, or `null` when it is not a problem: the hand must span two tiers and
 * hold at least four different tiles (three picks, and one left over). Easy with three or more T0
 * tiles; hard with none and at least three tiers; normal otherwise.
 */
export function defenseBand(table: DefenseTable): Difficulty | null {
  const tiers = new Set(table.rows.map((row) => row.tier));
  if (tiers.size < 2 || table.rows.length < 4) return null;
  const safe = table.rows.filter((row) => row.tier === 0).length;
  if (safe >= DRILL_BANDS.defense.easySafe) return 'easy';
  if (safe === 0 && tiers.size >= DRILL_BANDS.defense.hardTiers) return 'hard';
  return 'normal';
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

/** The win a `tsumo` or `ron` answer would score, as the coach is asked about it. */
export function winFromDecision(
  state: GameState,
  seat: Seat,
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
      // Only a riichi winner turns the ura indicators over.
      uraIndicators: ctx.riichi === 'none' ? [] : ctx.uraIndicators.map(tileIdToStr),
    },
  };
}

interface Candidate {
  position: Position;
  difficulty: Difficulty;
  /** Scoring only: the yaku, for the variety rule. */
  yakuKey?: string;
}

/** Whether the seat is deciding a discard right after its own draw (not after a call). */
function discardingAfterDraw(view: PlayerView, decision: SelfPlayDecision): boolean {
  const me = view.players[decision.seat]!;
  return me.drawn !== null && decision.options.some((option) => option.type === 'discard');
}

function anotherInRiichi(view: PlayerView, seat: Seat): boolean {
  return view.players.some((player) => player.seat !== seat && player.riichi !== null);
}

/**
 * The problem a decision makes for one type, or `null` when it does not make one. Shared by the
 * generator and by {@link problemById}, so a rebuilt problem is the generated one exactly.
 */
export function decisionCandidate(type: DrillType, decision: SelfPlayDecision): Candidate | null {
  const { view, seat } = decision;
  const me = view.players[seat]!;
  switch (type) {
    case 'efficiency': {
      if (!discardingAfterDraw(view, decision) || me.melds.length > 0 || me.riichi !== null) {
        return null;
      }
      if (anotherInRiichi(view, seat)) return null;
      const difficulty = efficiencyBand(analyzeEfficiency(view));
      return difficulty === null ? null : { position: positionFromView(view), difficulty };
    }
    case 'defense': {
      if (!discardingAfterDraw(view, decision) || me.riichi !== null) return null;
      if (!anotherInRiichi(view, seat)) return null;
      const difficulty = defenseBand(analyzeDefense(view));
      return difficulty === null ? null : { position: positionFromView(view), difficulty };
    }
    case 'scoring': {
      const win = winFromDecision(decision.state, seat, decision.chosen);
      if (win === null) return null;
      // A scoring position holds the 13 tiles before the win; a tsumo's drawn tile is the win.
      const position: Position = { ...positionFromView(view), drawn: null, win: win.spec };
      const table = analyzeScoring(positionToView(position), win.spec);
      return {
        position,
        difficulty: scoringBand(table),
        yakuKey: [...yakuIdsOf(table)].sort().join(','),
      };
    }
    case 'waits':
      return null;
  }
}

/** The waits problem an applied discard makes: the discarder's closed 13 tiles, if tenpai. */
export function discardCandidate(applied: SelfPlayApplied): Candidate | null {
  if (applied.action.type !== 'discard') return null;
  const view = applied.viewOf(applied.seat);
  const hand = learnerHand(view);
  if (hand.meldCount > 0 || hand.tiles.length !== 13) return null;
  if (shanten(hand.counts, 0) !== 0) return null;
  const difficulty = waitsBand(analyzeWaits(view), hand.counts);
  return difficulty === null ? null : { position: positionFromView(view), difficulty };
}

// ---------------------------------------------------------------------------
// Generating a run
// ---------------------------------------------------------------------------

export interface GenerateOptions {
  /** The run's seed. Game `n` of the run is played from `${seed}-${n}`. */
  seed: string;
  type: DrillType | 'mixed';
  difficulty: Difficulty;
  count: number;
  /** Give up after this many self-play hands. Default `DRILL_BANDS.maxHands`. */
  maxHands?: number;
}

/** The question type of each problem in a run, in order: one type, or the four in turn. */
export function runTypes(type: DrillType | 'mixed', count: number): DrillType[] {
  return Array.from({ length: count }, (_unused, index) =>
    type === 'mixed' ? DRILL_TYPES[index % DRILL_TYPES.length]! : type,
  );
}

/** Whether the `k`-th waits problem of a run (from 0) is a one-suit hand (M3.2). */
function isOneSuitSlot(difficulty: Difficulty, k: number): boolean {
  const every = DRILL_BANDS.waits.oneSuitEvery;
  return difficulty === 'hard' && k % every === every - 1;
}

/**
 * `count` problems, fewer only if `maxHands` of self-play could not supply them. Async, letting
 * the event loop turn between hands, so the worker keeps answering while it plays.
 */
export async function generateProblems(options: GenerateOptions): Promise<Problem[]> {
  const { seed, difficulty } = options;
  const maxHands = options.maxHands ?? DRILL_BANDS.maxHands;
  const types = runTypes(options.type, options.count);

  // How many of each type self-play has to supply: the one-suit slots come from M3.2's generator.
  const need: Record<DrillType, number> = { efficiency: 0, waits: 0, scoring: 0, defense: 0 };
  let waitsSeen = 0;
  for (const type of types) {
    if (type === 'waits' && isOneSuitSlot(difficulty, waitsSeen++)) continue;
    need[type]++;
  }

  const found: Record<DrillType, Problem[]> = {
    efficiency: [],
    waits: [],
    scoring: [],
    defense: [],
  };
  const wanted = (type: DrillType): boolean => found[type].length < need[type];
  const satisfied = (): boolean => DRILL_TYPES.every((type) => !wanted(type));

  const sameYaku = new Map<string, number>();
  let hands = 0;

  for (let game = 0; !satisfied() && hands < maxHands; game++) {
    const gameSeed = `${seed}-${String(game)}`;
    let handIndex = -1;
    let taken = new Set<DrillType>();
    let offset = 0;
    const startHand = (index: number): void => {
      if (index === handIndex) return;
      handIndex = index;
      taken = new Set();
      offset = prng(`${gameSeed}:offset:${String(index)}`).nextBelow(DRILL_BANDS.efficiencyOffset);
    };
    const accept = (type: DrillType, seat: Seat, actionIndex: number, c: Candidate): void => {
      if (c.difficulty !== difficulty) return;
      if (c.yakuKey !== undefined) {
        const seen = sameYaku.get(c.yakuKey) ?? 0;
        if (seen >= DRILL_BANDS.scoringSameYaku) return;
        sameYaku.set(c.yakuKey, seen + 1);
      }
      taken.add(type);
      found[type].push({
        id: formatProblemId({ kind: 'selfplay', seed: gameSeed, actionIndex, seat, type }),
        type,
        difficulty: c.difficulty,
        position: c.position,
      });
    };

    await selfPlayAsync({
      seed: gameSeed,
      until: () => satisfied() || hands >= maxHands,
      onHandEnd: () => {
        hands++;
      },
      onDecision: (decision) => {
        startHand(decision.handIndex);
        for (const type of ['efficiency', 'defense', 'scoring'] as const) {
          if (!wanted(type) || taken.has(type)) continue;
          if (type === 'efficiency' && decision.step < offset) continue;
          const candidate = decisionCandidate(type, decision);
          if (candidate !== null) accept(type, decision.seat, decision.actionIndex, candidate);
        }
      },
      onApplied: (applied) => {
        startHand(applied.handIndex);
        if (!wanted('waits') || taken.has('waits')) return;
        const candidate = discardCandidate(applied);
        if (candidate !== null) accept('waits', applied.seat, applied.actionIndex, candidate);
      },
    });
  }

  const problems: Problem[] = [];
  const used: Record<DrillType, number> = { efficiency: 0, waits: 0, scoring: 0, defense: 0 };
  let waitsIndex = 0;
  for (const type of types) {
    if (type === 'waits' && isOneSuitSlot(difficulty, waitsIndex++)) {
      problems.push(oneSuitProblem(`${seed}-os${String(waitsIndex - 1)}`));
      continue;
    }
    const next = found[type][used[type]];
    if (next === undefined) continue;
    used[type]++;
    problems.push(next);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Rebuilding one
// ---------------------------------------------------------------------------

/**
 * The problem an ID names, rebuilt by replaying its seed to the action it names (AC-D3). Throws
 * when the ID is malformed or names a position that is not a problem of its type.
 */
export function problemById(id: string): Problem {
  const ref = parseProblemId(id);
  if (ref.kind === 'one-suit') return oneSuitProblem(ref.seed);

  let candidate: Candidate | null = null;
  let reached = false;
  selfPlay({
    seed: ref.seed,
    until: () => reached,
    onDecision: (decision) => {
      if (decision.actionIndex > ref.actionIndex) reached = true;
      if (ref.type === 'waits' || decision.actionIndex !== ref.actionIndex) return;
      if (decision.seat !== ref.seat) return;
      reached = true;
      candidate = decisionCandidate(ref.type, decision);
    },
    onApplied: (applied) => {
      if (applied.actionIndex > ref.actionIndex) reached = true;
      if (ref.type !== 'waits' || applied.actionIndex !== ref.actionIndex) return;
      reached = true;
      if (applied.seat === ref.seat) candidate = discardCandidate(applied);
    },
  });
  const made = candidate as Candidate | null;
  if (made === null) throw new RangeError(`${id} does not name a ${ref.type} problem`);
  return {
    id: formatProblemId(ref),
    type: ref.type,
    difficulty: made.difficulty,
    position: made.position,
  };
}
