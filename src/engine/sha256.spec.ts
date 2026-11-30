import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { seedHash, seedState } from './rng.js';
import { sha256, sha256Utf8, toHex, utf8Encode } from './sha256.js';

/**
 * `TASKS.md` M0.5: the pure SHA-256 that replaced `node:crypto` in `rng.ts` must be byte-identical
 * to it. Every wall the engine deals is `prng(seed)`, so a single wrong bit here would deal a
 * different game from the same seed — and silently break every seeded drill and every saved game.
 */

/** The hash the engine used before the port, kept here as the reference. */
function nodeSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The backend's `seedState`, verbatim apart from its name. */
function nodeSeedState(seed: string): [bigint, bigint, bigint, bigint] {
  const digest = createHash('sha256').update(seed, 'utf8').digest();
  const words: bigint[] = [];
  for (let i = 0; i < 4; i++) words.push(digest.readBigUInt64BE(i * 8));
  return words as [bigint, bigint, bigint, bigint];
}

/**
 * A small seeded generator for the test inputs (mulberry32). Not the engine's PRNG: that is
 * seeded *by* the function under test, and a test that generates its inputs with the code it is
 * checking proves less than it appears to.
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Random strings that cover what a seed can be: ASCII, two- and three-byte UTF-8, astral-plane
 * pairs, and unpaired surrogates (which Node encodes as U+FFFD). Lengths run past two blocks so
 * every padding case — including a message that ends 55, 56 or 64 bytes into a block — is hit.
 */
function randomInputs(count: number): string[] {
  const random = mulberry32(0x5eed);
  const int = (below: number) => Math.floor(random() * below);
  const inputs: string[] = [];
  for (let n = 0; n < count; n++) {
    const length = int(150);
    let text = '';
    for (let i = 0; i < length; i++) {
      const kind = int(10);
      if (kind < 5) text += String.fromCharCode(0x20 + int(0x5f));
      else if (kind < 6) text += String.fromCharCode(0x80 + int(0x780));
      else if (kind < 8) text += String.fromCharCode(0x800 + int(0xd000 - 0x800));
      else if (kind < 9) text += String.fromCodePoint(0x10000 + int(0x10ffff - 0x10000));
      else text += String.fromCharCode(0xd800 + int(0x800));
    }
    inputs.push(text);
  }
  return inputs;
}

describe('sha256', () => {
  it('matches the FIPS 180-4 test vectors', () => {
    expect(toHex(sha256Utf8(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(toHex(sha256Utf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(toHex(sha256Utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('is byte-identical to node:crypto over 1,000 random inputs', () => {
    const inputs = randomInputs(1_000);
    for (const text of inputs) {
      expect(toHex(sha256Utf8(text)), JSON.stringify(text)).toBe(nodeSha256(text));
    }
  });

  it('is byte-identical at every padding boundary', () => {
    for (let length = 0; length <= 200; length++) {
      const text = 'x'.repeat(length);
      expect(toHex(sha256Utf8(text)), `length ${String(length)}`).toBe(nodeSha256(text));
    }
  });

  it('hashes raw bytes the same way node:crypto does', () => {
    const random = mulberry32(7);
    for (let n = 0; n < 100; n++) {
      const bytes = Uint8Array.from({ length: Math.floor(random() * 300) }, () =>
        Math.floor(random() * 256),
      );
      expect(toHex(sha256(bytes))).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
});

describe('utf8Encode', () => {
  it('encodes exactly as Buffer.from(text, "utf8") does, lone surrogates included', () => {
    for (const text of randomInputs(1_000)) {
      expect([...utf8Encode(text)], JSON.stringify(text)).toEqual([...Buffer.from(text, 'utf8')]);
    }
  });
});

describe('rng seeding after the port', () => {
  it('derives the same PRNG state and seed hash as the node:crypto version', () => {
    const seeds = [
      ...randomInputs(1_000),
      'm2-1',
      'soak-417',
      'm5-replay-fixture',
      'nightly-d-674',
    ];
    for (const seed of seeds) {
      expect(seedState(seed), JSON.stringify(seed)).toEqual(nodeSeedState(seed));
      expect(seedHash(seed)).toBe(nodeSha256(seed));
    }
  });
});
