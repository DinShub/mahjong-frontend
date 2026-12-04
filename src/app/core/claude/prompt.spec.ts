import { describe, expect, it } from 'vitest';

import { analyzeEfficiency, gradeEfficiency } from '@coach/efficiency.js';
import { positionToText } from '@coach/position.js';
import { position, viewOf } from '@coach/testkit.js';

import { SYSTEM_PROMPT, drillChoiceText, explainTurn, questionTurn, subjectBlock } from './prompt';
import type { CoachSubject } from './prompt';

/**
 * M5.4: the prompt. The system prompt is one static string — so it caches, and so nothing about a
 * learner is in it — and the decision goes in the first user turn, verdict as ground truth.
 */

const spec = { hand: '34m46p89s11122z55z', drawn: '5z' as const };
const pos = position(spec);
const verdict = gradeEfficiency(analyzeEfficiency(viewOf(spec)), '3m');

const subject: CoachSubject = {
  context: 'drill',
  drillType: 'efficiency',
  position: pos,
  choice: drillChoiceText({ type: 'efficiency', tile: '3m' }),
  verdicts: [verdict],
};

describe('SYSTEM_PROMPT', () => {
  it('is static: one string with nothing from a position or a learner in it', () => {
    expect(typeof SYSTEM_PROMPT).toBe('string');
    expect(SYSTEM_PROMPT).not.toContain(pos.hand);
    expect(SYSTEM_PROMPT).not.toMatch(/\$\{/);
  });

  it('makes the verdict ground truth and fixes the ruleset (§8.3, docs/01)', () => {
    expect(SYSTEM_PROMPT).toMatch(/ground truth/i);
    expect(SYSTEM_PROMPT).toMatch(/never contradict/i);
    expect(SYSTEM_PROMPT).toMatch(/open tanyao allowed/i);
    expect(SYSTEM_PROMPT).toMatch(/red five/i);
    expect(SYSTEM_PROMPT).toMatch(/atozuke/i);
    expect(SYSTEM_PROMPT).toMatch(/180 words/);
  });
});

describe('the first user turn', () => {
  it('carries the position, the choice and the verdict JSON, in tags', () => {
    const turn = explainTurn(subject);
    expect(turn).toContain(`<position>\n${positionToText(pos)}\n</position>`);
    expect(turn).toContain('<choice>The learner discarded 3m.</choice>');
    expect(turn).toContain(JSON.stringify([verdict], null, 1));
    expect(turn).toMatch(/<request>Explain the verdict/);
    expect(turn).toMatch(/^A drill problem \(efficiency\)\./);
  });

  it('a question that opens the conversation brings the decision with it; a follow-up does not', () => {
    const opening = questionTurn(subject, '  Why not the 9s?  ');
    expect(opening.startsWith(subjectBlock(subject))).toBe(true);
    expect(opening).toContain('<request>The learner asks: Why not the 9s?</request>');

    const followUp = questionTurn(null, 'And the 8s?');
    expect(followUp).toBe('<request>The learner asks: And the 8s?</request>');
    expect(followUp).not.toContain('<position>');
  });

  it('frames a game decision as one from a game against bots', () => {
    expect(subjectBlock({ ...subject, context: 'game', choice: 'chose: cut 3m' })).toMatch(
      /^A decision from a game/,
    );
  });
});

describe('drillChoiceText', () => {
  it('puts each drill answer into words', () => {
    expect(drillChoiceText({ type: 'efficiency', tile: '5p' })).toBe('discarded 5p');
    expect(drillChoiceText({ type: 'waits', answer: 'not-tenpai' })).toBe(
      'said the hand is not tenpai',
    );
    expect(drillChoiceText({ type: 'waits', answer: ['3m', '6m'] })).toBe(
      'said the hand waits on 3m, 6m',
    );
    expect(drillChoiceText({ type: 'defense', picks: ['1z', '9p', '4s'] })).toBe(
      'picked, safest first: 1z, 9p, 4s',
    );
    expect(
      drillChoiceText({
        type: 'scoring',
        answer: {
          yaku: ['riichi', 'menzen_tsumo'],
          han: 2,
          fu: 30,
          payments: { dealer: 1000, nonDealer: 500 },
        },
      }),
    ).toBe(
      'answered yaku riichi, menzen_tsumo; 2 han; 30 fu; dealer pays 1000; each non-dealer pays 500',
    );
  });
});
