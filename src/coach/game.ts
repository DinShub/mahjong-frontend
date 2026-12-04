/**
 * The coach in a game: the verdict a decision gets, the card a mistake becomes, and the hint.
 *
 * Spec: `SPEC.md` §7.3 (coach modes), A6b (game mistakes enter the queue), A11, A15. **[M4.2–M4.5]**
 *
 * Everything here is {@link analyzeDecision} and nothing else, on the decision as the learner met
 * it — their view, what they were offered, what they chose. So the verdict a game stores, the flag
 * shown during play, the hint, and the verdict review shows all come out of one function on one
 * input (AC-G4), and none of them can see a tile the learner could not (A15, AC-G6).
 */

import { tileStrToKind } from '@contracts/tiles.js';
import type { Action } from '@contracts/actions.js';
import type { TileStr } from '@contracts/tiles.js';
import type { PlayerView } from '@contracts/views.js';

import { analyzeDecision, gradeWeight } from './decisions.js';
import type { Decision } from './decisions.js';
import type { DrillQuestion, DrillType } from './drill.js';
import { questionProblems } from './drill-grade.js';
import { positionFromView } from './position.js';
import { explain } from './templates.js';
import { isFault } from './verdict.js';
import type { Verdict } from './verdict.js';

export interface GameDecisionResult {
  /** Worst grade first; empty when the coach does not grade this kind of decision. */
  verdicts: Verdict[];
  /** The first verdict's explanation, for the bubble and the review card. */
  explanation: string | null;
  /**
   * The drill a mistake becomes (A6b): the same position, asked as an efficiency or a defense
   * question. `null` when the decision was not a fault, or no drill asks its question.
   */
  card: DrillQuestion | null;
}

/** Grade one game decision, and say what card it makes. */
export function gradeGameDecision(decision: Decision): GameDecisionResult {
  const verdicts = analyzeDecision(decision);
  const first = verdicts[0];
  return {
    verdicts,
    explanation: first === undefined ? null : explain(first),
    card: first === undefined ? null : cardFor(decision, first),
  };
}

/**
 * Which drill asks a verdict's question. A missed win, a yakuless call and a skipped riichi are
 * mistakes too, but no v1 drill asks *should you win / call / riichi here*, so they make no card.
 *
 * Nor does a push/fold slip (`dominated-discard`): the defense drill grades by the fold standard —
 * the safest tier is the answer — and would mark wrong the very cuts the game graded `good` for
 * being quick enough to push with. `SPEC.md` §3 leaves push/fold drills out of v1 (S06 review, S6).
 */
const CARD_DRILL: Partial<Record<Verdict['kind'], DrillType>> = {
  efficiency: 'efficiency',
  defense: 'defense',
};

/**
 * The card a faulted decision becomes, or `null`.
 *
 * A drill asks about the whole hand, so a card is only made when the game asked the same question:
 * every tile in the hand was a legal discard. After a call the swap-call rule (kuikae) can forbid
 * some, and a drill would then mark wrong an answer the game did not allow, or right one it did
 * not. The question must also be askable — its analyzer runs on the rebuilt position and gives its
 * own answer full marks — which is what `questionProblems` checks for every drill (AC-D6).
 */
function cardFor(decision: Decision, verdict: Verdict): DrillQuestion | null {
  if (!isFault(verdict.grade)) return null;
  const type = CARD_DRILL[verdict.kind];
  if (type === undefined) return null;
  if (!everyTileOffered(decision.view, decision.options)) return null;
  let question: DrillQuestion;
  try {
    question = { type, position: positionFromView(decision.view) };
  } catch {
    return null;
  }
  return questionProblems(question).length === 0 ? question : null;
}

function everyTileOffered(view: PlayerView, options: readonly Action[]): boolean {
  const me = view.mySeat === null ? undefined : view.players[view.mySeat];
  if (me?.hand == null) return false;
  const offered = new Set(
    options.flatMap((option) => (option.type === 'discard' ? [tileStrToKind(option.tile)] : [])),
  );
  const held = [...me.hand, ...(me.drawn === null ? [] : [me.drawn])];
  return held.every((tile) => offered.has(tileStrToKind(tile)));
}

// ---------------------------------------------------------------------------
// Hint on request (M4.3)
// ---------------------------------------------------------------------------

