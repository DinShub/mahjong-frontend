import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * TASKS M6.10 (`SPEC.md` E14, audit card OPS-13): *"An asset in the tree with no row here is a
 * release blocker, not a to-do"* (`ASSETS.md`). Everything under `public/` is copied into the build
 * as is, so each file there must be named in the register, and each licence the register points at
 * must be in the repository.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REGISTER = readFileSync(join(ROOT, 'ASSETS.md'), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** How the register names a shipped file: its path under `public/`, or a `{a,b}` family of them. */
function named(file: string): boolean {
  if (REGISTER.includes(file)) return true;
  // `fonts/mplus-rounded-1c-{500,700,800}.woff2`
  for (const [, before, choices, after] of REGISTER.matchAll(/([\w/.-]*)\{([\w,]+)\}([\w.-]*)/g)) {
    if (choices!.split(',').some((choice) => file.endsWith(`${before!}${choice}${after!}`))) {
      return true;
    }
  }
  return false;
}

describe('the asset register (ASSETS.md)', () => {
  const shipped = files(join(ROOT, 'public')).map((path) =>
    relative(join(ROOT, 'public'), path).split(sep).join('/'),
  );

  it('ships something, and names every file that ships from public/', () => {
    expect(shipped.length).toBeGreaterThan(3);
    expect(shipped.filter((file) => !named(file))).toEqual([]);
  });

  it('keeps every licence it points at in the repository', () => {
    for (const licence of [
      'vendor/riichi-mahjong-tiles/LICENSE.md',
      'vendor/m-plus-rounded-1c/OFL.txt',
    ]) {
      expect(REGISTER).toContain(licence);
      expect(readFileSync(join(ROOT, licence), 'utf8').length).toBeGreaterThan(100);
    }
  });

  it('ships no scaffold placeholder', () => {
    expect(shipped).not.toContain('favicon.ico');
  });
});
