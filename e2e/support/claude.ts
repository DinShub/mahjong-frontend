import type { Page, Request, Route } from '@playwright/test';

/**
 * A stand-in for `https://api.anthropic.com`, on the browser's own network layer (TASKS M5.9).
 *
 * The app runs for real — the real SDK, built in the browser, making a real cross-origin `fetch`
 * under the page's content security policy — and only the answer comes from here. So these tests
 * prove what leaves the browser and how the screen takes each reply. They do not prove that
 * Anthropic accepts the request: **everything that passes here is MOCKED**, and the real-key run
 * (`claude-live.spec.ts`, M5.12) is what checks that.
 *
 * Replies are SSE streams of the documented event shapes, or an error body with the status the
 * API uses for it.
 */

export const TEST_KEY = 'sk-ant-api03-e2e-TEST-KEY-not-real-0123456789';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': '*',
};

export type ClaudeReply =
  | { text: string; stopReason?: string; model?: string }
  | { status: number; type: string; message?: string; headers?: Record<string, string> }
  | { offline: true };

export interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

export interface FakeClaude {
  /** Requests that reached `api.anthropic.com`, preflights excluded. */
  calls: RecordedCall[];
  /** Replies for `POST /v1/messages`, used in order; the last one repeats. */
  replies: ClaudeReply[];
  /** What `GET /v1/models/{id}` answers. */
  modelsReply: ClaudeReply;
}

function sse(text: string, stopReason: string, model: string): string {
  const events: [string, unknown][] = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: 'msg_e2e',
          type: 'message',
          role: 'assistant',
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: 1200,
            output_tokens: 1,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        },
      },
    ],
    [
      'content_block_start',
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ],
    // Two deltas, so the screen has to put a stream together.
    ...[text.slice(0, Math.ceil(text.length / 2)), text.slice(Math.ceil(text.length / 2))].map(
      (part): [string, unknown] => [
        'content_block_delta',
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } },
      ],
    ),
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: 150 },
      },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
  return events
    .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
}

async function answer(route: Route, reply: ClaudeReply, kind: 'stream' | 'json'): Promise<void> {
  if ('offline' in reply) {
    await route.abort('internetdisconnected');
    return;
  }
  if ('status' in reply) {
    await route.fulfill({
      status: reply.status,
      headers: {
        ...CORS,
        'content-type': 'application/json',
        'request-id': 'req_e2e',
        // Tell the SDK not to retry, as the API does for a reply retrying cannot fix.
        'x-should-retry': 'false',
        ...reply.headers,
      },
      body: JSON.stringify({
        type: 'error',
        error: { type: reply.type, message: reply.message ?? reply.type },
      }),
    });
    return;
  }
  if (kind === 'json') {
    await route.fulfill({
      status: 200,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'model', id: reply.model ?? 'model', display_name: 'Model' }),
    });
    return;
  }
  await route.fulfill({
    status: 200,
    headers: { ...CORS, 'content-type': 'text/event-stream', 'request-id': 'req_e2e' },
    body: sse(reply.text, reply.stopReason ?? 'end_turn', reply.model ?? 'claude-opus-5-5'),
  });
}

async function record(request: Request): Promise<RecordedCall> {
  let body: Record<string, unknown> | null = null;
  const raw = request.postData();
  if (raw !== null) {
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      body = { raw };
    }
  }
  // `allHeaders()`, not `headers()`: the latter leaves out headers it counts as security-related,
  // and `x-api-key` is the one this file most needs to see.
  const headers = await request.allHeaders();
  return { method: request.method(), url: request.url(), headers, body };
}

/** Answer every request to the Anthropic API from `fake`, and record it. */
export async function fakeClaude(page: Page, replies: ClaudeReply[] = []): Promise<FakeClaude> {
  const fake: FakeClaude = {
    calls: [],
    replies,
    modelsReply: { text: '' },
  };
  await page.route('https://api.anthropic.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    fake.calls.push(await record(request));
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path.startsWith('/v1/models/')) {
      await answer(route, fake.modelsReply, 'json');
      return;
    }
    const reply =
      fake.replies.length > 1 ? fake.replies.shift()! : (fake.replies[0] ?? { text: 'OK.' });
    await answer(route, reply, 'stream');
  });
  return fake;
}

/** Put a key in the tab before the app boots: in `sessionStorage`, where Save puts it. */
export async function withKey(page: Page, key = TEST_KEY): Promise<void> {
  await page.addInitScript((value) => {
    sessionStorage.setItem('mj.claude.key', value);
  }, key);
}

/** Every value in every IndexedDB store of the app's database, as one JSON string. */
export async function indexedDbDump(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name).filter(Boolean) as string[];
    const out: Record<string, unknown> = {};
    for (const name of names) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of [...db.objectStoreNames]) {
        out[`${name}/${store}`] = await new Promise<unknown>((resolve, reject) => {
          const all = db.transaction(store, 'readonly').objectStore(store).getAll();
          all.onsuccess = () => resolve(all.result);
          all.onerror = () => reject(all.error);
        });
      }
      db.close();
    }
    return JSON.stringify(out);
  });
}
