/**
 * `test-fixtures/` is exactly what the engine produces today.
 *
 * Spec: `SPEC.md` §4 E5; `TASKS.md` M0.8 — *"Keep `test-fixtures/` as engine regression fixtures;
 * drop the emit/sync scripts."*
 *
 * The wire fixtures are the reference the render layer's event fold, the replay viewer and the
 * game e2e are all tested against. They used to be emitted by the backend and synced here, with a
 * drift check on each side. With the engine in this repo, one test does both jobs: it rebuilds
 * every file from `test/bots/fixtures/` through the engine and requires the committed copy to match
 * byte for byte. An engine change that alters what a client would see fails here first, by name.
 *
 * When such a change is intended (an M1 rules fix, say), regenerate and review the diff:
 *
 *   UPDATE_FIXTURES=1 npx vitest run test/fixtures
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { loadFixtures } from '../bots/fixtures.js';
import { buildWireFixtureFiles } from './wire-fixtures.js';

const WIRE_DIR = fileURLToPath(new URL('../../test-fixtures/', import.meta.url));

/** Committed alongside the fixtures and not built from the engine. */
const NOT_BUILT = new Set(['README.md']);

const expected = buildWireFixtureFiles(loadFixtures());

if (process.env['UPDATE_FIXTURES'] === '1') {
  for (const [name, contents] of expected) writeFileSync(join(WIRE_DIR, name), contents, 'utf8');
}

describe('wire fixtures (test-fixtures/)', () => {
  it('builds one file per engine fixture, plus the replay', () => {
    expect(expected.size).toBe(loadFixtures().length + 1);
    expect(expected.has('replay.json')).toBe(true);
  });

  it.each([...expected.keys()].sort())('%s matches what the engine produces', (name) => {
    const path = join(WIRE_DIR, name);
    expect(existsSync(path), `${name} is missing — run with UPDATE_FIXTURES=1`).toBe(true);
    // Compared as text, not as parsed JSON: the files are committed and reviewed as diffs, so a
    // change in their layout is a change worth seeing.
    const committed = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    expect(committed === expected.get(name), `${name} has drifted from the engine`).toBe(true);
  });

  it('holds nothing the engine did not build', () => {
    const extra = readdirSync(WIRE_DIR).filter(
      (name) => !expected.has(name) && !NOT_BUILT.has(name),
    );
    expect(extra).toEqual([]);
  });
});
