/**
 * The Claude models the coach can use, and what each costs (`SPEC.md` §8.1, A19).
 *
 * **This is the only file that names a model.** A19: "No model ID is hard-coded outside
 * `claude-models.ts`" — `claude-models.spec.ts` scans the source tree to keep it that way. The
 * model is one setting (`Settings.claudeModel`), read on every call, so a learner who picks a
 * cheaper one pays less from their next request.
 *
 * Prices are US dollars per million tokens, Anthropic's first-party rates as of 2026-11. They feed
 * the settings page's usage line, which says *estimate*: the API's bill is the truth.
 */

export const CLAUDE_MODEL_IDS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
] as const;
export type ClaudeModelId = (typeof CLAUDE_MODEL_IDS)[number];

/** `SPEC.md` A19: Opus by default, since the learner pays and asked for the coach. */
export const DEFAULT_CLAUDE_MODEL: ClaudeModelId = 'claude-opus-5-5';

/** Dollars per million tokens. */
export interface ModelPrices {
  input: number;
  output: number;
  /** Writing a prompt-cache entry (five-minute TTL): 1.25 × input. */
  cacheWrite: number;
  /** Reading one: 0.05 × input on Opus 5.5 and Sonnet 5.5, 0.1 × on Haiku 5.5. */
  cacheRead: number;
}

export interface ClaudeModel {
  id: ClaudeModelId;
  /** The picker's name. */
  label: string;
  /** One line under the name: what the choice trades. */
  blurb: string;
  prices: ModelPrices;
  /**
   * Whether a request asks for server-side refusal fallbacks (`SPEC.md` §8.2). Opus 5.5 and
   * Sonnet 5.5 take `fallbacks: "default"`. Haiku 5.5 has no server-side fallback: `"default"`
   * does nothing there and a list of models is a 400, so the app does not send it.
   */
  fallbacks: boolean;
}

function prices(input: number, output: number, cacheReadShare: number): ModelPrices {
  return { input, output, cacheWrite: input * 1.25, cacheRead: input * cacheReadShare };
}

export const CLAUDE_MODELS: readonly ClaudeModel[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    blurb: 'The most careful explanations. The default.',
    prices: prices(4, 20, 0.05),
    fallbacks: true,
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    blurb: 'Quicker, and half the price of Opus.',
    prices: prices(2, 10, 0.05),
    fallbacks: true,
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    blurb: 'The fastest and cheapest; shorter on nuance.',
    // Prompts up to 100K tokens; the coach's are a few thousand, never near the second rate card.
    prices: prices(0.1, 0.5, 0.1),
    fallbacks: false,
  },
];

/** The beta header that turns on server-side refusal fallbacks, `fallbacks: "default"` form. */
export const SERVER_SIDE_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export function isClaudeModel(value: unknown): value is ClaudeModelId {
  return typeof value === 'string' && (CLAUDE_MODEL_IDS as readonly string[]).includes(value);
}

export function claudeModel(id: ClaudeModelId): ClaudeModel {
  return CLAUDE_MODELS.find((model) => model.id === id) ?? CLAUDE_MODELS[0]!;
}

/** Tokens one request used, as the API reports them. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export const NO_USAGE: TokenUsage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheRead: a.cacheRead + b.cacheRead,
  };
}

/** What `usage` cost on `model`, in dollars: an estimate from the table above. */
export function estimateCost(model: ClaudeModelId, usage: TokenUsage): number {
  const p = claudeModel(model).prices;
  return (
    (usage.input * p.input +
      usage.output * p.output +
      usage.cacheWrite * p.cacheWrite +
      usage.cacheRead * p.cacheRead) /
    1_000_000
  );
}
