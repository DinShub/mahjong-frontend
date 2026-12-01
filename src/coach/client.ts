/**
 * The page's side of the coach worker: typed calls in, promises out.
 *
 * Pure, so it takes a transport rather than a `Worker`: the Angular service hands it one built on
 * the real worker, and the tests hand it one end of a Node `MessageChannel` with the handler on
 * the other.
 */

import type {
  CoachMethod,
  CoachParams,
  CoachRequest,
  CoachResponse,
  CoachResult,
} from './protocol.js';

export interface CoachTransport {
  send(request: CoachRequest): void;
  /** Called once: every response the worker sends goes to `handler`. */
  receive(handler: (response: CoachResponse) => void): void;
}

/** A failure the worker reported; its message names the coach's own error. */
export class CoachError extends Error {
  override readonly name = 'CoachError';
}

export class CoachClient {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  constructor(private readonly transport: CoachTransport) {
    transport.receive((response) => {
      this.settle(response);
    });
  }

  call<M extends CoachMethod>(method: M, params: CoachParams<M>): Promise<CoachResult<M>> {
    const id = this.nextId++;
    return new Promise<CoachResult<M>>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      try {
        this.transport.send({ id, method, params });
      } catch (error) {
        // It never left (a value that cannot be cloned, a dead port): nothing will answer it.
        this.pending.delete(id);
        reject(error instanceof Error ? error : new CoachError(String(error)));
      }
    });
  }

  /** Requests still waiting for an answer. */
  get inFlight(): number {
    return this.pending.size;
  }

  /** Reject everything still waiting, e.g. when the worker died. */
  failAll(reason: string): void {
    for (const [id, waiter] of this.pending) {
      this.pending.delete(id);
      waiter.reject(new CoachError(reason));
    }
  }

  private settle(response: CoachResponse): void {
    const waiter = this.pending.get(response.id);
    if (waiter === undefined) return;
    this.pending.delete(response.id);
    if (response.ok) waiter.resolve(response.result);
    else waiter.reject(new CoachError(response.error));
  }
}
