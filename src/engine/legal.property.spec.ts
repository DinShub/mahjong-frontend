/**
 * RUL-02 — a property test over what `legalActions()` **offers**.
 *
 * The conformance gate replays real Tenhou logs, and a real log never contains an illegal move. So
 * a replay gate can show what the engine accepts *from history*, never what it wrongly *offers* —
 * which is how RUL-01 (a kan with no drawn tile) survived 12,009 hands of zero divergence. More
 * corpus would not have helped. This test generates states instead, and at every one of them asks
 * every seat what it may do, then checks each offered action against the ruleset written out again
 * here, independently of `legal.ts`.
 *
 * The states come from seeded random play that leans hard toward the decisions where the rules are
 * subtle: calls, kans, riichi and kyuushu are taken far more often than a person would. Half the
 * deals are "clumpy" — hands built from pairs, triplets and quads — because a concealed quad meeting
 * a call is exactly the situation RUL-01 needed, and a natural deal produces one too rarely to rely
 * on. Some deals also start a seat below 1,000 points, so the riichi funding rule is exercised.
 *
 * Every failure names the deal and the step, and the deal is a seed: it replays.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { SEATS } from '@contracts/actions.js';
import type { Seat } from '@contracts/actions.js';
import { TILE_KIND_COUNT, kindOf, rankOfKind, suitOfKind, isHonorKind } from '@contracts/tiles.js';
import type { TileId } from '@contracts/tiles.js';

import { applyAction, startHand } from './apply.js';
import { legalActions } from './legal.js';
import { toCounts } from './parse/counts.js';
import { isTenpai } from './parse/waits.js';
import { prng, shuffle } from './rng.js';
import type { Xoshiro256ss } from './rng.js';
import { createGameState, wallRemaining } from './state.js';
import type { EngineAction, GameState } from './state.js';
import { handIsOver, stackedGame } from './testkit.js';

/** Deals per kind. Enough to hit RUL-01's case many times over; small enough for a PR run. */
const CLUMPY_DEALS = 160;
const NATURAL_DEALS = 80;
const MAX_STEPS = 600;

// ---------------------------------------------------------------------------
// The ruleset, restated
// ---------------------------------------------------------------------------

/**
 * Everything wrong with what `seat` is offered right now, as readable strings.
 *
 * Each check is the rule as `docs/01-ruleset.md` states it, not as `legal.ts` implements it. Where
 * a rule needs a computation (tenpai after a riichi discard) it uses the parser, never `legal.ts`.
 */
