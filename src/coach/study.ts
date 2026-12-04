/**
 * What to study next (`SPEC.md` §7.5, §8.4; AC-P2).
 *
 * Two consumers, one set of numbers:
 * - **Without a key**, {@link whatNext} names the weakest skill and a drill preset for it, by rule.
 * - **With one**, the same {@link StudyStats} go to Claude, which writes a short summary and picks
 *   one to three presets (structured output, `core/claude/study-summary.ts`).
 *
 * Either way the suggestion ends in a button that starts a real drill session.
 */

import { DRILL_TYPES } from './drill.js';
import type { Difficulty, DrillType } from './drill.js';
import type { Position } from './position.js';
import { isFault } from './verdict.js';
import type { Tier, Verdict, VerdictKind } from './verdict.js';

/** A skill the learner is measured on: each drill type, and the decisions in their games. */
export type Skill = DrillType | 'game';
export const SKILLS: readonly Skill[] = [...DRILL_TYPES, 'game'];

/** The two windows `SPEC.md` §7.5 and §8.4 ask for. */
export const STUDY_WINDOWS = [50, 200] as const;

/** A skill needs this many recent answers before the rule calls it weak or strong. */
export const MIN_ANSWERS = 5;

/** The most recent mistakes a study summary is given (§8.4). */
export const RECENT_MISTAKES = 20;

export interface AccuracyWindow {
  answered: number;
  correct: number;
  /** `correct / answered`, or `null` with nothing answered. */
  accuracy: number | null;
}

export interface SkillStats {
  skill: Skill;
  last50: AccuracyWindow;
  last200: AccuracyWindow;
}

/** One drill answer, as stored. */
export interface StudyAttempt {
  drillType: DrillType;
  correct: boolean;
  at: number;
  position: Position;
  verdict: Verdict;
}

/** One game decision, as stored, with the position its card carries if it made one. */
export interface StudyDecision {
  at: number;
  verdicts: readonly Verdict[];
  /** The card's position (a game mistake that made a card, M4.5); `null` otherwise. */
  position: Position | null;
}

export interface StudyMistake {
  at: number;
  source: 'drill' | 'game';
  position: Position;
  verdict: Verdict;
}

export interface StudyStats {
  skills: SkillStats[];
  /** Faults by verdict kind, drills and games together. */
  mistakesByKind: Partial<Record<VerdictKind, number>>;
  /** Faults by verdict kind in games alone: what a weak game score points at (S07 review R3). */
  gameMistakesByKind: Partial<Record<VerdictKind, number>>;
  /** Defense faults by the danger tier of the tile chosen. */
  mistakesByTier: Record<`T${Tier}`, number>;
  /** Cards due now, per drill type. */
  due: Record<DrillType, number>;
  /** Newest first, at most {@link RECENT_MISTAKES}. */
  recentMistakes: StudyMistake[];
}

/** A drill preset: what the suggestion's button starts. */
export interface FocusItem {
  drillType: DrillType;
  source: 'generated' | 'mistakes';
  difficulty: Difficulty;
  reason: string;
}

const SKILL_NAMES: Readonly<Record<Skill, string>> = {
  efficiency: 'Efficiency',
  waits: 'Waits',
  scoring: 'Scoring',
  defense: 'Defense',
  game: 'Game decisions',
};

function windowOf(answers: readonly { correct: boolean; at: number }[], size: number) {
  const recent = [...answers].sort((a, b) => b.at - a.at).slice(0, size);
  const correct = recent.filter((answer) => answer.correct).length;
  return {
    answered: recent.length,
    correct,
    accuracy: recent.length === 0 ? null : correct / recent.length,
  };
}

/**
 * A game decision as an answer: graded right unless its first verdict is a fault. A decision the
 * coach did not grade, or graded only with a note (a riichi note is never a mistake, §6.5), is not
 * an answer at all.
 */
