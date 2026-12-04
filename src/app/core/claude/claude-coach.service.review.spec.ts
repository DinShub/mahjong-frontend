import { TestBed } from '@angular/core/testing';
import * as RealSdk from '@anthropic-ai/sdk';
import { ReadableStream } from 'node:stream/web';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { studyStats } from '@coach/study.js';

import { ANTHROPIC_SDK, ClaudeCoachService } from './claude-coach.service';
import type { AnthropicSdk } from './claude-coach.service';
import { ClaudeKeyService } from './claude-key.service';

/**
 * S07 regression review (docs/review/S07/regression.md). These run the **real** SDK
 * (`@anthropic-ai/sdk` 1.17: its `BetaMessageStream`, its SSE parser, its error classes) over a
 * fake `fetch` that answers with a scripted `text/event-stream` body. Nothing leaves the process.
 * The fake SDK in `claude.testkit.ts` throws errors from `finalMessage()` directly, so it cannot
 * show what the real stream throws for an SSE `error` event or a dropped connection, nor what the
 * final message holds after a server-side fallback.
 */

const KEY = 'sk-ant-review-0000';
const NONE = { efficiency: 0, waits: 0, scoring: 0, defense: 0 } as const;

interface SseEvent {
  event: string;
  data: unknown;
}

/**
 * A streamed response: each event is one chunk; then the body closes, errors, or never ends. Like a
 * real `fetch`, aborting the request's signal errors the body with an `AbortError`.
 */
