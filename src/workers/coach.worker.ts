/// <reference lib="webworker" />

/**
 * The coach worker: the engine, the bots and the coach, off the main thread.
 *
 * Spec: `SPEC.md` §5.1. Everything that can take long runs here — analysis for review, drill
 * generation, the per-move analysis of a coached game — so the page never waits on it during play.
 *
 * This file is only the wiring. The method table and the error handling are
 * `createCoachHandlers` / `handleCoachRequest` in `src/coach/protocol.ts`, which is pure and
 * tested in Node over a real `MessageChannel`. The page side is `CoachService`.
 */

import { createCoachHandlers, handleCoachRequest } from '@coach/protocol.js';
import type { CoachRequest } from '@coach/protocol.js';

const handlers = createCoachHandlers({ now: () => performance.now() });

addEventListener('message', (event: MessageEvent<CoachRequest>) => {
  postMessage(handleCoachRequest(handlers, event.data));
});
