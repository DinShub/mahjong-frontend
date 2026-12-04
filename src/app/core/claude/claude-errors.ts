import {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
} from '@anthropic-ai/sdk/core/error';

import { CLAUDE_MODELS, claudeModel } from './claude-models';
import type { ClaudeModelId } from './claude-models';

/**
 * What went wrong with a Claude call, in the learner's words (`SPEC.md` §8.5).
 *
 * In every case the template explanation stays on screen: a failure never takes away what the
 * learner had before they asked.
 */
export type ClaudeFailureKind =
  | 'auth'
  | 'permission'
  | 'rate-limit'
  | 'spend-cap'
  | 'busy'
  | 'offline'
  | 'bad-request'
  | 'billing'
  | 'refusal'
  | 'aborted'
  | 'unknown';

export interface ClaudeFailure {
  kind: ClaudeFailureKind;
  /** One sentence for the screen. */
  message: string;
  /** Show a link to Settings → Claude coach (a bad key, a model the key cannot use). */
  settingsLink: boolean;
  /** Seconds the API asked us to wait (429), when it said. */
  retryAfter?: number;
  /** A copyable detail for a bug report (a 400): the API's own message and request id. */
  detail?: string;
}

/** Thrown when a call is made with no key set: the UI hides every Claude button then, so a bug. */
export class NoKeyError extends Error {
  constructor() {
    super('No Claude key is set.');
    this.name = 'NoKeyError';
  }
}

/** The refusal row of §8.5: an HTTP 200 whose `stop_reason` is `refusal`. */
export function refusalFailure(): ClaudeFailure {
  return {
    kind: 'refusal',
    message: 'Claude declined to answer this one.',
    settingsLink: false,
  };
}

/** Whole seconds from a `retry-after` header: a number of seconds, or an HTTP date. */
export function retryAfterSeconds(headers: Headers | undefined, now = Date.now()): number | null {
  const value = headers?.get('retry-after');
  if (value === null || value === undefined || value.trim() === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** Error types a stream can end with mid-answer that mean "try again", not "the app is wrong". */
const BUSY_STREAM_ERRORS: ReadonlySet<string> = new Set([
  'overloaded_error',
  'api_error',
  'timeout_error',
  'rate_limit_error',
]);

function otherModels(current: ClaudeModelId): string {
  return CLAUDE_MODELS.filter((model) => model.id !== current)
    .map((model) => model.label)
    .join(' or ');
}

function detailOf(error: APIError): string {
  const parts = [`HTTP ${String(error.status ?? '?')}`];
  if (error.type !== null) parts.push(error.type);
  if (error.apiMessage !== null) parts.push(error.apiMessage);
  if (error.requestID) parts.push(`request ${error.requestID}`);
  return redact(parts.join(' · '));
}

/**
 * Map a thrown error to what the learner sees, using the SDK's typed error classes, most specific
 * first (`SPEC.md` §8.5). `APIConnectionError` is a subclass of `APIError` in this SDK, so it is
 * checked before the catch-all.
 */
export function describeFailure(error: unknown, model: ClaudeModelId): ClaudeFailure {
  if (error instanceof NoKeyError) {
    return { kind: 'auth', message: 'Add your Claude key in Settings first.', settingsLink: true };
  }
  if (
    error instanceof APIUserAbortError ||
    (error instanceof Error && error.name === 'AbortError')
  ) {
    return { kind: 'aborted', message: 'Stopped.', settingsLink: false };
  }
  if (error instanceof AuthenticationError) {
    return { kind: 'auth', message: 'Claude rejected this key.', settingsLink: true };
  }
  if (error instanceof PermissionDeniedError || error instanceof NotFoundError) {
    // A model an organisation cannot use is normally a 404, not a 403: the same row of §8.5.
    return {
      kind: 'permission',
      message: `This key can't use ${claudeModel(model).label}. Try ${otherModels(model)} in Settings.`,
      settingsLink: true,
    };
  }
  if (error instanceof RateLimitError) {
    const seconds = retryAfterSeconds(error.headers);
    if (error.errorCode === 'enforced_spend_limit_reached' || seconds === null) {
      // The spend-cap variant has no `retry-after`: retrying does not help until the cap resets.
      return {
        kind: 'spend-cap',
        message: "This key's monthly spending limit is reached.",
        settingsLink: false,
      };
    }
    return {
      kind: 'rate-limit',
      message: `Rate limited; try again in ${String(seconds)} s.`,
      settingsLink: false,
      retryAfter: seconds,
    };
  }
  if (
    error instanceof InternalServerError ||
    // A 408: the API gave up waiting, and the SDK's retries did too.
    (error instanceof APIError && error.status === 408) ||
    // An error sent after the 200, as an SSE `error` event, has no status: the SDK throws a plain
    // APIError with the body's type, and does not retry a stream that has started (S07 review R1).
    (error instanceof APIError &&
      error.status === undefined &&
      error.type !== null &&
      BUSY_STREAM_ERRORS.has(error.type))
  ) {
    return { kind: 'busy', message: 'Claude is busy. Try again in a minute.', settingsLink: false };
  }
  if (error instanceof PaymentRequiredError) {
    return {
      kind: 'billing',
      message: "Claude can't bill this key. Check its account's billing settings.",
      settingsLink: false,
    };
  }
  if (error instanceof APIConnectionError) {
    return { kind: 'offline', message: "Can't reach Claude.", settingsLink: false };
  }
  if (error instanceof BadRequestError || error instanceof APIError) {
    return {
      kind: 'bad-request',
      message: 'Something went wrong building the request. This is a bug in the app.',
      settingsLink: false,
      detail: detailOf(error),
    };
  }
  return {
    kind: 'unknown',
    message: 'Something went wrong talking to Claude.',
    settingsLink: false,
    detail: redact(error instanceof Error ? error.message : String(error)),
  };
}

/**
 * A detail is shown and can be copied into a bug report, so anything shaped like an Anthropic key
 * is blanked out of it first. The SDK does not put the key in its errors; this is the second lock.
 */
export function redact(text: string): string {
  return text.replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-…');
}
