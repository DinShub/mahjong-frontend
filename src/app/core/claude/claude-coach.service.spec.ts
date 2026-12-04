import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { studyStats } from '@coach/study.js';

import { SettingsService } from '@core/settings/settings.service';

import {
  ANTHROPIC_SDK,
  ClaudeCoachService,
  EFFORT,
  MAX_TOKENS,
  costOf,
  usageOf,
} from './claude-coach.service';
import { ClaudeKeyService } from './claude-key.service';
import { SYSTEM_PROMPT } from './prompt';
import { STUDY_SUMMARY_SCHEMA } from './study-summary';
import { apiError, fakeSdk, message } from './claude.testkit';
import type { FakeSdk } from './claude.testkit';

/**
 * The request every Claude call makes (§8.2), against a fake SDK module (M5.11). **MOCKED**: it
 * shows what the app hands the SDK and how it reads replies of the documented shape. Whether the
 * API takes that request is M5.12's real-key run.
 */

const KEY = 'sk-ant-test-1111';
const NONE = { efficiency: 0, waits: 0, scoring: 0, defense: 0 } as const;

let fake: FakeSdk;
let loads: number;

function setup(): {
  claude: ClaudeCoachService;
  keys: ClaudeKeyService;
  settings: SettingsService;
} {
  fake = fakeSdk();
  loads = 0;
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ANTHROPIC_SDK,
        useValue: () => {
          loads++;
          return Promise.resolve(fake.module);
        },
      },
    ],
  });
  return {
    claude: TestBed.inject(ClaudeCoachService),
    keys: TestBed.inject(ClaudeKeyService),
    settings: TestBed.inject(SettingsService),
  };
}