export function gameAnswer(decision: StudyDecision): { correct: boolean; at: number } | null {
  const first = decision.verdicts[0];
  if (first === undefined || first.grade === 'note') return null;
  return { correct: !isFault(first.grade), at: decision.at };
}

/** The danger tier of the tile a defense or push/fold verdict says the learner chose. */
export function chosenTier(verdict: Verdict): Tier | null {
  switch (verdict.kind) {
    case 'defense':
      return verdict.table.rows.find((row) => row.tile === verdict.chosen)?.tier ?? null;
    case 'dominated-discard':
      return verdict.table.find((row) => row.tile === verdict.chosen)?.tier ?? null;
    default:
      return null;
  }
}

export function studyStats(input: {
  attempts: readonly StudyAttempt[];
  decisions: readonly StudyDecision[];
  due: Readonly<Record<DrillType, number>>;
}): StudyStats {
  const games = input.decisions.flatMap((d) => {
    const answer = gameAnswer(d);
    return answer === null ? [] : [answer];
  });
  const skills = SKILLS.map((skill): SkillStats => {
    const answers =
      skill === 'game' ? games : input.attempts.filter((attempt) => attempt.drillType === skill);
    return {
      skill,
      last50: windowOf(answers, STUDY_WINDOWS[0]),
      last200: windowOf(answers, STUDY_WINDOWS[1]),
    };
  });

  const mistakesByKind: Partial<Record<VerdictKind, number>> = {};
  const gameMistakesByKind: Partial<Record<VerdictKind, number>> = {};
  const mistakesByTier: Record<`T${Tier}`, number> = { T0: 0, T1: 0, T2: 0, T3: 0, T4: 0 };
  const count = (verdict: Verdict, inGame: boolean): void => {
    if (!isFault(verdict.grade)) return;
    mistakesByKind[verdict.kind] = (mistakesByKind[verdict.kind] ?? 0) + 1;
    if (inGame) gameMistakesByKind[verdict.kind] = (gameMistakesByKind[verdict.kind] ?? 0) + 1;
    const tier = chosenTier(verdict);
    if (tier !== null) mistakesByTier[`T${tier}`]++;
  };
  for (const attempt of input.attempts) count(attempt.verdict, false);
  for (const decision of input.decisions) {
    for (const verdict of decision.verdicts) count(verdict, true);
  }

  const mistakes: StudyMistake[] = [
    ...input.attempts
      .filter((attempt) => !attempt.correct)
      .map((attempt) => ({
        at: attempt.at,
        source: 'drill' as const,
        position: attempt.position,
        verdict: attempt.verdict,
      })),
    ...input.decisions.flatMap((decision) => {
      const first = decision.verdicts[0];
      if (decision.position === null || first === undefined || !isFault(first.grade)) return [];
      return [
        { at: decision.at, source: 'game' as const, position: decision.position, verdict: first },
      ];
    }),
  ];
  mistakes.sort((a, b) => b.at - a.at);

  return {
    skills,
    mistakesByKind,
    gameMistakesByKind,
    mistakesByTier,
    due: { ...input.due },
    recentMistakes: mistakes.slice(0, RECENT_MISTAKES),
  };
}

/** How hard a preset should be for a skill at this accuracy. */
export function difficultyFor(accuracy: number | null): Difficulty {
  if (accuracy === null || accuracy < 0.5) return 'easy';
  return accuracy < 0.8 ? 'normal' : 'hard';
}

/**
 * Whole percent, from the counts rather than the ratio: `115 / 200` is 57.5 %, and `0.575 * 100` is
 * 57.49999… in floating point, which would round to 57 (M6.1: Progress shows the same number).
 */
export function percentOf(correct: number, answered: number): string {
  return answered === 0 ? '' : `${String(Math.round((100 * correct) / answered))}%`;
}

/**
 * The drill type a weak *game* score points to: the kind of fault the games themselves make most,
 * efficiency or defense (push/fold slips count as defense); drill misses do not vote. The other
 * game faults have no drill of their own. `slips` is how many games made of the winning kind: none
 * means the games had no efficiency or defense slip, and efficiency is only the default.
 */
