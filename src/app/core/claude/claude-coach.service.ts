import { Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import type Anthropic from '@anthropic-ai/sdk';
import type * as AnthropicSdkModule from '@anthropic-ai/sdk';
import type {
  BetaMessage,
  BetaMessageParam,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';

import type { StudyStats } from '@coach/study.js';

import { SettingsService } from '@core/settings/settings.service';

import { NoKeyError, describeFailure, refusalFailure } from './claude-errors';
import type { ClaudeFailure } from './claude-errors';
import { ClaudeKeyService } from './claude-key.service';
import {
  NO_USAGE,
  SERVER_SIDE_FALLBACK_BETA,
  addUsage,
  claudeModel,
  estimateCost,
  isClaudeModel,
} from './claude-models';
import type { ClaudeModelId, TokenUsage } from './claude-models';
import { SYSTEM_PROMPT } from './prompt';
import { STUDY_SUMMARY_SCHEMA, normalizeSummary, studySummaryTurn } from './study-summary';
import type { StudySummary } from './study-summary';

/** The SDK module, as a dynamic import gives it. */
export type AnthropicSdk = typeof AnthropicSdkModule;

/**
 * How the SDK is loaded: lazily, so the home route's bundle never carries it (§9's budget), and
 * only once a learner with a key asks Claude something. Tests provide a fake module here (M5.11).
 */
export const ANTHROPIC_SDK = new InjectionToken<() => Promise<AnthropicSdk>>('ANTHROPIC_SDK', {
  providedIn: 'root',
  factory: () => () => import('@anthropic-ai/sdk'),
});

/** `max_tokens` (§8.2): generous, because length is set in the prompt, never by truncation. */
export const MAX_TOKENS = 16_000;

/** `output_config.effort` (§8.2): explicit, `medium` to start; tune with an eval later. */
export const EFFORT = 'medium' as const;

export interface SessionUsage extends TokenUsage {
  requests: number;
  /** Dollars, estimated from `claude-models.ts`. */
  cost: number;
}

const USAGE_KEY = 'mj.claude.usage';

function readUsage(): SessionUsage {
  const empty = { ...NO_USAGE, requests: 0, cost: 0 };
  try {
    const raw = globalThis.sessionStorage?.getItem(USAGE_KEY);
    if (raw == null) return empty;
    const parsed = JSON.parse(raw) as Partial<SessionUsage>;
    const n = (value: unknown): number =>
      typeof value === 'number' && Number.isFinite(value) ? value : 0;
    return {
      input: n(parsed.input),
      output: n(parsed.output),
      cacheWrite: n(parsed.cacheWrite),
      cacheRead: n(parsed.cacheRead),
      requests: n(parsed.requests),
      cost: n(parsed.cost),
    };
  } catch {
    return empty;
  }
}

/**
 * Every attempt a request made, summed. With server-side fallbacks, top-level `usage` covers only
 * the attempt that produced the message; `usage.iterations` lists each one.
 */
export function usageOf(message: Pick<BetaMessage, 'usage'>): TokenUsage {
  const iterations = (message.usage.iterations ?? []).filter(
    (entry) => entry.type === 'message' || entry.type === 'fallback_message',
  );
  const parts =
    iterations.length > 0
      ? iterations.map((entry) => ({
          input: entry.input_tokens,
          output: entry.output_tokens,
          cacheWrite: entry.cache_creation_input_tokens,
          cacheRead: entry.cache_read_input_tokens,
        }))
      : [
          {
            input: message.usage.input_tokens,
            output: message.usage.output_tokens,
            cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
            cacheRead: message.usage.cache_read_input_tokens ?? 0,
          },
        ];
  return parts.reduce(addUsage, NO_USAGE);
}

/**
 * What a request cost, estimated: each attempt at the rates of the model that ran it, since a
 * fallback attempt bills at the fallback model's rates. A model this table does not price (a
 * fallback target outside {@link CLAUDE_MODELS}) is estimated at the requested model's.
 */
export function costOf(requested: ClaudeModelId, message: Pick<BetaMessage, 'usage'>): number {
  const iterations = (message.usage.iterations ?? []).filter(
    (entry) => entry.type === 'message' || entry.type === 'fallback_message',
  );
  if (iterations.length === 0) return estimateCost(requested, usageOf(message));
  return iterations.reduce(
    (sum, entry) =>
      sum +
      estimateCost(isClaudeModel(entry.model) ? entry.model : requested, {
        input: entry.input_tokens,
        output: entry.output_tokens,
        cacheWrite: entry.cache_creation_input_tokens,
        cacheRead: entry.cache_read_input_tokens,
      }),
    0,
  );
}

/** The text of a reply: every text block, in order. What a conversation echoes back. */
export function replyText(message: Pick<BetaMessage, 'content'>): string {
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
}

export type StreamOutcome =
  { ok: true; text: string; truncated: boolean } | { ok: false; failure: ClaudeFailure };

export type SummaryOutcome =
  { ok: true; summary: StudySummary } | { ok: false; failure: ClaudeFailure };

/**
 * Claude, from the browser, with the learner's own key (`SPEC.md` §8, A5, A10, A18, A19).
 *
 * The three call sites — *Explain*, *Ask the coach* and the study summary — all go through here, and
 * nothing else in the app talks to Claude. Claude is a leaf (§5.1): every caller already shows the
 * engine's verdict and its template, and a failure here takes nothing away from them.
 *
 * - **The client** is the official SDK with `dangerouslyAllowBrowser: true`. That flag exists for
 *   exactly this case — a user's own key in their own browser — and is acceptable only because no
 *   key of ours ships in the bundle (§8.2).
 * - **Every request** reads the model from Settings, streams, sets `max_tokens` and an explicit
 *   effort, sends the static system prompt with a cache breakpoint, and — on the models that have
 *   them — asks for server-side refusal fallbacks (§8.2; what M5.3 found is in `SPEC.md` §4.8).
 * - **Refusals** are checked on `stop_reason` before any reply is used (§8.2, §8.5).
 * - **Usage** is added up for the session, with an estimated cost, for Settings to show (§8.1).
 */
@Injectable({ providedIn: 'root' })
export class ClaudeCoachService {
  private readonly keys = inject(ClaudeKeyService);
  private readonly settings = inject(SettingsService);
  private readonly loadSdk = inject(ANTHROPIC_SDK);

  private cached: { key: string; client: Anthropic } | null = null;
  private readonly _usage = signal<SessionUsage>(readUsage());
  private readonly _lastSummary = signal<StudySummary | null>(null);

  /** Whether Claude can be asked at all: a key is set. Without one, no Claude button is shown. */
  readonly available = computed(() => this.keys.hasKey());
  readonly usage = this._usage.asReadonly();
  /**
   * The last study summary this page was given. Progress shows it again on a return visit, so a
   * paid-for answer is not thrown away by *Start drill* and Back (S07 review C9). In memory only.
   */
  readonly lastSummary = this._lastSummary.asReadonly();

  /**
   * **[M6.2]** Drop the kept study summary: after a reset or an import it was written from numbers
   * this browser no longer has.
   */
  forgetSummary(): void {
    this._lastSummary.set(null);
  }

  /** The model the next request will use. */
  model(): ClaudeModelId {
    return this.settings.claudeModel();
  }

  /**
   * *Test key* (§8.1): one minimal request — the selected model's entry in the Models API, which
   * bills no tokens — and the §8.5 message if it fails. `null` means the key works for the model.
   */
  async testKey(): Promise<ClaudeFailure | null> {
    const model = this.model();
    try {
      const client = await this.client();
      await client.models.retrieve(model);
      return null;
    } catch (error) {
      return describeFailure(error, model);
    }
  }

  /**
   * Send a conversation and stream the reply. `onText` gets the reply so far after every delta.
   * A refusal is a failure, and whatever had streamed before it is not a reply.
   */
  async converse(
    messages: BetaMessageParam[],
    onText: (soFar: string) => void,
    signal?: AbortSignal,
  ): Promise<StreamOutcome> {
    const model = this.model();
    try {
      let soFar = '';
      const final = await this.run(model, messages, null, signal, (delta) => {
        soFar += delta;
        onText(soFar);
      });
      if (final.stop_reason === 'refusal') return { ok: false, failure: refusalFailure() };
      return { ok: true, text: replyText(final), truncated: final.stop_reason === 'max_tokens' };
    } catch (error) {
      return { ok: false, failure: describeFailure(error, model) };
    }
  }

  /** The study summary (§8.4): structured output, checked, mapped to presets. */
  async studySummary(stats: StudyStats, signal?: AbortSignal): Promise<SummaryOutcome> {
    const model = this.model();
    try {
      const final = await this.run(
        model,
        [{ role: 'user', content: studySummaryTurn(stats) }],
        { type: 'json_schema', schema: STUDY_SUMMARY_SCHEMA },
        signal,
      );
      if (final.stop_reason === 'refusal') return { ok: false, failure: refusalFailure() };
      const summary = normalizeSummary(replyText(final), stats);
      if (summary === null) {
        return {
          ok: false,
          failure: {
            kind: 'unknown',
            message: "Claude's answer was not a study plan the app could use.",
            settingsLink: false,
            detail: `stop_reason ${String(final.stop_reason)}`,
          },
        };
      }
      this._lastSummary.set(summary);
      return { ok: true, summary };
    } catch (error) {
      return { ok: false, failure: describeFailure(error, model) };
    }
  }

  /** The request every call site makes, streamed, with its usage counted. */
  private async run(
    model: ClaudeModelId,
    messages: BetaMessageParam[],
    format: { type: 'json_schema'; schema: Record<string, unknown> } | null,
    signal: AbortSignal | undefined,
    onDelta?: (delta: string) => void,
  ): Promise<BetaMessage> {
    const client = await this.client();
    const params: BetaMessageStreamParams = {
      model,
      max_tokens: MAX_TOKENS,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages,
      output_config: format === null ? { effort: EFFORT } : { effort: EFFORT, format },
      ...(claudeModel(model).fallbacks
        ? { betas: [SERVER_SIDE_FALLBACK_BETA], fallbacks: 'default' as const }
        : {}),
    };
    const stream = client.beta.messages.stream(params, { signal });
    if (onDelta !== undefined) stream.on('text', (delta) => onDelta(delta));
    let final: BetaMessage;
    try {
      final = await stream.finalMessage();
    } catch (error) {
      // A request the API had started answering is billed even when it does not finish: Stop, a
      // new subject, leaving the screen, an error mid-stream (S07 review R7). `message_start` put
      // its usage in the snapshot, so count that much; the output is a floor (the last delta's).
      const partial = stream.currentMessage;
      if (partial !== undefined) this.count(model, partial);
      throw error;
    }
    this.count(model, final);
    return final;
  }

  private count(model: ClaudeModelId, message: BetaMessage): void {
    const used = usageOf(message);
    const next: SessionUsage = {
      ...addUsage(this._usage(), used),
      requests: this._usage().requests + 1,
      cost: this._usage().cost + costOf(model, message),
    };
    this._usage.set(next);
    try {
      globalThis.sessionStorage?.setItem(USAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage off: the line counts this page's requests only.
    }
  }

  /** One client per key; a new key (or a forgotten one) never reuses the old client. */
  private async client(): Promise<Anthropic> {
    const key = this.keys.key();
    if (key === null) throw new NoKeyError();
    if (this.cached?.key === key) return this.cached.client;
    const sdk = await this.loadSdk();
    const client = new sdk.Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
    this.cached = { key, client };
    return client;
  }
}