function violations(state: GameState, seat: Seat): string[] {
  const legal = legalActions(state, seat);
  const hand = state.hands[seat];
  const out: string[] = [];
  const bad = (rule: string, action?: EngineAction): void => {
    out.push(action === undefined ? rule : `${rule}: ${JSON.stringify(action)}`);
  };

  switch (state.phase) {
    case 'waiting':
    case 'hand-start':
    case 'hand-end':
    case 'game-end':
      if (legal.length > 0) bad(`actions offered in phase ${state.phase}`);
      return out;

    case 'awaiting-draw': {
      const onlyDraw = legal.length === 1 && legal[0]!.type === 'draw';
      if (seat === state.turn && !onlyDraw) bad('the seat to draw is offered more than the draw');
      if (seat !== state.turn && legal.length > 0) bad('actions offered out of turn');
      return out;
    }

    case 'awaiting-discard': {
      if (seat !== state.turn) {
        if (legal.length > 0) bad('actions offered while not to move');
        return out;
      }
      const open = hand.melds.some((meld) => meld.type !== 'ankan');
      const wall = wallRemaining(state);
      const counts = toCounts(hand.concealed);
      for (const action of legal) {
        switch (action.type) {
          case 'discard': {
            if (!hand.concealed.includes(action.tile)) bad('discard of a tile not in hand', action);
            if (hand.forbiddenDiscards.includes(kindOf(action.tile))) bad('kuikae discard', action);
            if (hand.riichi !== null && action.tile !== hand.drawn) {
              bad('a riichi hand discards something other than its draw', action);
            }
            if (action.riichi === true) {
              if (hand.riichi !== null) bad('riichi while already in riichi', action);
              if (open) bad('riichi with an open hand', action);
              if (state.scores[seat] < 1000) bad('riichi under 1000 points', action);
              if (wall < 4) bad('riichi with fewer than four tiles left', action);
              const after = toCounts(hand.concealed);
              after[kindOf(action.tile)]!--;
              if (!isTenpai(after, hand.melds.length)) bad('riichi discard leaves noten', action);
            }
            break;
          }
          case 'tsumo':
            if (hand.drawn === null) bad('tsumo without a drawn tile', action);
            break;
          case 'ankan':
            if (hand.drawn === null) bad('ankan without a drawn tile', action);
            if (counts[action.kind] !== 4) bad('ankan without four in hand', action);
            if (wall <= 0) bad('kan with no live tile left', action);
            if (
              hand.riichi !== null &&
              (hand.drawn === null || kindOf(hand.drawn) !== action.kind)
            ) {
              bad('riichi ankan of a tile not just drawn', action);
            }
            break;
          case 'shouminkan': {
            if (hand.drawn === null) bad('shouminkan without a drawn tile', action);
            if (hand.riichi !== null) bad('shouminkan in riichi', action);
            if (wall <= 0) bad('kan with no live tile left', action);
            if (!hand.concealed.includes(action.tile))
              bad('shouminkan of a tile not in hand', action);
            const kind = kindOf(action.tile);
            const pon = hand.melds.some((m) => m.type === 'pon' && kindOf(m.tiles[0]!) === kind);
            if (!pon) bad('shouminkan with no pon to add to', action);
            break;
          }
          case 'kyuushu':
            if (hand.drawn === null) bad('kyuushu without a drawn tile', action);
            if (hand.discards.length > 0) bad('kyuushu after discarding', action);
            if (!state.firstGoAroundIntact) bad('kyuushu after the first go-around broke', action);
            break;
          case 'auto-discard':
            break;
          default:
            bad('a response offered on the seat’s own turn', action);
        }
      }
      return out;
    }

    case 'awaiting-calls': {
      const pending = state.pendingDiscard;
      if (pending === null) {
        bad('a call window with no discard');
        return out;
      }
      if (seat === pending.seat) {
        if (legal.length > 0) bad('the discarder is offered a call on their own tile');
        return out;
      }
      const discarded = kindOf(pending.tile);
      const wall = wallRemaining(state);
      const nextInTurn = ((pending.seat + 1) % 4) as Seat;
      for (const action of legal) {
        const takesTiles =
          action.type === 'chi' || action.type === 'pon' || action.type === 'daiminkan';
        if (takesTiles && hand.riichi !== null) bad('a call while in riichi', action);
        if (takesTiles && wall <= 0) bad('a call after the last live tile', action);
        switch (action.type) {
          case 'ron':
            if (hand.isFuriten || hand.isTemporaryFuriten) bad('ron while furiten', action);
            break;
          case 'chi': {
            if (seat !== nextInTurn) bad('chi from anyone but the next seat in turn', action);
            const [a, b] = action.tiles;
            if (!hand.concealed.includes(a) || !hand.concealed.includes(b)) {
              bad('chi with tiles not in hand', action);
            }
            if (!isRun([pending.tile, a, b])) bad('chi that is not a run', action);
            break;
          }
          case 'pon': {
            const [a, b] = action.tiles;
            if (!hand.concealed.includes(a) || !hand.concealed.includes(b)) {
              bad('pon with tiles not in hand', action);
            }
            if (kindOf(a) !== discarded || kindOf(b) !== discarded)
              bad('pon of another kind', action);
            break;
          }
          case 'daiminkan':
            if (hand.concealed.filter((t) => kindOf(t) === discarded).length !== 3) {
              bad('daiminkan without three in hand', action);
            }
            break;
          case 'pass':
            break;
          default:
            bad('a turn action offered in a call window', action);
        }
      }
      const hasPass = legal.some((action) => action.type === 'pass');
      if (legal.length > 0 && !hasPass) bad('a call window with no pass');
      if (legal.length === 1 && hasPass) bad('a pass offered with nothing to pass on');
      return out;
    }

    case 'awaiting-chankan': {
      const pending = state.pendingKan;
      if (pending === null) {
        bad('a chankan window with no kan');
        return out;
      }
      if (seat === pending.seat && legal.length > 0) bad('the kanner is offered chankan');
      for (const action of legal) {
        if (action.type !== 'ron' && action.type !== 'pass') bad('chankan offers a call', action);
        if (action.type === 'ron' && (hand.isFuriten || hand.isTemporaryFuriten)) {
          bad('chankan ron while furiten', action);
        }
      }
      return out;
    }
  }
}