function drillForGames(stats: StudyStats): { drillType: DrillType; slips: number } {
  const k = stats.gameMistakesByKind;
  const defense = (k.defense ?? 0) + (k['dominated-discard'] ?? 0);
  const efficiency = k.efficiency ?? 0;
  return defense > efficiency
    ? { drillType: 'defense', slips: defense }
    : { drillType: 'efficiency', slips: efficiency };
}

/**
 * The rule-based *What next* (§7.5): the weakest skill, and a drill preset for it.
 *
 * - The weakest is the lowest accuracy over the last 50, among skills with at least
 *   {@link MIN_ANSWERS} answers; ties go to the usual order.
 * - With no skill measured yet, the first drill type with the fewest answers: something new.
 * - A weak *game* score sends the learner to the drill for the faults their games make most.
 * - The session draws on *My mistakes* when cards of that type are due, else it is generated, at a
 *   difficulty that follows the accuracy.
 */
export function whatNext(stats: StudyStats): FocusItem {
  const measured = stats.skills.filter((s) => s.last50.answered >= MIN_ANSWERS);
  let drillType: DrillType;
  let accuracy: number | null;
  let reason: string;

  if (measured.length > 0) {
    const weakest = measured.reduce((low, s) =>
      (s.last50.accuracy ?? 0) < (low.last50.accuracy ?? 0) ? s : low,
    );
    accuracy = weakest.last50.accuracy;
    const { correct, answered } = weakest.last50;
    const record = `${String(correct)} of ${String(answered)} right (${percentOf(correct, answered)})`;
    if (weakest.skill === 'game') {
      const pick = drillForGames(stats);
      drillType = pick.drillType;
      reason = `Your game decisions are your weakest skill: ${record} over your last ${String(answered)}.`;
      reason +=
        pick.slips > 0
          ? ` Most of the slips are ${drillType} ones.`
          : ' An efficiency drill is the closest practice for them.';
    } else {
      drillType = weakest.skill;
      reason = `${SKILL_NAMES[drillType]} is your weakest skill: ${record} over your last ${String(answered)} answers.`;
    }
  } else {
    const drills = stats.skills.filter(
      (s): s is SkillStats & { skill: DrillType } => s.skill !== 'game',
    );
    const fewest = drills.reduce((low, s) => (s.last50.answered < low.last50.answered ? s : low));
    drillType = fewest.skill;
    accuracy = null;
    reason =
      fewest.last50.answered === 0
        ? `You have not tried the ${SKILL_NAMES[drillType]} drill yet. A few problems will show where you stand.`
        : `You have answered ${String(fewest.last50.answered)} ${drillType} problems so far: a few more will show where you stand.`;
  }

  const due = stats.due[drillType];
  const source = due > 0 ? 'mistakes' : 'generated';
  if (source === 'mistakes') {
    reason += ` ${String(due)} of your ${drillType} cards ${due === 1 ? 'is' : 'are'} due, so this starts with those.`;
  }
  return { drillType, source, difficulty: difficultyFor(accuracy), reason };
}

/** The stats as JSON for a prompt: plain numbers, mistakes trimmed to what a summary needs. */
export function studyStatsForPrompt(stats: StudyStats): unknown {
  return {
    skills: stats.skills.map((s) => ({ skill: s.skill, last50: s.last50, last200: s.last200 })),
    mistakesByKind: stats.mistakesByKind,
    gameMistakesByKind: stats.gameMistakesByKind,
    defenseMistakesByTier: stats.mistakesByTier,
    cardsDue: stats.due,
    recentMistakes: stats.recentMistakes.map((m) => ({
      from: m.source,
      at: new Date(m.at).toISOString().slice(0, 10),
      position: m.position,
      verdict: m.verdict,
    })),
  };
}
