import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * `contracts/` is pure source shared by the page, the coach worker and Node (corpus gate, soak), so
 * anything it imports must resolve in all three. Its own siblings — nothing else, ever.
 *
 * ESLint and `tsconfig.pure.json` enforce the wider pure boundary as well; this test is the belt to
 * those braces, and it fails without needing the linter to run.
 *
 * Ported from the backend, where the rule was "zod and its own siblings" because the folder was
 * emitted to the frontend. The server-only modules that needed zod stayed behind (`SPEC.md` §4 E2).
 */
const contractsDir = fileURLToPath(new URL('.', import.meta.url));

const ALLOWED_PACKAGES = new Set<string>();

const IMPORT_PATTERN = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/g;
const BARE_IMPORT_PATTERN = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const REQUIRE_PATTERN = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;

async function contractFiles(): Promise<string[]> {
  const entries = await readdir(contractsDir, { withFileTypes: true });
  return entries
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'),
    )
    .map((entry) => entry.name)
    .sort();
}

function specifiersOf(source: string): string[] {
  const found: string[] = [];
  for (const pattern of [
    IMPORT_PATTERN,
    BARE_IMPORT_PATTERN,
    DYNAMIC_IMPORT_PATTERN,
    REQUIRE_PATTERN,
  ]) {
    pattern.lastIndex = 0;
    let match = pattern.exec(source);
    while (match !== null) {
      if (match[1] !== undefined) found.push(match[1]);
      match = pattern.exec(source);
    }
  }
  return found;
}

describe('contracts isolation', () => {
  it('has the four shared modules plus the barrel, and none of the server-only ones', async () => {
    expect(await contractFiles()).toEqual([
      'actions.ts',
      'index.ts',
      'project.ts',
      'tiles.ts',
      'views.ts',
    ]);
  });

  it('imports nothing but its own siblings', async () => {
    for (const file of await contractFiles()) {
      const source = await readFile(path.join(contractsDir, file), 'utf8');
      for (const specifier of specifiersOf(source)) {
        const isSibling = specifier.startsWith('./');
        const isAllowedPackage = ALLOWED_PACKAGES.has(specifier);
        expect(
          isSibling || isAllowedPackage,
          `${file} imports "${specifier}", which is not a sibling`,
        ).toBe(true);
      }
    }
  });

  it('uses explicit .js extensions so the sources resolve as ESM in Node', async () => {
    for (const file of await contractFiles()) {
      const source = await readFile(path.join(contractsDir, file), 'utf8');
      for (const specifier of specifiersOf(source)) {
        if (!specifier.startsWith('./')) continue;
        expect(
          specifier.endsWith('.js'),
          `${file} imports "${specifier}" without a .js extension`,
        ).toBe(true);
      }
    }
  });
});