function isRun(tiles: readonly TileId[]): boolean {
  const kinds = tiles.map(kindOf).sort((x, y) => x - y);
  if (kinds.some(isHonorKind)) return false;
  const suit = suitOfKind(kinds[0]!);
  if (kinds.some((kind) => suitOfKind(kind) !== suit)) return false;
  const [r0, r1, r2] = kinds.map(rankOfKind) as [number, number, number];
  return r1 === r0 + 1 && r2 === r0 + 2;
}

// ---------------------------------------------------------------------------
// Generating states
// ---------------------------------------------------------------------------

/** Four 13-tile hands built from runs of copies — pairs, triplets and quads — then a shuffled wall. */
function clumpyGame(rng: Xoshiro256ss): GameState {
  const byKind: TileId[][] = Array.from({ length: TILE_KIND_COUNT }, (_, kind) =>
    [0, 1, 2, 3].map((copy) => kind * 4 + copy),
  );
  const take = (kind: number, n: number): TileId[] => byKind[kind]!.splice(0, n);

  const hands: TileId[][] = [];
  for (let seat = 0; seat < 4; seat++) {
    const hand: TileId[] = [];
    while (hand.length < 13) {
      const kind = rng.nextBelow(TILE_KIND_COUNT);
      const left = byKind[kind]!.length;
      if (left === 0) continue;
      // Quads and triplets on purpose; a single now and then keeps the shapes varied.
      const want = [1, 2, 3, 3, 4, 4][rng.nextBelow(6)]!;
      hand.push(...take(kind, Math.min(want, left, 13 - hand.length)));
    }
    hands.push(hand);
  }
  const rest = shuffle(byKind.flat(), rng);
  return stackedGame({ hands, draws: rest.slice(0, 70) });
}

function naturalGame(seed: string): GameState {
  const state = createGameState(seed);
  startHand(state);
  return state;
}

/** Start a quarter of the deals with one seat unable to fund a riichi stick. */
function maybeBroke(state: GameState, rng: Xoshiro256ss): void {
  if (rng.nextBelow(4) !== 0) return;
  const poor = rng.nextBelow(4) as Seat;
  const rich = ((poor + 2) % 4) as Seat;
  const shortfall = state.scores[poor] - 900;
  state.scores[poor] -= shortfall;
  state.scores[rich] += shortfall;
}