function sseResponse(
  events: SseEvent[],
  end: 'close' | 'drop' | 'hang' = 'close',
  signal?: AbortSignal | null,
): Response {
  const encoder = new TextEncoder();
  const chunks = events.map((e) =>
    encoder.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`),
  );
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener('abort', () =>
        controller.error(new DOMException('This operation was aborted', 'AbortError')),
      );
    },
    pull(controller) {
      const chunk = chunks[i++];
      if (chunk !== undefined) {
        controller.enqueue(chunk);
        return;
      }
      if (end === 'close') controller.close();
      else if (end === 'drop') controller.error(new TypeError('network error'));
      else return new Promise<void>(() => undefined);
      return;
    },
  });
  // jsdom has no ReadableStream global: Node's web stream is what Node's Response reads.
  return new Response(body as never, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', 'request-id': 'req_review' },
  });
}

function messageStart(inputTokens = 3000): SseEvent {
  return {
    event: 'message_start',
    data: {
      type: 'message_start',
      message: {
        id: 'msg_review',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: inputTokens,
          output_tokens: 1,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
    },
  };
}

function textStart(index: number): SseEvent {
  return {
    event: 'content_block_start',
    data: {
      type: 'content_block_start',
      index,
      content_block: { type: 'text', text: '', citations: null },
    },
  };
}

function textDelta(index: number, text: string): SseEvent {
  return {
    event: 'content_block_delta',
    data: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
  };
}

function blockStop(index: number): SseEvent {
  return { event: 'content_block_stop', data: { type: 'content_block_stop', index } };
}

/** The boundary a server-side fallback puts in `content` (BetaFallbackBlock). */
function fallbackBlock(index: number): SseEvent[] {
  return [
    {
      event: 'content_block_start',
      data: {
        type: 'content_block_start',
        index,
        content_block: {
          type: 'fallback',
          from: { model: 'claude-opus-5-5' },
          to: { model: 'claude-fallback-review' },
          trigger: { type: 'refusal' },
        },
      },
    },
    blockStop(index),
  ];
}

function messageEnd(stopReason = 'end_turn', usage: Record<string, unknown> = {}): SseEvent[] {
  return [
    {
      event: 'message_delta',
      data: {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: 120, ...usage },
      },
    },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ];
}

/** The real SDK module, with every client it builds sending through `fetchImpl`. */
function realSdk(fetchImpl: (url: string, init: RequestInit) => Promise<Response>): AnthropicSdk {
  class Patched extends RealSdk.Anthropic {
    constructor(options: ConstructorParameters<typeof RealSdk.Anthropic>[0]) {
      super({ ...options, fetch: fetchImpl as never });
    }
  }
  return { ...RealSdk, Anthropic: Patched, default: Patched } as unknown as AnthropicSdk;
}

let requests: { url: string; signal: AbortSignal | null | undefined }[];

function setup(respond: (signal: AbortSignal | null | undefined) => Response): ClaudeCoachService {
  requests = [];
  const sdk = realSdk((url, init) => {
    requests.push({ url, signal: init.signal });
    return Promise.resolve(respond(init.signal));
  });
  TestBed.configureTestingModule({
    providers: [{ provide: ANTHROPIC_SDK, useValue: () => Promise.resolve(sdk) }],
  });
  TestBed.inject(ClaudeKeyService).set(KEY);
  return TestBed.inject(ClaudeCoachService);
}

describe('ClaudeCoachService over the real SDK stream (S07 regression review)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('guard: a plain streamed reply comes back whole, over the real SDK', async () => {
    const claude = setup(() =>
      sseResponse([
        messageStart(),
        textStart(0),
        textDelta(0, 'The 3m '),
        textDelta(0, 'is slower.'),
        blockStop(0),
        ...messageEnd(),
      ]),
    );
    const seen: string[] = [];
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], (s) => seen.push(s));
    expect(outcome).toEqual({ ok: true, text: 'The 3m is slower.', truncated: false });
    expect(seen).toEqual(['The 3m ', 'The 3m is slower.']);
    expect(requests[0]?.url).toContain('/v1/messages');
    expect(claude.usage()).toMatchObject({ requests: 1, input: 3000, output: 120 });
  });

  it('R1: an overloaded_error sent mid-stream (SSE `error` event) says "Claude is busy", not "a bug in the app"', async () => {
    // What the API sends when it is overloaded after the 200 and the first deltas have gone out.
    // core/streaming.mjs throws `new APIError(undefined, body, …, type)`: no status, so not an
    // InternalServerError, and describeFailure's catch-all calls it a 400-style bug report.
    const claude = setup(() =>
      sseResponse([
        messageStart(),
        textStart(0),
        textDelta(0, 'The 3m '),
        {
          event: 'error',
          data: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
        },
      ]),
    );
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.failure).toMatchObject({
      kind: 'busy',
      message: 'Claude is busy. Try again in a minute.',
    });
  });

  it('guard: a connection that drops mid-stream says "Can\'t reach Claude"', async () => {
    // Suspected in review (a TypeError mid-body wrapped as a plain AnthropicError → "unknown"); the
    // real SDK turns it into an APIConnectionError, so the §8.5 offline row holds.
    const claude = setup(() =>
      sseResponse([messageStart(), textStart(0), textDelta(0, 'The 3m ')], 'drop'),
    );
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.failure).toMatchObject({ kind: 'offline', message: "Can't reach Claude." });
  });

  // R2 was raised as "the declined model's partial text is glued to the fallback model's answer".
  // It is not a bug: on a mid-stream decline the API "keeps the partial, marks the boundary with the
  // block, and continues - only the partial's text blocks are passed to the fallback model as
  // continuation context" (claude-api reference, server-side fallbacks). The fallback model's text
  // carries on from the partial, so the reply is both, joined in order. These two guard that.
  it('guard (R2 rejected): after a mid-stream fallback, the reply is the partial and its continuation, in order', async () => {
    const claude = setup(() =>
      sseResponse([
        messageStart(),
        textStart(0),
        textDelta(0, 'The 3m keeps fewer '),
        blockStop(0),
        ...fallbackBlock(1),
        textStart(2),
        textDelta(2, 'tiles than the 9s.'),
        blockStop(2),
        ...messageEnd('end_turn', {
          iterations: [
            {
              type: 'message',
              input_tokens: 3000,
              output_tokens: 10,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
              model: 'claude-opus-5-5',
            },
            {
              type: 'fallback_message',
              input_tokens: 3000,
              output_tokens: 110,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
              model: 'claude-fallback-review',
            },
          ],
        }),
      ]),
    );
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    expect(outcome).toEqual({
      ok: true,
      text: 'The 3m keeps fewer tiles than the 9s.',
      truncated: false,
    });
  });

  it('guard (R2 rejected): a study summary continued by a fallback model is still read as a study plan', async () => {
    const plan = {
      summary: 'Waits are your weakest skill.',
      focus: [{ drillType: 'waits', source: 'generated', difficulty: 'easy', reason: 'Untried.' }],
    };
    const json = JSON.stringify(plan);
    const cut = json.indexOf('weakest');
    const claude = setup(() =>
      sseResponse([
        messageStart(),
        textStart(0),
        textDelta(0, json.slice(0, cut)),
        blockStop(0),
        ...fallbackBlock(1),
        textStart(2),
        textDelta(2, json.slice(cut)),
        blockStop(2),
        ...messageEnd(),
      ]),
    );
    const stats = studyStats({ attempts: [], decisions: [], due: { ...NONE } });
    const outcome = await claude.studySummary(stats);
    expect(outcome).toEqual({ ok: true, summary: plan });
  });

  it('guard: Stop on the real SDK comes back as aborted, and the request signal is aborted', async () => {
    const claude = setup((signal) =>
      sseResponse([messageStart(), textStart(0), textDelta(0, 'The 3m ')], 'hang', signal),
    );
    const controller = new AbortController();
    const seen: string[] = [];
    const pending = claude.converse(
      [{ role: 'user', content: 'x' }],
      (s) => {
        seen.push(s);
        controller.abort();
      },
      controller.signal,
    );
    const outcome = await pending;
    expect(seen).toEqual(['The 3m ']);
    expect(outcome).toMatchObject({ ok: false, failure: { kind: 'aborted' } });
    expect(requests[0]?.signal?.aborted).toBe(true);
  });

  it('R7: a request stopped after the API started answering still counts in the session usage', async () => {
    // The API bills the input of a request it has started answering (message_start carried
    // input_tokens: 3000). The usage line is the learner's view of what their key paid.
    const claude = setup((signal) =>
      sseResponse([messageStart(3000), textStart(0), textDelta(0, 'The 3m ')], 'hang', signal),
    );
    const controller = new AbortController();
    await claude.converse(
      [{ role: 'user', content: 'x' }],
      () => controller.abort(),
      controller.signal,
    );
    expect(claude.usage().requests).toBe(1);
    expect(claude.usage().input).toBe(3000);
  });
});