export interface Hint {
  /**
   * The move the coach would make; `null` when its grading does not pick one — nothing offered is
   * graded, or nothing graded is better than the moves it does not grade (see `avoid`).
   */
  best: Action | null;
  /** What that move would be graded: the verdict review shows if the learner plays it. */
  verdicts: Verdict[];
  explanation: string | null;
  /** Other discards the coach grades exactly as well as `best`: it does not rank them apart. */
  ties: Action[];
  /** With `best: null`, the moves the coach grades as slips here: its only opinion. */
  avoid: Action[];
}

/** The verdict a move is ranked by: its worst one that is a grade. A note grades nothing. */
function rankedVerdict(verdicts: readonly Verdict[]): Verdict | undefined {
  return verdicts.find((verdict) => verdict.grade !== 'note');
}

/**
 * Where a move the coach does not grade ranks: behind every move it grades as sound (best, correct,
 * good), ahead of every slip. The coach has no opinion on it — an offered kan, a call that keeps
 * its yaku — so it is never recommended over a move graded sound, and never avoided for a slip.
 */
const UNGRADED = gradeWeight('good') + 0.5;

/**
 * The best move from the learner's view, by the coach's own grading: every offered move is graded
 * as if chosen, and ranked by its worst grade (a note grades nothing; a move with no grade ranks as
 * {@link UNGRADED}). A win on offer is always the hint. Ties keep the offered order, after the
 * analyzer's own preference — the move a verdict calls *better* — so the hint is the discard the
 * review card would point to; the other discards graded the same are `ties`.
 *
 * Returns `best: null` when the grading does not pick a move: nothing offered is graded (a call
 * window where every choice keeps a yaku), or the moves left after the slips are all ungraded and
 * more than one (a chi the coach grades yakuless beside a pass and a chi it does not grade). The
 * coach says so — and which moves it would avoid — rather than invent a preference.
 */
export function hintFor(question: { view: PlayerView; options: readonly Action[] }): Hint {
  const { view, options } = question;
  const win = options.find((option) => option.type === 'tsumo' || option.type === 'ron');
  if (win !== undefined) return { best: win, verdicts: [], explanation: null, ties: [], avoid: [] };

  const graded = distinctMoves(options).map((chosen) => {
    const verdicts = analyzeDecision({ view, options, chosen });
    const ranked = rankedVerdict(verdicts);
    return {
      chosen,
      verdicts,
      weight: ranked === undefined ? UNGRADED : gradeWeight(ranked.grade),
      fault: ranked !== undefined && isFault(ranked.grade),
    };
  });
  const avoid = graded.filter(({ fault }) => fault).map(({ chosen }) => chosen);
  if (graded.every(({ weight }) => weight === UNGRADED)) {
    return { best: null, verdicts: [], explanation: null, ties: [], avoid: [] };
  }

  const bestWeight = Math.min(...graded.map(({ weight }) => weight));
  const top = graded.filter(({ weight }) => weight === bestWeight);
  if (bestWeight === UNGRADED && top.length > 1) {
    return { best: null, verdicts: [], explanation: null, ties: [], avoid };
  }

  const preferred = new Set(graded.flatMap(({ verdicts }) => preferredTiles(verdicts)));
  const pick =
    top.find(({ chosen }) => chosen.type === 'discard' && preferred.has(chosen.tile)) ?? top[0]!;
  const first = pick.verdicts[0];
  const tiedTiles = new Set<string>();
  const ties = top
    .filter(({ chosen }) => chosen !== pick.chosen && chosen.type === 'discard')
    .map(({ chosen }) => chosen)
    .filter((chosen) => {
      if (chosen.type !== 'discard' || pick.chosen.type !== 'discard') return false;
      // One tile is one name, whether or not it could also be the riichi discard.
      if (chosen.tile === pick.chosen.tile || tiedTiles.has(chosen.tile)) return false;
      tiedTiles.add(chosen.tile);
      return true;
    });
  return {
    best: pick.chosen,
    verdicts: pick.verdicts,
    explanation: first === undefined ? null : explain(first, 'hint'),
    ties,
    avoid: [],
  };
}

/** One of each move: the same discard offered twice (as itself and as a riichi) stays two moves. */
function distinctMoves(options: readonly Action[]): Action[] {
  const seen = new Set<string>();
  const moves: Action[] = [];
  for (const option of options) {
    const key = JSON.stringify(option);
    if (seen.has(key)) continue;
    seen.add(key);
    moves.push(option);
  }
  return moves;
}

function preferredTiles(verdicts: readonly Verdict[]): TileStr[] {
  const first = verdicts[0];
  if (first === undefined) return [];
  switch (first.kind) {
    case 'efficiency':
    case 'defense':
    case 'dominated-discard':
      return first.better ?? [];
    default:
      return [];
  }
}
