import { APIConnectionError, APIUserAbortError } from '@anthropic-ai/sdk/core/error';
import { describe, expect, it } from 'vitest';

import { NoKeyError, describeFailure, refusalFailure, retryAfterSeconds } from './claude-errors';
import { apiError } from './claude.testkit';

/**
 * §8.5's failure table, row by row (M5.11). The errors are the SDK's own classes, built with
 * `APIError.generate` from a status and body the way the SDK builds them from a response: MOCKED in
 * that no request was made, but not a hand-rolled shape.
 */

const OPUS = 'claude-opus-5-5';

describe('describeFailure (§8.5)', () => {
  it('401: the key is rejected, with a link to Settings, no retry', () => {
    const failure = describeFailure(apiError(401, 'authentication_error'), OPUS);
    expect(failure).toMatchObject({ kind: 'auth', settingsLink: true });
    expect(failure.message).toMatch(/rejected this key/i);
  });

  it('403 and 404: this key cannot use the model; another model is suggested', () => {
    for (const [status, type] of [
      [403, 'permission_error'],
      [404, 'not_found_error'],
    ] as const) {
      const failure = describeFailure(apiError(status, type), OPUS);
      expect(failure.kind).toBe('permission');
      expect(failure.settingsLink).toBe(true);
      expect(failure.message).toMatch(/Opus 5\.5/);
      expect(failure.message).toMatch(/Claude Sonnet 5\.5 or Claude Haiku 5\.5/);
    }
  });

  it('429 with retry-after: rate limited, try again in N s', () => {
    const failure = describeFailure(
      apiError(429, 'rate_limit_error', 'slow down', { 'retry-after': '12' }),
      OPUS,
    );
    expect(failure).toMatchObject({ kind: 'rate-limit', retryAfter: 12, settingsLink: false });
    expect(failure.message).toMatch(/12 s/);
  });

  it('429 for a spend cap: the monthly limit, not a wait', () => {
    const capped = describeFailure(
      apiError(
        429,
        'rate_limit_error',
        'limit',
        { 'retry-after': '30' },
        {
          error_code: 'enforced_spend_limit_reached',
        },
      ),
      OPUS,
    );
    expect(capped.kind).toBe('spend-cap');
    expect(capped.message).toMatch(/spending limit/i);
    // With no retry-after at all, waiting will not help either.
    expect(describeFailure(apiError(429, 'rate_limit_error'), OPUS).kind).toBe('spend-cap');
  });

  it('500 and 529: Claude is busy', () => {
    expect(describeFailure(apiError(500, 'api_error'), OPUS).kind).toBe('busy');
    const overloaded = describeFailure(apiError(529, 'overloaded_error'), OPUS);
    expect(overloaded.kind).toBe('busy');
    expect(overloaded.message).toMatch(/busy/i);
  });

  it('no connection: cannot reach Claude', () => {
    const failure = describeFailure(new APIConnectionError({ message: 'fetch failed' }), OPUS);
    expect(failure.kind).toBe('offline');
    expect(failure.message).toMatch(/reach Claude/i);
  });

  it('400: something went wrong building the request, with a copyable detail', () => {
    const failure = describeFailure(
      apiError(400, 'invalid_request_error', 'max_tokens: too large', { 'request-id': 'req_1' }),
      OPUS,
    );
    expect(failure.kind).toBe('bad-request');
    expect(failure.message).toMatch(/building the request/i);
    expect(failure.detail).toContain('HTTP 400');
    expect(failure.detail).toContain('invalid_request_error');
    expect(failure.detail).toContain('max_tokens: too large');
    expect(failure.detail).toContain('req_1');
  });

  it('a refusal (HTTP 200, stop_reason refusal) has its own sentence', () => {
    expect(refusalFailure()).toMatchObject({ kind: 'refusal', settingsLink: false });
    expect(refusalFailure().message).toMatch(/declined/i);
  });

  it('a stop by the learner is an abort, which the UI does not show as an error', () => {
    expect(describeFailure(new APIUserAbortError(), OPUS).kind).toBe('aborted');
    const domAbort = new DOMException('The operation was aborted.', 'AbortError');
    expect(describeFailure(domAbort, OPUS).kind).toBe('aborted');
  });

  it('no key set: sends the learner to Settings', () => {
    expect(describeFailure(new NoKeyError(), OPUS)).toMatchObject({
      kind: 'auth',
      settingsLink: true,
    });
  });

  it('anything else is a plain failure, and never echoes a key it might carry', () => {
    const failure = describeFailure(new Error('x-api-key sk-ant-secret'), OPUS);
    expect(failure.kind).toBe('unknown');
    expect(JSON.stringify(failure)).not.toContain('sk-ant-secret');
  });
});

describe('retryAfterSeconds', () => {
  it('reads seconds, an HTTP date, or nothing', () => {
    expect(retryAfterSeconds(new Headers({ 'retry-after': '3.2' }))).toBe(4);
    const now = Date.parse('2026-12-04T10:00:00Z');
    expect(
      retryAfterSeconds(new Headers({ 'retry-after': 'Fri, 04 Dec 2026 10:00:20 GMT' }), now),
    ).toBe(20);
    expect(retryAfterSeconds(new Headers())).toBeNull();
    expect(retryAfterSeconds(undefined)).toBeNull();
    expect(retryAfterSeconds(new Headers({ 'retry-after': 'soon' }))).toBeNull();
  });
});
