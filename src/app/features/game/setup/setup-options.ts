/**
 * The choices a new game is set up with (M4.1, `SPEC.md` §7.3), in words — shared by the setup
 * screen, Settings' default coach mode, Games and Review, so a length or a mode is called the same
 * thing everywhere.
 */

import type { ParamMap } from '@angular/router';

import type { BotLevel, GameLength } from '@contracts/actions';

import type { CoachMode } from '@core/storage/schema';

import type { GameSetup } from '../play.service';

export interface Choice<T> {
  value: T;
  label: string;
  note: string;
}

export const LENGTHS: readonly Choice<GameLength>[] = [
  { value: 'one-hand', label: 'One hand', note: 'A single hand, then the standings.' },
  { value: 'tonpuusen', label: 'East only', note: 'Four hands or more: the East round.' },
  { value: 'hanchan', label: 'East + South', note: 'A full game, eight hands or more.' },
];

export const LEVELS: readonly Choice<BotLevel>[] = [
  { value: 'easy', label: 'Easy', note: 'Bots that make beginner mistakes.' },
  { value: 'normal', label: 'Normal', note: 'Solid, sensible bots.' },
  { value: 'hard', label: 'Hard', note: 'Bots that read danger and fold when they should.' },
];

export const COACH_MODES: readonly Choice<CoachMode>[] = [
  {
    value: 'silent',
    label: 'Silent',
    note: 'Nothing during play. Every move is graded for review.',
  },
  {
    value: 'hint-on-request',
    label: 'Hint on request',
    note: 'A Hint button on your turn shows the move the coach would make.',
  },
  {
    value: 'flag-live',
    label: 'Flag every mistake',
    note: 'The coach speaks up right after a slip; you can take it back.',
  },
];

export const LENGTH_WORDS: Readonly<Record<GameLength, string>> = {
  'one-hand': 'One hand',
  tonpuusen: 'East only',
  hanchan: 'East + South',
};

/** The address that starts a game with this setup (`GameComponent` reads it: `setupFromQuery`). */
export function setupQuery(setup: GameSetup): Record<string, string> {
  return {
    new: '1',
    length: setup.length,
    level: setup.botLevel,
    coach: setup.coachMode,
    fast: setup.fastBots ? '1' : '0',
  };
}

/**
 * **[M4.1]** A new game's setup, from the address the setup screen builds:
 * `/play?new=1&length=one-hand&level=hard&coach=flag-live&fast=1`. Anything missing or unknown is
 * left to Settings.
 */
export function setupFromQuery(query: ParamMap): Partial<GameSetup> {
  const setup: Partial<GameSetup> = {};
  const length = query.get('length');
  if (length === 'one-hand' || length === 'tonpuusen' || length === 'hanchan')
    setup.length = length;
  const level = query.get('level');
  if (level === 'easy' || level === 'normal' || level === 'hard') setup.botLevel = level;
  const coach = query.get('coach');
  if (coach === 'silent' || coach === 'hint-on-request' || coach === 'flag-live') {
    setup.coachMode = coach;
  }
  const fast = query.get('fast');
  if (fast === '1' || fast === '0') setup.fastBots = fast === '1';
  return setup;
}
