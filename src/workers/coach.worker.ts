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

// Each response goes out when its request settles: a drill run plays hand by hand, and a grade
// asked for meanwhile is answered between two hands rather than after the run (S05).
//
// A result that cannot be sent (one the structured clone refuses) is answered with an error for
// the same id, so the call that asked for it fails instead of waiting for ever.
addEventListener('message', (event: MessageEvent<CoachRequest>) => {
  void handleCoachRequest(handlers, event.data).then((response) => {
    try {
      postMessage(response);
    } catch (error) {
      postMessage({
        id: response.id,
        ok: false,
        error: `The coach could not send its answer: ${String(error)}`,
      });
    }
  });
});