/** Random play that takes the rare branches far more often than a person would. */
function choose(rng: Xoshiro256ss, legal: readonly EngineAction[]): EngineAction {
  const pick = <T>(items: readonly T[]): T => items[rng.nextBelow(items.length)]!;
  const chance = (percent: number): boolean => rng.nextBelow(100) < percent;
  const of = <K extends EngineAction['type']>(type: K): Extract<EngineAction, { type: K }>[] =>
    legal.filter((action): action is Extract<EngineAction, { type: K }> => action.type === type);

  if (legal.length === 1) return legal[0]!;

  // A call window. Ron ends the hand, so it is taken less often than the calls that extend it.
  if (legal.some((action) => action.type === 'pass')) {
    const ron = of('ron');
    if (ron.length > 0 && chance(20)) return ron[0]!;
    const calls = [...of('daiminkan'), ...of('pon'), ...of('chi')];
    if (calls.length > 0 && chance(60)) return pick(calls);
    return { type: 'pass' };
  }

  const tsumo = of('tsumo');
  if (tsumo.length > 0 && chance(20)) return tsumo[0]!;
  const kans = [...of('ankan'), ...of('shouminkan')];
  // Not always: a quad that is *kept* is what meets a later call, which is RUL-01's case.
  if (kans.length > 0 && chance(25)) return pick(kans);
  const kyuushu = of('kyuushu');
  if (kyuushu.length > 0 && chance(10)) return kyuushu[0]!;
  const discards = of('discard');
  const riichi = discards.filter((action) => action.riichi === true);
  if (riichi.length > 0 && chance(50)) return pick(riichi);
  const plain = discards.filter((action) => action.riichi !== true);
  return plain.length > 0 ? pick(plain) : { type: 'auto-discard' };
}

interface Finding {
  deal: string;
  step: number;
  seat: Seat;
  phase: GameState['phase'];
  problem: string;
}

/** Play one hand to its end, checking every seat at every step. */
function exploreHand(deal: string, state: GameState, rng: Xoshiro256ss): Finding[] {
  const findings: Finding[] = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    for (const seat of SEATS) {
      for (const problem of violations(state, seat)) {
        findings.push({ deal, step, seat, phase: state.phase, problem });
      }
    }
    if (handIsOver(state)) return findings;

    const seats = SEATS.filter((seat) => legalActions(state, seat).length > 0);
    if (seats.length === 0) throw new Error(`${deal}: nobody can act in ${state.phase}`);
    for (const seat of seats) {
      // An earlier seat's answer may have closed the window.
      const legal = legalActions(state, seat);
      if (legal.length === 0) continue;
      applyAction(state, seat, choose(rng, legal));
      if (handIsOver(state)) break;
    }
  }
  throw new Error(`${deal}: hand did not finish within ${String(MAX_STEPS)} steps`);
}

/**
 * Every deal, yielding to the event loop between them. Run straight through this is tens of
 * seconds of synchronous work on a slow CI runner, long enough to starve vitest's worker RPC.
 */
async function explore(): Promise<{ findings: Finding[]; states: number }> {
  const findings: Finding[] = [];
  let states = 0;
  for (let index = 0; index < CLUMPY_DEALS + NATURAL_DEALS; index++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    const clumpy = index < CLUMPY_DEALS;
    const deal = `rul02-${clumpy ? 'clumpy' : 'natural'}-${String(index)}`;
    const rng = prng(deal);
    const state = clumpy ? clumpyGame(rng) : naturalGame(deal);
    maybeBroke(state, rng);
    const found = exploreHand(deal, state, rng);
    findings.push(...found);
    states += state.hands.reduce((sum, hand) => sum + hand.discards.length, 0);
  }
  return { findings, states };
}

describe('legalActions offers nothing the ruleset forbids (RUL-02)', () => {
  let findings: Finding[] = [];
  let states = 0;

  beforeAll(async () => {
    ({ findings, states } = await explore());
  }, 120_000);

  it('explores a meaningful number of positions', () => {
    // A generator that quietly stopped generating would make the property vacuous.
    expect(states).toBeGreaterThan(5_000);
  });

  it('offers no forbidden action in any generated state', () => {
    // One line per distinct problem, with the first deal that reproduces it.
    const firstOfEach = new Map<string, Finding>();
    for (const finding of findings) {
      const key = finding.problem.split(':')[0]!;
      if (!firstOfEach.has(key)) firstOfEach.set(key, finding);
    }
    const report = [...firstOfEach.values()].map(
      (f) => `${f.problem} — ${f.deal}, step ${String(f.step)}, seat ${String(f.seat)}, ${f.phase}`,
    );
    expect(report).toEqual([]);
  });
});
