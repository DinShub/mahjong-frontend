import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CLAUDE_MODELS,
  CLAUDE_MODEL_IDS,
  DEFAULT_CLAUDE_MODEL,
  claudeModel,
  estimateCost,
  isClaudeModel,
} from './claude-models';

/** M5.1 and A19: the model list, the price table behind the usage line, and one place for IDs. */

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|html|json)$/.test(name) ? [path] : [];
  });
}

describe('claude-models', () => {
  it('offers Opus 5.5, Sonnet 5.5 and Haiku 5.5, with Opus the default (A19)', () => {
    expect(CLAUDE_MODELS.map((m) => m.id)).toEqual([
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
    ]);
    expect(DEFAULT_CLAUDE_MODEL).toBe('claude-opus-5-5');
    expect(isClaudeModel('claude-sonnet-5-5')).toBe(true);
    expect(isClaudeModel('claude-opus-5-5-20260401')).toBe(false);
  });

  it('asks for server-side fallbacks on Opus and Sonnet only: Haiku 5.5 rejects them (§8.2)', () => {
    expect(CLAUDE_MODELS.filter((m) => m.fallbacks).map((m) => m.id)).toEqual([
      'claude-opus-5-5',
      'claude-sonnet-5-5',
    ]);
  });

  it('estimates cost from the price table, cache reads and writes included', () => {
    // Opus 5.5: $4 in, $20 out, $5 cache write, $0.20 cache read (0.05 × input) per million.
    expect(claudeModel('claude-opus-5-5').prices).toEqual({
      input: 4,
      output: 20,
      cacheWrite: 5,
      cacheRead: 0.2,
    });
    // Sonnet 5.5 reads at 0.05 × too; Haiku 5.5 at 0.1 ×.
    expect(claudeModel('claude-sonnet-5-5').prices.cacheRead).toBeCloseTo(0.1, 10);
    expect(claudeModel('claude-haiku-5-5').prices.cacheRead).toBeCloseTo(0.01, 10);
    const usage = { input: 1_000_000, output: 100_000, cacheWrite: 0, cacheRead: 0 };
    expect(estimateCost('claude-opus-5-5', usage)).toBeCloseTo(4 + 2, 10);
    expect(estimateCost('claude-sonnet-5-5', usage)).toBeCloseTo(2 + 1, 10);
    expect(estimateCost('claude-haiku-5-5', usage)).toBeCloseTo(0.1 + 0.05, 10);
    expect(
      estimateCost('claude-opus-5-5', { input: 0, output: 0, cacheWrite: 1e6, cacheRead: 1e6 }),
    ).toBeCloseTo(5.2, 10);
  });

  it('A19: no model ID is written anywhere in src/ outside claude-models.ts and the tests', () => {
    const root = join(process.cwd(), 'src');
    const pattern = /claude-(opus|sonnet|haiku|fable|mythos)-\d/;
    const offenders = sourceFiles(root)
      .filter((path) => !path.endsWith('claude-models.ts'))
      .filter((path) => !/\.(spec|testkit)\.ts$/.test(path) && !path.endsWith('.testkit.ts'))
      .filter((path) => pattern.test(readFileSync(path, 'utf8')))
      .map((path) => relative(root, path));
    expect(offenders).toEqual([]);
    // …and the scan does see the file that is allowed to name them.
    expect(CLAUDE_MODEL_IDS.length).toBe(3);
  });
});
