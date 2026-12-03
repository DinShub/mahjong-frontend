import { isDifficulty, isDrillType } from '@coach/drill.js';
import type { Difficulty, DrillType } from '@coach/drill.js';

/** One type, or all four in turn. */
export type DrillChoice = DrillType | 'mixed';

/** A generated session's lengths on the setup screen (§7.2). */
export const SESSION_LENGTHS = [5, 10, 20] as const;

/** The most problems one generated session makes. */
export const MAX_GENERATED = 20;

/** The most cards one review session takes: enough for any real backlog, and a bound on a URL. */
export const MAX_REVIEW = 200;

/**
 * What a drill session is, as the URL carries it (`/drills/play?…`). The URL is the whole session:
 * reload it, go back to it or share it, and the same problems come back (AC-D3).
 */
export type SessionSpec =
  | {
      source: 'generated';
      type: DrillChoice;
      difficulty: Difficulty;
      length: number;
      /** `null` until the session page picks one and writes it into the URL. */
      seed: string | null;
    }
  | { source: 'mistakes'; type: DrillChoice; length: number }
  | { source: 'curated'; set: string }
  /** One problem, by its ID: what a shared or saved link opens. */
  | { source: 'problem'; problem: string };

export interface SessionQuery {
  source?: string | null;
  type?: string | null;
  difficulty?: string | null;
  length?: string | null;
  seed?: string | null;
  set?: string | null;
  problem?: string | null;
}

const SEED = /^[A-Za-z0-9-]{1,64}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function choiceOf(value: string | null | undefined): DrillChoice | null {
  if (value === undefined || value === null || value === '') return 'mixed';
  return value === 'mixed' || isDrillType(value) ? value : null;
}

function lengthOf(value: string | null | undefined, fallback: number, max: number): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 && n <= max ? n : null;
}

/** Read a session from the URL; an error is a sentence for the page to show. */
export function parseSession(query: SessionQuery): SessionSpec | { error: string } {
  if (query.problem !== undefined && query.problem !== null && query.problem !== '') {
    return { source: 'problem', problem: query.problem };
  }
  const source = query.source ?? 'generated';
  switch (source) {
    case 'generated': {
      const type = choiceOf(query.type);
      if (type === null) return { error: `There is no drill called “${query.type ?? ''}”.` };
      const difficulty = query.difficulty ?? 'normal';
      if (!isDifficulty(difficulty)) {
        return { error: `“${difficulty}” is not a difficulty: easy, normal or hard.` };
      }
      const length = lengthOf(query.length, 10, MAX_GENERATED);
      if (length === null) {
        return { error: `A session is 1 to ${String(MAX_GENERATED)} problems long.` };
      }
      const seed = query.seed ?? null;
      if (seed !== null && !SEED.test(seed)) return { error: 'That session seed is not valid.' };
      return { source, type, difficulty, length, seed };
    }
    case 'mistakes': {
      const type = choiceOf(query.type);
      if (type === null) return { error: `There is no drill called “${query.type ?? ''}”.` };
      const length = lengthOf(query.length, 10, MAX_REVIEW);
      if (length === null) return { error: `A review is 1 to ${String(MAX_REVIEW)} cards long.` };
      return { source, type, length };
    }
    case 'curated': {
      const set = query.set ?? '';
      if (!SLUG.test(set)) return { error: 'Choose a curated set to practise.' };
      return { source, set };
    }
    default:
      return { error: `“${source}” is not a source: generated, mistakes or a curated set.` };
  }
}

/** The URL query for a session — the inverse of {@link parseSession}. */
export function sessionQuery(spec: SessionSpec): Record<string, string> {
  switch (spec.source) {
    case 'generated':
      return {
        source: 'generated',
        type: spec.type,
        difficulty: spec.difficulty,
        length: String(spec.length),
        ...(spec.seed === null ? {} : { seed: spec.seed }),
      };
    case 'mistakes':
      return { source: 'mistakes', type: spec.type, length: String(spec.length) };
    case 'curated':
      return { source: 'curated', set: spec.set };
    case 'problem':
      return { problem: spec.problem };
  }
}

/** A fresh session seed: 48 random bits, as 12 hex digits. */
export function newSeed(random: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 12; i++) out += Math.floor(random() * 16).toString(16);
  return out;
}

export const DRILL_TITLES: Readonly<Record<DrillChoice, string>> = {
  efficiency: 'Efficiency',
  waits: 'Waits',
  scoring: 'Scoring',
  defense: 'Defense',
  mixed: 'Mixed',
};

/** What each drill asks, as the problem's heading. */
export const DRILL_PROMPTS: Readonly<Record<DrillType, string>> = {
  efficiency: 'Which tile do you discard?',
  waits: 'What does this hand wait on?',
  scoring: 'What is this hand worth?',
  defense: 'Someone is in riichi. Pick your three safest tiles, safest first.',
};

export const DRILL_BLURBS: Readonly<Record<DrillType, string>> = {
  efficiency: 'Pick the discard that gets you ready fastest.',
  waits: 'Name every tile a ready hand wins on.',
  scoring: 'Count the yaku, han, fu and the payment.',
  defense: 'Find your safest tiles against a riichi.',
};
