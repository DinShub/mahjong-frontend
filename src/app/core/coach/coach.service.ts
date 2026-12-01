import { Injectable, InjectionToken, inject } from '@angular/core';

import { CoachClient, CoachError } from '@coach/client.js';
import type {
  CoachMethod,
  CoachParams,
  CoachRequest,
  CoachResponse,
  CoachResult,
} from '@coach/protocol.js';

/** What the service needs of a worker. A real `Worker` is one; a test hands in a fake. */
export interface CoachWorkerLike {
  postMessage(message: CoachRequest): void;
  onmessage: ((event: MessageEvent<CoachResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  /** A reply that could not be read. It names no request, so everything waiting fails. */
  onmessageerror: ((event: MessageEvent) => void) | null;
  terminate(): void;
}

/**
 * Makes the coach worker. The `new Worker(new URL(…, import.meta.url))` form is what Angular's
 * builder recognises and bundles as a separate chunk; `null` where workers do not exist (jsdom).
 */
export const COACH_WORKER_FACTORY = new InjectionToken<() => CoachWorkerLike | null>(
  'COACH_WORKER_FACTORY',
  {
    providedIn: 'root',
    factory: () => () =>
      typeof Worker === 'undefined'
        ? null
        : new Worker(new URL('../../../workers/coach.worker', import.meta.url), { type: 'module' }),
  },
);

/**
 * The page's handle on the coach worker (`SPEC.md` §5.1).
 *
 * The worker starts on the first call, not at boot: most screens never need it, and a game asks
 * for its first verdict only after the learner's first move. If the worker dies, everything in
 * flight is rejected and the next call starts a fresh one.
 */
@Injectable({ providedIn: 'root' })
export class CoachService {
  private readonly createWorker = inject(COACH_WORKER_FACTORY);
  private worker: CoachWorkerLike | null = null;
  private client: CoachClient | null = null;

  call<M extends CoachMethod>(method: M, params: CoachParams<M>): Promise<CoachResult<M>> {
    try {
      return this.ensure().call(method, params);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new CoachError(String(error)));
    }
  }

  /** Stop the worker; the next call starts another. */
  dispose(): void {
    this.client?.failAll('The coach worker was stopped');
    this.worker?.terminate();
    this.worker = null;
    this.client = null;
  }

  private ensure(): CoachClient {
    if (this.client !== null) return this.client;
    const worker = this.createWorker();
    if (worker === null) throw new CoachError('This browser cannot run the coach worker');
    const client = new CoachClient({
      send: (request) => {
        worker.postMessage(request);
      },
      receive: (handler) => {
        worker.onmessage = (event) => {
          handler(event.data);
        };
      },
    });
    const fail = (reason: string): void => {
      client.failAll(reason);
      if (this.worker === worker) {
        worker.terminate();
        this.worker = null;
        this.client = null;
      }
    };
    worker.onerror = (event) => {
      fail(`The coach worker failed: ${event.message}`);
    };
    worker.onmessageerror = () => {
      fail('The coach worker sent a reply that could not be read');
    };
    this.worker = worker;
    this.client = client;
    return client;
  }
}

/**
 * **Development builds only**: `window.__mjCoach.call(method, params)` reaches the worker from
 * outside Angular, which is how the e2e suite checks the round trip and times the worker (M2.9,
 * M2.12) before any screen uses it. A production build never installs it.
 */
export function exposeCoachForTests(service: CoachService): void {
  (globalThis as { __mjCoach?: unknown }).__mjCoach = {
    call: (method: CoachMethod, params: unknown) =>
      service.call(method, params as CoachParams<CoachMethod>),
  };
}
