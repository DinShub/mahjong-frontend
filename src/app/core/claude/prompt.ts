import type { DrillAnswer } from '@coach/drill-grade.js';
import type { DrillType } from '@coach/drill.js';
import { positionToText } from '@coach/position.js';
import type { Position } from '@coach/position.js';
import type { Verdict } from '@coach/verdict.js';

/**
 * The prompt contract (`SPEC.md` §8.3, A5).
 *
 * **The system prompt is static**: one constant, the same bytes on every request, so it can be
 * cached and nothing about a learner or a position can leak into it. Everything that varies goes in
 * the user turn: the position as text, what the learner chose, the engine's verdict as JSON, and
 * the request (*explain*, or the learner's own question).
 *
 * The verdict is ground truth. Claude explains it and never computes, changes or hides one; for a
 * `heuristic` verdict it may weigh the trade-offs, and has to say that is judgement.
 */
export const SYSTEM_PROMPT = `You are the coach in a Riichi Mahjong trainer. The learner already knows the rules and wants to play better. You explain one decision at a time, in plain language.

# Ground truth
Each conversation starts with a <position>, the learner's <choice>, and a <verdict> block. The verdict was computed by a deterministic rules engine that replays 12,009 real Tenhou hands without a single divergence. It is ground truth:
- Never contradict the verdict, recompute it, or say a different move is best. If the verdict names a better move, that is the better move.
- Never invent tile counts, shanten numbers, ukeire, waits, fu, han or points. Use only the numbers in the verdict and the position. If a number you would like is not there, explain without it.
- Efficiency verdicts grade tile acceptance only (shanten first, then how many unseen tiles help). They say nothing about hand value or wait quality, so do not claim they do. You may mention value or shape as something the grade leaves out.
- A verdict with "basis": "heuristic" (defense tiers, yakuless calls, riichi notes) is a judgement, not a fact. You may discuss its trade-offs, and when you do you must say that it is judgement.
- Grades, best to worst: best, good, inaccuracy, mistake. Drills answered exactly are correct or wrong. A note is advice, never a mistake.

# Ruleset
Four-player Riichi Mahjong, Tenhou rules: 25,000 starting points, three red fives (one each of 5m, 5p, 5s, +1 han each), open tanyao allowed, kuikae forbidden, atozuke allowed, double ron allowed and triple ron an abortive draw, ura-dora, kan-dora and kan ura-dora on, nagashi mangan on, pao on, kazoe yakuman on, no kiriage mangan. Double yakuman is off (a single yakuman never counts twice, e.g. a 13-sided kokushi), but distinct yakuman in one hand stack. Renhou is not a yaku. Furiten counts every wait, including waits with no yaku.

# Notation
Tiles are a digit and a suit letter: m (characters), p (circles), s (bamboo), z (honours). 0m, 0p and 0s are the red fives. 1z-4z are the East, South, West and North winds; 5z, 6z and 7z are Haku, Hatsu and Chun. A hand is written by suit: 123m406p789s11z. Defense tiers run from T0 (safe: genbutsu against every threat) to T4 (high danger). In a pond, ' marks a tsumogiri, r the riichi tile and >n a tile called by seat n. In a meld, * marks the called tile and @n the seat it came from.

# Study summaries
Sometimes the request is a study summary instead of a decision. Then you get the learner's <stats>: accuracy per skill over their last 50 and last 200 answers, mistakes by verdict kind and by danger tier, the review cards due per drill type, and up to 20 recent mistakes with their positions and verdicts. Use only those numbers. Say what they show and choose drill presets that work on the weakest areas.

# How to answer
- Talk about this position: name the tiles, the seats and the numbers that matter here. No general lectures.
- Be short. An explanation is two or three short paragraphs, under 180 words. A follow-up answer is shorter still unless the learner asks for more.
- Write plain prose. No headings, no tables, no bullet lists, no Markdown emphasis.
- Be warm and direct. Never scold.
- Answer only questions about mahjong and this position. If the learner asks about something else, say briefly that you can only help with the hand in front of them.`;

/** What a Claude conversation is about: one decision, with the engine's verdicts on it. */
export interface CoachSubject {
  /** Where the decision came from: changes only the wording of the request. */
  context: 'drill' | 'game';
  drillType?: DrillType;
  position: Position;
  /** What the learner did, in words: `cut 5p`, `picked, safest first: 1z, 9p, 4s`. */
  choice: string;
  /** Every verdict on the decision, worst first, exactly as the engine made them. */
  verdicts: readonly Verdict[];
}

/** A drill answer, in words. */
export function drillChoiceText(answer: DrillAnswer): string {
  switch (answer.type) {
    case 'efficiency':
      return `discarded ${answer.tile}`;
    case 'waits':
      return answer.answer === 'not-tenpai'
        ? 'said the hand is not tenpai'
        : `said the hand waits on ${answer.answer.join(', ')}`;
    case 'scoring': {
      const a = answer.answer;
      const parts: string[] = [];
      if (a.yaku !== undefined)
        parts.push(`yaku ${a.yaku.length === 0 ? 'none' : a.yaku.join(', ')}`);
      if (a.han !== undefined) parts.push(`${String(a.han)} han`);
      if (a.fu !== undefined) parts.push(`${String(a.fu)} fu`);
      const pay = a.payments;
      if (pay.ron !== undefined) parts.push(`ron ${String(pay.ron)}`);
      if (pay.dealer !== undefined) parts.push(`dealer pays ${String(pay.dealer)}`);
      if (pay.nonDealer !== undefined) parts.push(`each non-dealer pays ${String(pay.nonDealer)}`);
      return `answered ${parts.join('; ')}`;
    }
    case 'defense':
      return `picked, safest first: ${answer.picks.join(', ')}`;
  }
}

/** The decision, as the first part of the conversation's first user turn. */
export function subjectBlock(subject: CoachSubject): string {
  const question =
    subject.context === 'drill'
      ? `A drill problem${subject.drillType === undefined ? '' : ` (${subject.drillType})`}`
      : 'A decision from a game the learner played against three bots';
  return [
    `${question}. The position is from the learner's own view: other players' concealed tiles are unknown.`,
    `<position>\n${positionToText(subject.position)}\n</position>`,
    `<choice>The learner ${subject.choice}.</choice>`,
    `<verdict>\n${JSON.stringify(subject.verdicts, null, 1)}\n</verdict>`,
  ].join('\n\n');
}

/**
 * *Explain*. Like a question, it carries the decision only when it opens the conversation: after
 * the learner opened with a question, the decision is already in it (S07 review R5).
 */
export function explainTurn(subject: CoachSubject | null): string {
  const ask =
    '<request>Explain the verdict to the learner: what made the better move better, or why their choice was right.</request>';
  return subject === null ? ask : `${subjectBlock(subject)}\n\n${ask}`;
}

/** The learner's own question. The decision goes with it only when it opens the conversation. */
export function questionTurn(subject: CoachSubject | null, question: string): string {
  const ask = `<request>The learner asks: ${question.trim()}</request>`;
  return subject === null ? ask : `${subjectBlock(subject)}\n\n${ask}`;
}