describe('ClaudeCoachService', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('is unavailable with no key, and never loads the SDK for it', async () => {
    const { claude } = setup();
    expect(claude.available()).toBe(false);
    const outcome = await claude.converse([{ role: 'user', content: 'hi' }], () => undefined);
    expect(outcome).toMatchObject({ ok: false, failure: { kind: 'auth', settingsLink: true } });
    expect(loads).toBe(0);
  });

  it('builds the client with the key, the browser flag and two retries; one client per key', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    expect(claude.available()).toBe(true);
    fake.replies.push({ deltas: ['a'] }, { deltas: ['b'] }, { deltas: ['c'] });
    await claude.converse([{ role: 'user', content: 'one' }], () => undefined);
    await claude.converse([{ role: 'user', content: 'two' }], () => undefined);
    expect(fake.clients).toEqual([{ apiKey: KEY, dangerouslyAllowBrowser: true, maxRetries: 2 }]);

    keys.set('sk-ant-test-2222');
    await claude.converse([{ role: 'user', content: 'three' }], () => undefined);
    expect(fake.clients.map((c) => c.apiKey)).toEqual([KEY, 'sk-ant-test-2222']);
  });

  it('sends the §8.2 request on Opus: model, max_tokens, effort, cached system, fallbacks', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push({ deltas: ['ok'] });
    const controller = new AbortController();
    await claude.converse(
      [{ role: 'user', content: 'Explain' }],
      () => undefined,
      controller.signal,
    );

    const [call] = fake.streams;
    expect(call?.signal).toBe(controller.signal);
    expect(call?.params).toEqual({
      model: 'claude-opus-5-5',
      max_tokens: MAX_TOKENS,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: 'Explain' }],
      output_config: { effort: EFFORT },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    expect(MAX_TOKENS).toBe(16_000);
    expect(EFFORT).toBe('medium');
    // Opus 5.5 always thinks adaptively: no thinking parameter, no budget.
    expect(call?.params).not.toHaveProperty('thinking');
  });

  it('reads the model from Settings on every call; Haiku gets no fallbacks', async () => {
    const { claude, keys, settings } = setup();
    keys.set(KEY);
    fake.replies.push({ deltas: ['a'] }, { deltas: ['b'] });
    settings.set('claudeModel', 'claude-sonnet-5-5');
    await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    settings.set('claudeModel', 'claude-haiku-5-5');
    await claude.converse([{ role: 'user', content: 'y' }], () => undefined);

    expect(fake.streams[0]?.params.model).toBe('claude-sonnet-5-5');
    expect(fake.streams[0]?.params).toHaveProperty('fallbacks', 'default');
    expect(fake.streams[1]?.params.model).toBe('claude-haiku-5-5');
    expect(fake.streams[1]?.params).not.toHaveProperty('fallbacks');
    expect(fake.streams[1]?.params).not.toHaveProperty('betas');
  });

  it('streams the reply so far to the caller, then returns the whole text', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push({ deltas: ['The 3m ', 'keeps ', 'fewer tiles.'] });
    const seen: string[] = [];
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], (s) => seen.push(s));
    expect(seen).toEqual(['The 3m ', 'The 3m keeps ', 'The 3m keeps fewer tiles.']);
    expect(outcome).toEqual({ ok: true, text: 'The 3m keeps fewer tiles.', truncated: false });
  });

  it('checks stop_reason first: a refusal is a failure, even with text streamed before it', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push({ deltas: ['partial'], final: { stop_reason: 'refusal' } });
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    expect(outcome).toMatchObject({ ok: false, failure: { kind: 'refusal' } });
  });

  it('marks a reply cut off at max_tokens', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push({ deltas: ['long'], final: { stop_reason: 'max_tokens' } });
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    expect(outcome).toEqual({ ok: true, text: 'long', truncated: true });
  });

  it('turns an SDK error into the §8.5 failure', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push({ error: apiError(401, 'authentication_error') });
    const outcome = await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    expect(outcome).toMatchObject({ ok: false, failure: { kind: 'auth', settingsLink: true } });
  });

  it('an abort through the signal comes back as aborted', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push({ hang: true });
    const controller = new AbortController();
    const pending = claude.converse(
      [{ role: 'user', content: 'x' }],
      () => undefined,
      controller.signal,
    );
    await Promise.resolve();
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, failure: { kind: 'aborted' } });
  });

  it('adds up usage over every attempt, with an estimated cost, kept for the session', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    fake.replies.push(
      { deltas: ['a'] },
      {
        deltas: ['b'],
        final: {
          usage: {
            input_tokens: 10,
            output_tokens: 10,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
            iterations: [
              {
                type: 'message',
                input_tokens: 500,
                output_tokens: 0,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
              },
              {
                type: 'fallback_message',
                input_tokens: 500,
                output_tokens: 100,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
              },
            ],
          } as never,
        },
      },
    );
    await claude.converse([{ role: 'user', content: 'x' }], () => undefined);
    await claude.converse([{ role: 'user', content: 'y' }], () => undefined);

    const usage = claude.usage();
    expect(usage.requests).toBe(2);
    expect(usage.input).toBe(1000 + 1000);
    expect(usage.output).toBe(200 + 100);
    // Opus: 2000 in at $4/M, 300 out at $20/M.
    expect(usage.cost).toBeCloseTo(0.008 + 0.006, 10);
    expect(JSON.parse(sessionStorage.getItem('mj.claude.usage') ?? '{}')).toMatchObject({
      requests: 2,
    });
  });

  it('usageOf falls back to the top-level usage with no iterations', () => {
    expect(usageOf(message('x'))).toEqual({
      input: 1000,
      output: 200,
      cacheWrite: 0,
      cacheRead: 0,
    });
  });

  it('costOf prices each attempt at the model that ran it, and an unpriced one at the requested model (S07 C7)', () => {
    const attempt = (type: 'message' | 'fallback_message', model: string | null) => ({
      type,
      model,
      input_tokens: 1_000_000,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
    const served = (model: string | null) =>
      message('x', {
        usage: {
          ...message('x').usage,
          iterations: [attempt('message', 'claude-opus-5-5'), attempt('fallback_message', model)],
        } as never,
      });
    // Opus declined ($4 for its million in), Sonnet served ($2 for its million).
    expect(costOf('claude-opus-5-5', served('claude-sonnet-5-5'))).toBeCloseTo(4 + 2, 10);
    // A fallback model this table does not price: estimated at the requested model's rates.
    expect(costOf('claude-opus-5-5', served(null))).toBeCloseTo(4 + 4, 10);
    // No iterations: the top-level usage, at the requested model (1000 in, 200 out on Haiku).
    expect(costOf('claude-haiku-5-5', message('x'))).toBeCloseTo(
      (1000 * 0.1 + 200 * 0.5) / 1e6,
      12,
    );
  });

  it('Test key asks the Models API for the selected model, and reports its failure', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    expect(await claude.testKey()).toBeNull();
    expect(fake.retrieved).toEqual(['claude-opus-5-5']);
    expect(fake.streams).toEqual([]);

    fake.retrieveError = apiError(404, 'not_found_error');
    expect(await claude.testKey()).toMatchObject({ kind: 'permission' });
  });

  it('asks for the study summary as structured output, and checks what comes back', async () => {
    const { claude, keys } = setup();
    keys.set(KEY);
    const stats = studyStats({ attempts: [], decisions: [], due: { ...NONE } });
    const reply = {
      summary: 'Start with waits.',
      focus: [{ drillType: 'waits', source: 'generated', difficulty: 'easy', reason: 'Untried.' }],
    };
    fake.replies.push({ deltas: [JSON.stringify(reply)] }, { deltas: ['not json'] });

    const outcome = await claude.studySummary(stats);
    expect(fake.streams[0]?.params.output_config).toEqual({
      effort: 'medium',
      format: { type: 'json_schema', schema: STUDY_SUMMARY_SCHEMA },
    });
    expect(outcome).toEqual({ ok: true, summary: reply });

    const bad = await claude.studySummary(stats);
    expect(bad).toMatchObject({ ok: false, failure: { kind: 'unknown' } });
  });
});
