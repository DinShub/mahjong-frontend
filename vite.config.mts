/// <reference types="vitest" />
import { fileURLToPath } from 'node:url';

import angular from '@analogjs/vite-plugin-angular';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url)).replace(/\\/g, '/');

/**
 * Mirrors the `paths` in tsconfig.json — vitest does not read them.
 *
 * The pure code was written for NodeNext, so its imports carry explicit `.js` extensions
 * (`@contracts/tiles.js`). Each alias therefore has a `.js` → `.ts` form as well as a plain prefix
 * form, exactly as the backend's vitest config did.
 */
function alias(prefix: string, dir: string) {
  return [
    { find: new RegExp(`^${prefix}/(.*)\\.js$`), replacement: `${root}${dir}/$1.ts` },
    { find: new RegExp(`^${prefix}/`), replacement: `${root}${dir}/` },
  ];
}

const aliases = [
  { find: /^@contracts$/, replacement: `${root}src/contracts/index.ts` },
  ...alias('@contracts', 'src/contracts'),
  ...alias('@engine', 'src/engine'),
  ...alias('@bots', 'src/bots'),
  ...alias('@coach', 'src/coach'),
  ...alias('@core', 'src/app/core'),
  ...alias('@features', 'src/app/features'),
  ...alias('@shared', 'src/app/shared'),
];

/** Files the Angular compiler handles: the app and the test setup. */
function isAppSource(id: string): boolean {
  const path = id.replace(/\\/g, '/');
  return path.startsWith(`${root}src/app/`) || path === `${root}src/test-setup.ts`;
}

export default defineConfig({
  resolve: { alias: aliases },
  test: {
    reporters: ['default'],
    projects: [
      {
        // The Angular app: components, stores, services. jsdom, with the TestBed set up.
        //
        // The Angular compiler only sees `src/app/`. The pure code an app spec imports is compiled
        // by plain esbuild, exactly as in the `pure` project: if the two projects compiled the same
        // file differently, v8 coverage would merge two shapes of it and count every function twice.
        plugins: [angular({ transformFilter: (_code, id) => isAppSource(id) })],
        // …and esbuild compiles only what Angular does not, so the app's files are compiled once.
        esbuild: {
          target: 'es2022',
          exclude: [/[\\/]src[\\/]app[\\/]/, /test-setup\.ts$/],
        },
        resolve: { alias: aliases },
        test: {
          name: 'app',
          globals: true,
          environment: 'jsdom',
          setupFiles: ['src/test-setup.ts'],
          include: ['src/app/**/*.spec.ts'],
        },
      },
      {
        // The pure code and its tooling, in Node: contracts, engine, bots, coach; the corpus
        // replay, the bot harness and the rare-situation fixtures under `test/`. No Angular, no
        // DOM — the same environment the corpus gate and the soak run in.
        resolve: { alias: aliases },
        test: {
          name: 'pure',
          globals: false,
          environment: 'node',
          include: [
            'src/contracts/**/*.spec.ts',
            'src/engine/**/*.spec.ts',
            'src/bots/**/*.spec.ts',
            'src/coach/**/*.spec.ts',
            'test/**/*.test.ts',
          ],
          /**
           * From the backend: the engine's property tests replay whole games and cross-check
           * hundreds of hands against brute-force references. Deterministic and bounded, but the
           * slowest sit close enough to vitest's 5 s default to fail intermittently under coverage
           * on a slow machine. A timeout here means "the machine is slow", never "the test found
           * something", so it is set to fire only on a genuine hang.
           *
           * [S03] 60 s, from 30. On the GitHub runner under coverage one bot hanchan takes about
           * 25 s, so the harness's whole-game tests sat a few seconds from the old limit.
           */
          testTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov'],
      include: [
        'src/app/**/*.ts',
        'src/contracts/**/*.ts',
        'src/engine/**/*.ts',
        'src/bots/**/*.ts',
        'src/coach/**/*.ts',
      ],
      exclude: [
        'src/**/*.spec.ts',
        'src/**/index.ts',
        'src/**/testkit.ts',
        // Frozen server-only contracts, kept until their importers are deleted (M0.15, M4.7).
        'src/app/core/server-contracts/**',
        // Test-only: the loader for the wire fixtures in test-fixtures/.
        'src/app/features/game/state/fixtures.ts',
      ],
      /**
       * A global floor, and a high bar on the parts that would be wrong *silently*.
       *
       * The screens are covered by Playwright, which is the right level for them: a component
       * test that a board renders four seat zones proves less than a browser playing a hand. What
       * unit tests are for here is the logic a screenshot cannot check — the event fold, the
       * pacing queue, which tile of a meld is rotated, and which of `prompt.options` becomes a
       * button. Those are held to 90%.
       *
       * The engine and contract bars are the backend's, carried over with the code: the engine is
       * the project's correctness risk, and the coach is only as right as it is.
       */
      thresholds: {
        statements: 70,
        branches: 70,
        functions: 60,
        lines: 70,
        'src/contracts/**': {
          statements: 90,
          branches: 85,
          functions: 90,
          lines: 90,
        },
        'src/engine/**': {
          statements: 95,
          branches: 90,
          functions: 95,
          lines: 95,
        },
        // [S04] The coach grades the learner; a verdict that is silently wrong is the failure that
        // matters. Set just under where M2 left it (96.6 / 86.2 / 92.7).
        'src/coach/**': {
          statements: 95,
          branches: 85,
          functions: 90,
          lines: 95,
        },
        'src/app/features/game/state/**': {
          statements: 90,
          branches: 85,
          functions: 90,
          lines: 90,
        },
        'src/app/features/game/render/meld-layout.ts': {
          statements: 90,
          branches: 80,
          functions: 90,
          lines: 90,
        },
        'src/app/features/game/input/action-slots.ts': {
          statements: 90,
          branches: 75,
          functions: 90,
          lines: 90,
        },
      },
    },
  },
});
