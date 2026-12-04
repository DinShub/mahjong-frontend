import { z } from '@coach/zod.js';

import { DIFFICULTIES, DRILL_TYPES } from '@coach/drill.js';
import { studyStatsForPrompt } from '@coach/study.js';
import type { FocusItem, StudyStats } from '@coach/study.js';

/**
 * The Claude study summary (`SPEC.md` §8.4, A10): structured output that maps to real drill
 * presets, so a suggestion is a button, not prose.
 *
 * The JSON schema is the request's `output_config.format`; the zod schema checks the reply anyway,
 * because the app turns each item into a link and must never build one from a value it did not
 * expect. Item counts are not in the JSON schema (structured outputs do not take `minItems` above
 * 1 or `maxItems` everywhere): the prompt asks for one to three, and {@link normalizeSummary} keeps
 * at most three.
 */
export const STUDY_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    focus: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          drillType: { type: 'string', enum: [...DRILL_TYPES] },
          source: { type: 'string', enum: ['generated', 'mistakes'] },
          difficulty: { type: 'string', enum: [...DIFFICULTIES] },
          reason: { type: 'string' },
        },
        required: ['drillType', 'source', 'difficulty', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['summary', 'focus'],
  additionalProperties: false,
} as const;

const FocusSchema = z.object({
  drillType: z.enum(DRILL_TYPES),
  source: z.enum(['generated', 'mistakes']),
  difficulty: z.enum(DIFFICULTIES),
  // Trimmed before the length check: "  " is not a reason (S07 review R9).
  reason: z.string().trim().min(1),
});

const SummarySchema = z.object({
  summary: z.string().trim().min(1),
  focus: z.array(FocusSchema).min(1),
});

export interface StudySummary {
  summary: string;
  /** One to three. */
  focus: FocusItem[];
}

/** The most focus items a summary shows (§8.4). */
export const MAX_FOCUS = 3;

/**
 * Claude's reply as a summary the page can show, or `null` if it is not one.
 *
 * Three repairs, each to keep AC-P2's promise that every item starts a real session of its own: a
 * *My mistakes* item for a type with no card due — which would open an empty session — becomes a
 * generated one; an item that is then the same preset as an earlier one goes (S07 review R9); and
 * items past the third are dropped.
 */
export function normalizeSummary(text: string, stats: StudyStats): StudySummary | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const result = SummarySchema.safeParse(parsed);
  if (!result.success) return null;
  return { summary: result.data.summary, focus: repairFocus(result.data.focus, stats) };
}

/**
 * The focus repairs of {@link normalizeSummary}, against `stats`: also run on a summary kept from
 * earlier in the session, whose *My mistakes* cards may no longer be due.
 */
export function repairFocus(items: readonly FocusItem[], stats: StudyStats): FocusItem[] {
  const seen = new Set<string>();
  return items
    .map((item): FocusItem => ({
      ...item,
      source:
        item.source === 'mistakes' && stats.due[item.drillType] === 0 ? 'generated' : item.source,
    }))
    .filter((item) => {
      const preset = `${item.drillType}/${item.source}/${item.difficulty}`;
      if (seen.has(preset)) return false;
      seen.add(preset);
      return true;
    })
    .slice(0, MAX_FOCUS);
}

/** The study-summary request: the learner's numbers, then what to write. */
export function studySummaryTurn(stats: StudyStats): string {
  return [
    `<stats>\n${JSON.stringify(studyStatsForPrompt(stats), null, 1)}\n</stats>`,
    '<request>Write a study summary for this learner: two to four sentences on what the numbers show, then one to three drill presets to work on next, each with a one-sentence reason taken from the numbers. Use source "mistakes" only for a drill type with cards due. Pick the difficulty from their accuracy at that skill: easy below 50%, normal below 80%, hard above.</request>',
  ].join('\n\n');
}
