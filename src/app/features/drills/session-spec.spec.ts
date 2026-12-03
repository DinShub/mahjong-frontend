import { MAX_GENERATED, MAX_REVIEW, newSeed, parseSession, sessionQuery } from './session-spec';
import type { SessionSpec } from './session-spec';

/** The URL is the session (§7.2, AC-D3): what it reads, what it refuses, and the way back. */

describe('parseSession', () => {
  it('reads a generated session, with the defaults filled in', () => {
    expect(parseSession({})).toEqual({
      source: 'generated',
      type: 'mixed',
      difficulty: 'normal',
      length: 10,
      seed: null,
    });
    expect(
      parseSession({
        source: 'generated',
        type: 'defense',
        difficulty: 'hard',
        length: '20',
        seed: 'abc-123',
      }),
    ).toEqual({
      source: 'generated',
      type: 'defense',
      difficulty: 'hard',
      length: 20,
      seed: 'abc-123',
    });
  });

  it('refuses what it cannot make, in a sentence', () => {
    for (const [query, text] of [
      [{ type: 'push-fold' }, 'There is no drill called “push-fold”.'],
      [{ difficulty: 'expert' }, '“expert” is not a difficulty'],
      [{ length: '0' }, `1 to ${String(MAX_GENERATED)} problems`],
      [{ length: '21' }, `1 to ${String(MAX_GENERATED)} problems`],
      [{ length: '5.5' }, `1 to ${String(MAX_GENERATED)} problems`],
      [{ seed: 'has space' }, 'seed is not valid'],
      [{ seed: 'x'.repeat(65) }, 'seed is not valid'],
      [{ source: 'mistakes', type: 'riichi' }, 'There is no drill called “riichi”.'],
      [{ source: 'mistakes', length: String(MAX_REVIEW + 1) }, `1 to ${String(MAX_REVIEW)} cards`],
      [{ source: 'curated' }, 'Choose a curated set'],
      [{ source: 'curated', set: '../etc' }, 'Choose a curated set'],
      [{ source: 'friends' }, '“friends” is not a source'],
    ] as const) {
      const parsed = parseSession(query);
      expect(parsed).toHaveProperty('error');
      expect((parsed as { error: string }).error).toContain(text);
    }
  });

  it('reads a review, a curated set and one problem', () => {
    expect(parseSession({ source: 'mistakes', length: '200' })).toEqual({
      source: 'mistakes',
      type: 'mixed',
      length: 200,
    });
    expect(parseSession({ source: 'curated', set: 'fu-counting' })).toEqual({
      source: 'curated',
      set: 'fu-counting',
    });
    // A problem ID wins over everything else in the URL.
    expect(parseSession({ source: 'curated', problem: 'a:1:0:waits' })).toEqual({
      source: 'problem',
      problem: 'a:1:0:waits',
    });
  });
});

describe('sessionQuery', () => {
  it('is the inverse of parseSession', () => {
    const specs: SessionSpec[] = [
      { source: 'generated', type: 'waits', difficulty: 'easy', length: 5, seed: '0123456789ab' },
      { source: 'generated', type: 'mixed', difficulty: 'normal', length: 10, seed: null },
      { source: 'mistakes', type: 'scoring', length: 3 },
      { source: 'curated', set: 'suji-and-kabe' },
      { source: 'problem', problem: 'onesuit:abc:waits' },
    ];
    for (const spec of specs) expect(parseSession(sessionQuery(spec))).toEqual(spec);
  });

  it('leaves the seed out until there is one', () => {
    expect(
      sessionQuery({
        source: 'generated',
        type: 'mixed',
        difficulty: 'normal',
        length: 10,
        seed: null,
      }),
    ).not.toHaveProperty('seed');
  });
});

describe('newSeed', () => {
  it('is twelve hex digits, and a valid seed', () => {
    expect(newSeed()).toMatch(/^[0-9a-f]{12}$/);
    expect(newSeed(() => 0)).toBe('000000000000');
    expect(newSeed(() => 0.99999)).toBe('ffffffffffff');
    const parsed = parseSession({ seed: newSeed() });
    expect(parsed).not.toHaveProperty('error');
  });
});
