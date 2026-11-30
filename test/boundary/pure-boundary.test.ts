/**
 * The pure boundary holds: break it and lint or the type-check fails.
 *
 * Spec: `SPEC.md` §5.2 — *"The pure boundary is enforced, not hoped for."* `TASKS.md` M0.10 —
 * *"A deliberate `@angular` import in `src/engine` fails lint, and a DOM global there fails
 * typecheck."*
 *
 * A rule nobody has seen fire is a rule nobody knows is wired up. Each case here hands the real
 * ESLint config, or the real `tsconfig.pure.json`, a probe file that sits inside the boundary and
 * breaks it, and requires the right error. The probes are virtual: nothing is written to `src/`.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const PURE_FOLDERS = ['contracts', 'engine', 'bots', 'coach'] as const;

// ---------------------------------------------------------------------------
// Lint: imports
// ---------------------------------------------------------------------------

const eslint = new ESLint({ cwd: ROOT });

async function restrictedImportErrors(folder: string, source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, {
    filePath: join(ROOT, 'src', folder, '__boundary_probe__.ts'),
  });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === '@typescript-eslint/no-restricted-imports')
    .map((message) => message.message);
}

describe('pure boundary — lint', () => {
  it.each(PURE_FOLDERS)('rejects an @angular import in src/%s', async (folder) => {
    const errors = await restrictedImportErrors(
      folder,
      "import { Injectable } from '@angular/core';\n\nexport const probe = Injectable;\n",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/may not depend on Angular/);
  });

  it.each([
    ["import { SettingsService } from '@core/settings/settings.service';", 'an @core alias'],
    [
      "import type { GameStore } from '@features/game/state/game.store';",
      'a type-only @features alias',
    ],
    ["import { TileComponent } from '../app/shared/tiles/tile.component';", 'a relative path'],
    ["import { environment } from '@env';", 'the environment'],
  ])('rejects %s (%s) in src/engine', async (line) => {
    const errors = await restrictedImportErrors('engine', `${line}\n\nexport const probe = 1;\n`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/may not import from src\/app/);
  });

  it('rejects a Node built-in in src/engine', async () => {
    const errors = await restrictedImportErrors(
      'engine',
      "import { createHash } from 'node:crypto';\n\nexport const probe = createHash;\n",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/no Node built-ins/);
  });

  it('accepts the imports the pure code is allowed', async () => {
    const errors = await restrictedImportErrors(
      'engine',
      [
        "import { TILE_COUNT } from '@contracts/tiles.js';",
        "import { prng } from './rng.js';",
        "import { applyAction } from './apply.js';",
        '',
        'export const probe = [TILE_COUNT, prng, applyAction];',
        '',
      ].join('\n'),
    );
    expect(errors).toEqual([]);
  });

  it('does not apply to the app', async () => {
    const [result] = await eslint.lintText(
      "import { Injectable } from '@angular/core';\n\nexport const probe = Injectable;\n",
      { filePath: join(ROOT, 'src/app/core/__boundary_probe__.ts') },
    );
    const restricted = (result?.messages ?? []).filter(
      (message) => message.ruleId === '@typescript-eslint/no-restricted-imports',
    );
    expect(restricted).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Type-check: globals
// ---------------------------------------------------------------------------

const config = ts.getParsedCommandLineOfConfigFile(
  join(ROOT, 'tsconfig.pure.json'),
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  },
);

/** Type-check one virtual file in `src/engine/` under the pure config; return its error codes. */
function pureTypeErrors(source: string): { code: number; text: string }[] {
  if (config === undefined) throw new Error('tsconfig.pure.json did not parse');
  const probe = join(ROOT, 'src/engine/__boundary_probe__.ts').replace(/\\/g, '/');
  const globals = join(ROOT, 'types/pure-globals.d.ts').replace(/\\/g, '/');

  const host = ts.createCompilerHost(config.options);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (file) => (file.replace(/\\/g, '/') === probe ? source : readFile(file));
  host.fileExists = (file) => file.replace(/\\/g, '/') === probe || ts.sys.fileExists(file);
  host.getSourceFile = (file, language, onError, shouldCreate) =>
    file.replace(/\\/g, '/') === probe
      ? ts.createSourceFile(file, source, language)
      : getSourceFile(file, language, onError, shouldCreate);

  const program = ts.createProgram({
    rootNames: [globals, probe],
    options: { ...config.options, noEmit: true },
    host,
  });
  const file = program.getSourceFile(probe);
  return ts
    .getPreEmitDiagnostics(program, file)
    .filter((diagnostic) => diagnostic.file?.fileName.replace(/\\/g, '/') === probe)
    .map((diagnostic) => ({
      code: diagnostic.code,
      text: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    }));
}

describe('pure boundary — type-check', () => {
  it.each([
    ['document', 'export const probe = document.title;\n'],
    ['window', 'export const probe = window.innerWidth;\n'],
    ['localStorage', "export const probe = localStorage.getItem('k');\n"],
    ['process', 'export const probe = process.env;\n'],
    ['Buffer', "export const probe = Buffer.from('x');\n"],
  ])('rejects the %s global in src/engine', (name, source) => {
    const errors = pureTypeErrors(source);
    expect(errors.map((error) => error.text).join('\n')).toContain(`Cannot find name '${name}'`);
  });

  it('accepts the ECMAScript library and the timers every host has', () => {
    const errors = pureTypeErrors(
      [
        'const handle = setTimeout(() => undefined, 10);',
        'clearTimeout(handle);',
        'export const probe = [new Map<string, number>(), 2n ** 64n, [1, 2].at(-1), handle];',
        '',
      ].join('\n'),
    );
    expect(errors).toEqual([]);
  });

  it('is configured without the DOM lib and without ambient types', () => {
    expect(config?.options.lib?.map((lib) => lib.toLowerCase())).toEqual(['lib.es2023.d.ts']);
    expect(config?.options.types).toEqual([]);
    expect(dirname(config?.options.configFilePath as string)).toBe(
      ROOT.replace(/\\/g, '/').replace(/\/$/, ''),
    );
  });
});
