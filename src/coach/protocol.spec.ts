/**
 * M2.9 — the coach worker's message API, end to end over a real `MessageChannel`: the client on
 * one port, the worker's handler on the other, every message through the structured clone.
 */

import { MessageChannel } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';

import { CoachClient, CoachError } from './client.js';
import { COACH_API_VERSION, createCoachHandlers, handleCoachRequest } from './protocol.js';
import type { CoachRequest, CoachResponse } from './protocol.js';
import { viewOf } from './testkit.js';

const ports: MessagePort[] = [];

/** A client wired to the handler through a real channel, as the worker wires it. */
function connected(): CoachClient {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  const handlers = createCoachHandlers({ now: () => performance.now() });
  port2.on('message', (request: CoachRequest) => {
    void handleCoachRequest(handlers, request).then((response) => {
      port2.postMessage(response);
    });
  });
  return new CoachClient({
    send: (request) => {
      port1.postMessage(request);
    },
    receive: (handler) => {
      port1.on('message', (response: CoachResponse) => {
        handler(response);
      });
    },
  });
}

afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

describe('coach worker API', () => {
  it('answers a ping with its version', async () => {
    await expect(connected().call('ping', {})).resolves.toEqual({ version: COACH_API_VERSION });
  });

  it('returns a verdict for a game decision, intact through the structured clone', async () => {
    const view = viewOf({ hand: '34m46p89s11122z55z', drawn: '5z' });
    const verdicts = await connected().call('decision', {
      decision: {
        view,
        options: [
          { type: 'discard', tile: '3m' },
          { type: 'discard', tile: '4p' },
        ],
        chosen: { type: 'discard', tile: '3m' },
      },
    });
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatchObject({
      kind: 'efficiency',
      grade: 'inaccuracy',
      chosen: '3m',
      better: ['4p'],
    });
  });

  it('[L.11] grades a game’s decisions at once, each exactly as `gameDecision` grades it', async () => {
    const client = connected();
    const decisions = [
      {
        view: viewOf({ hand: '34m46p89s11122z55z', drawn: '5z' }),
        options: [
          { type: 'discard' as const, tile: '3m' as const },
          { type: 'discard' as const, tile: '4p' as const },
        ],
        chosen: { type: 'discard' as const, tile: '3m' as const },
      },
      {
        view: viewOf({ hand: '1234m456p789s111z', drawn: '9m' }),
        options: [
          { type: 'discard' as const, tile: '9m' as const },
          { type: 'discard' as const, tile: '1m' as const },
        ],
        chosen: { type: 'discard' as const, tile: '9m' as const },
      },
    ];
    const batch = await client.call('gameVerdicts', { decisions });
    const one = await Promise.all(
      decisions.map((decision) => client.call('gameDecision', { decision })),
    );
    expect(batch).toEqual(one.map((result) => result.verdicts));
    expect(batch[0]?.[0]).toMatchObject({ kind: 'efficiency', grade: 'inaccuracy' });
    await expect(client.call('gameVerdicts', { decisions: [] })).resolves.toEqual([]);
  });

  it('answers concurrent calls each with its own result', async () => {
    const client = connected();
    const view = viewOf({ hand: '1234m456p789s111z' });
    const [waits, text, ping] = await Promise.all([
      client.call('analyzeWaits', { view }),
      client.call('explain', {
        verdict: await client.call('waits', { view, answer: ['1m', '4m'] }),
      }),
      client.call('ping', {}),
    ]);
    expect(waits.waits.map((w) => w.tile)).toEqual(['1m', '4m']);
    expect(text).toContain('That is right.');
    expect(ping.version).toBe(COACH_API_VERSION);
    expect(client.inFlight).toBe(0);
  });

  it('M3: generates drills, rebuilds one by its ID, and grades an answer, all over the channel', async () => {
    const client = connected();
    const [problem] = await client.call('generate', {
      seed: 'protocol',
      type: 'efficiency',
      difficulty: 'normal',
      count: 1,
    });
    expect(problem).toMatchObject({ type: 'efficiency', difficulty: 'normal' });
    await expect(client.call('problem', { id: problem!.id })).resolves.toEqual(problem);
    const result = await client.call('grade', {
      question: problem!,
      answer: { type: 'efficiency', tile: problem!.position.drawn! },
    });
    expect(result.type).toBe('efficiency');
    expect(result.verdict).toMatchObject({ kind: 'efficiency', chosen: problem!.position.drawn });
    await expect(client.call('problem', { id: 'not an id' })).rejects.toThrow(/SyntaxError/);
  });

  it('a grade asked for during a run is answered before the run ends', async () => {
    const client = connected();
    const order: string[] = [];
    const run = client
      .call('generate', {
        seed: 'protocol-busy',
        type: 'efficiency',
        difficulty: 'normal',
        count: 3,
      })
      .then(() => order.push('generate'));
    const view = viewOf({ hand: '1234m456p789s111z' });
    const grade = client
      .call('waits', { view, answer: ['1m', '4m'] })
      .then(() => order.push('grade'));
    await Promise.all([run, grade]);
    expect(order).toEqual(['grade', 'generate']);
  });

  it('reports an analyzer’s error as a rejection naming it, and keeps serving', async () => {
    const client = connected();
    const notDiscarding = viewOf({ hand: '1234m456p789s111z' });
    await expect(client.call('analyzeEfficiency', { view: notDiscarding })).rejects.toThrow(
      /RangeError: Efficiency needs a hand about to discard/,
    );
    await expect(client.call('ping', {})).resolves.toEqual({ version: COACH_API_VERSION });
  });

  it('refuses an unknown method', async () => {
    const handlers = createCoachHandlers({ now: () => 0 });
    const response = await handleCoachRequest(handlers, {
      id: 7,
      method: 'nope' as 'ping',
      params: {},
    });
    expect(response).toEqual({
      id: 7,
      ok: false,
      error: "RangeError: Unknown coach method 'nope'",
    });
  });

  it('times efficiency over seeded self-play, inside whatever runs it', async () => {
    const result = await connected().call('benchmark', { seed: 'protocol', hands: 1 });
    expect(result.hands).toBe(1);
    expect(result.efficiency.count).toBeGreaterThan(20);
    expect(result.efficiency.maxMs).toBeGreaterThanOrEqual(result.efficiency.p95Ms);
  });

  it('rejects whatever is in flight when the transport fails', async () => {
    const client = new CoachClient({ send: () => undefined, receive: () => undefined });
    const pending = client.call('ping', {});
    client.failAll('gone');
    await expect(pending).rejects.toBeInstanceOf(CoachError);
  });

  it('a send that throws rejects the call and leaves nothing pending (R8)', async () => {
    const client = new CoachClient({
      send: () => {
        throw new Error('DataCloneError: could not be cloned');
      },
      receive: () => undefined,
    });
    await expect(client.call('ping', {})).rejects.toThrow(/DataCloneError/);
    expect(client.inFlight).toBe(0);
  });

  it('explaining a verdict kind it does not know is an error, not an empty success (R9)', async () => {
    const handlers = createCoachHandlers({ now: () => 0 });
    const response = await handleCoachRequest(handlers, {
      id: 1,
      method: 'explain',
      params: { verdict: { kind: 'nope', basis: 'exact', grade: 'best', reasons: [] } as never },
    });
    expect(response).toEqual({
      id: 1,
      ok: false,
      error: "RangeError: No template for verdict kind 'nope'",
    });
  });
});
