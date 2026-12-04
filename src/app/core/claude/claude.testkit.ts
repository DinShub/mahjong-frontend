import { APIError, APIUserAbortError } from '@anthropic-ai/sdk/core/error';
import type {
  BetaMessage,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';

import type { AnthropicSdk } from './claude-coach.service';

/**
 * A stand-in for `@anthropic-ai/sdk` in unit tests (TASKS M5.11). **Everything that passes against
 * it is MOCKED**: it proves what the app sends and how it reads a reply of the documented shape,
 * not that the API accepts the request. The real-key run (M5.12) is what checks that.
 *
 * Each `beta.messages.stream()` call is recorded and answered by the next scripted reply: text
 * deltas then a final message, or an error thrown from `finalMessage()` the way the SDK throws.
 */

export interface StreamCall {
  params: BetaMessageStreamParams;
  signal: AbortSignal | undefined;
}

export type ScriptedReply =
  | { deltas: string[]; final?: Partial<BetaMessage> }
  | { error: unknown }
  /** Never answers until the request is aborted, then throws as the SDK does. */
  | { hang: true };

export interface FakeSdk {
  module: AnthropicSdk;
  /** Every client built, with the options it was built with. */
  clients: { apiKey: unknown; dangerouslyAllowBrowser: unknown; maxRetries: unknown }[];
  streams: StreamCall[];
  retrieved: string[];
  /** Replies for `stream()`, used in order. */
  replies: ScriptedReply[];
  /** What `models.retrieve()` does: resolve, or throw this. */
  retrieveError: unknown;
}

export function message(text: string, overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 1000,
      output_tokens: 200,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    ...overrides,
  } as BetaMessage;
}

/** A real SDK error for `status`, built the way the SDK builds one from a response. */
export function apiError(
  status: number,
  type: string,
  messageText = 'test',
  headers: Record<string, string> = {},
  details?: Record<string, unknown>,
): APIError {
  return APIError.generate(
    status,
    {
      type: 'error',
      error: { type, message: messageText, ...(details ? { details } : {}) },
    },
    messageText,
    new Headers(headers),
  );
}

export function fakeSdk(): FakeSdk {
  const fake: FakeSdk = {
    module: null as unknown as AnthropicSdk,
    clients: [],
    streams: [],
    retrieved: [],
    replies: [],
    retrieveError: null,
  };

  class FakeStream {
    private readonly text: ((delta: string, snapshot: string) => void)[] = [];
    constructor(
      private readonly reply: ScriptedReply,
      private readonly signal: AbortSignal | undefined,
    ) {}

    on(event: string, listener: (delta: string, snapshot: string) => void): this {
      if (event === 'text') this.text.push(listener);
      return this;
    }

    async finalMessage(): Promise<BetaMessage> {
      await Promise.resolve();
      const reply = this.reply;
      if ('error' in reply) throw reply.error;
      if ('hang' in reply) {
        await new Promise<void>((resolve) => {
          if (this.signal?.aborted) resolve();
          this.signal?.addEventListener('abort', () => resolve());
        });
        throw new APIUserAbortError();
      }
      let snapshot = '';
      for (const delta of reply.deltas) {
        snapshot += delta;
        for (const listener of this.text) listener(delta, snapshot);
        await Promise.resolve();
      }
      return message(reply.deltas.join(''), reply.final);
    }
  }

  class FakeAnthropic {
    readonly models = {
      retrieve: async (id: string) => {
        fake.retrieved.push(id);
        await Promise.resolve();
        if (fake.retrieveError !== null) throw fake.retrieveError;
        return { id, type: 'model' };
      },
    };

    readonly beta = {
      messages: {
        stream: (params: BetaMessageStreamParams, options?: { signal?: AbortSignal }) => {
          fake.streams.push({ params, signal: options?.signal });
          const reply = fake.replies.shift() ?? { deltas: ['(no scripted reply)'] };
          return new FakeStream(reply, options?.signal);
        },
      },
    };

    constructor(options: {
      apiKey: unknown;
      dangerouslyAllowBrowser: unknown;
      maxRetries: unknown;
    }) {
      fake.clients.push({
        apiKey: options.apiKey,
        dangerouslyAllowBrowser: options.dangerouslyAllowBrowser,
        maxRetries: options.maxRetries,
      });
    }
  }

  fake.module = { Anthropic: FakeAnthropic, default: FakeAnthropic } as unknown as AnthropicSdk;
  return fake;
}
