import {
  APIConnectionTimeoutError,
  APIError,
  OverloadedError,
  ServiceUnavailableError,
} from '@anthropic-ai/sdk/core/error';
import type { ErrorType } from '@anthropic-ai/sdk/resources/shared';
import { describe, expect, it } from 'vitest';

import { describeFailure } from './claude-errors';
import { apiError } from './claude.testkit';

/**
 * S07 regression review (docs/review/S07/regression.md): `describeFailure` against SDK errors the
 * S07 spec does not build — the ones a stream throws after its `200`, and a few status classes.
 */

const MODEL = 'claude-opus-5-5' as const;

/** Exactly what `core/streaming.mjs` throws for an SSE `event: error` (SDK 1.17, line 54). */
function sseError(type: ErrorType, message: string): APIError {
  const body = { type: 'error', error: { type, message } };
  return new APIError(undefined, body, undefined, new Headers({ 'request-id': 'req_sse' }), type);
}

describe('describeFailure, S07 regression review', () => {
  it('R1: an overloaded_error delivered as an SSE `error` event is "Claude is busy", not an app bug', () => {
    const failure = describeFailure(sseError('overloaded_error', 'Overloaded'), MODEL);
    expect(failure).toMatchObject({
      kind: 'busy',
      message: 'Claude is busy. Try again in a minute.',
    });
  });

  it('R1: an api_error (an internal server error) delivered mid-stream is "Claude is busy" too', () => {
    const failure = describeFailure(sseError('api_error', 'Internal server error'), MODEL);
    expect(failure.kind).toBe('busy');
  });

  it('R1: a 408 request timeout (retried by the SDK, then thrown) is not reported as a bug in the app', () => {
    const failure = describeFailure(apiError(408, 'timeout_error', 'Request timed out'), MODEL);
    expect(failure.message).not.toMatch(/bug in the app/);
  });

  it('guard: a client-side timeout (APIConnectionTimeoutError) is the offline row', () => {
    expect(describeFailure(new APIConnectionTimeoutError(), MODEL)).toMatchObject({
      kind: 'offline',
      message: "Can't reach Claude.",
    });
  });

  it('guard: 503 and 529 by status are InternalServerError subclasses, so busy', () => {
    const e503 = apiError(503, 'api_error');
    const e529 = apiError(529, 'overloaded_error');
    expect(e503).toBeInstanceOf(ServiceUnavailableError);
    expect(e529).toBeInstanceOf(OverloadedError);
    expect(describeFailure(e503, MODEL).kind).toBe('busy');
    expect(describeFailure(e529, MODEL).kind).toBe('busy');
  });
});
