import { TestBed } from '@angular/core/testing';

import { COACH_API_VERSION, createCoachHandlers, handleCoachRequest } from '@coach/protocol.js';
import type { CoachRequest, CoachResponse } from '@coach/protocol.js';

import { COACH_WORKER_FACTORY, CoachService } from './coach.service';
import type { CoachWorkerLike } from './coach.service';

/** A worker that runs the real handlers, answering on the next microtask as a worker would. */
class FakeWorker implements CoachWorkerLike {
  onmessage: ((event: MessageEvent<CoachResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  silent = false;
  private readonly handlers = createCoachHandlers({ now: () => 0 });

  postMessage(message: CoachRequest): void {
    if (this.silent) return;
    void handleCoachRequest(this.handlers, structuredClone(message)).then((response) =>
      this.onmessage?.({ data: structuredClone(response) } as MessageEvent<CoachResponse>),
    );
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('CoachService', () => {
  let made: FakeWorker[];
  let service: CoachService;

  beforeEach(() => {
    made = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: COACH_WORKER_FACTORY,
          useValue: () => {
            const worker = new FakeWorker();
            made.push(worker);
            return worker;
          },
        },
      ],
    });
    service = TestBed.inject(CoachService);
  });

  it('starts no worker until the first call', () => {
    expect(made).toHaveLength(0);
  });

  it('round-trips a call through the worker, reusing one worker', async () => {
    await expect(service.call('ping', {})).resolves.toEqual({ version: COACH_API_VERSION });
    await expect(service.call('ping', {})).resolves.toEqual({ version: COACH_API_VERSION });
    expect(made).toHaveLength(1);
  });

  it('rejects what is in flight when the worker fails, and starts afresh on the next call', async () => {
    await service.call('ping', {});
    made[0]!.silent = true;
    const pending = service.call('ping', {});
    made[0]!.onerror?.({ message: 'boom' } as ErrorEvent);
    await expect(pending).rejects.toThrow('The coach worker failed: boom');
    expect(made[0]!.terminated).toBe(true);
    await expect(service.call('ping', {})).resolves.toEqual({ version: COACH_API_VERSION });
    expect(made).toHaveLength(2);
  });

  it('rejects, rather than throws, where no worker can be made', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: COACH_WORKER_FACTORY, useValue: () => null }],
    });
    await expect(TestBed.inject(CoachService).call('ping', {})).rejects.toThrow(
      /cannot run the coach worker/,
    );
  });

  it('treats an unreadable reply like a dead worker: rejects what waits, then starts afresh', async () => {
    await service.call('ping', {});
    made[0]!.silent = true;
    const pending = service.call('ping', {});
    made[0]!.onmessageerror?.({} as MessageEvent);
    await expect(pending).rejects.toThrow('could not be read');
    expect(made[0]!.terminated).toBe(true);
    await expect(service.call('ping', {})).resolves.toEqual({ version: COACH_API_VERSION });
  });

  it('dispose stops the worker', async () => {
    await service.call('ping', {});
    service.dispose();
    expect(made[0]!.terminated).toBe(true);
  });
});
