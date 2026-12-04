import { describe, expect, it } from 'vitest';

// @ts-expect-error — a plain-JS build script with no declarations; its exports are tested here.
import * as budget from '../../scripts/bundle-budget.mjs';

/**
 * TASKS M6.8 (OPS-05; A31): the build measures the JS each route needs — the initial chunks and
 * the route chunk, through every static import, never a lazy one — and fails at 350 KB gzipped.
 */
interface Output {
  entryPoint?: string;
  imports: { path: string; kind: string }[];
}
interface Metafile {
  outputs: Record<string, Output>;
}

const {
  BUDGET_BYTES,
  REQUIRED_ROUTES,
  ROUTE_ENTRY,
  checkRoutes,
  measure,
  routeEntries,
  routeFiles,
} = budget as {
  BUDGET_BYTES: number;
  REQUIRED_ROUTES: string[];
  ROUTE_ENTRY: string;
  routeEntries: (metafile: Metafile) => string[];
  routeFiles: (metafile: Metafile, routeEntry?: string) => string[];
  measure: (
    files: string[],
    read: (file: string) => Buffer,
  ) => { rows: { file: string; raw: number; gzip: number }[]; total: number };
  checkRoutes: (
    metafile: Metafile,
    read: (file: string) => Buffer,
    budget?: number,
  ) => { route: string; files: number; total: number; within: boolean }[];
};

const GAME = 'src/app/features/game/game.component.ts';

const at = (path: string) => ({ path, kind: 'import-statement' });
const lazy = (path: string) => ({ path, kind: 'dynamic-import' });

const METAFILE: Metafile = {
  outputs: {
    'main.js': {
      entryPoint: 'src/main.ts',
      imports: [at('core.js'), lazy('home.js'), lazy('game.js')],
    },
    'polyfills.js': { entryPoint: 'angular:polyfills:angular:polyfills', imports: [] },
    'core.js': { imports: [at('shared.js')] },
    'shared.js': { imports: [at('core.js')] },
    'home.js': {
      entryPoint: ROUTE_ENTRY,
      imports: [at('shared.js'), at('home-dep.js'), lazy('sdk.js')],
    },
    'home-dep.js': { imports: [] },
    'game.js': {
      entryPoint: GAME,
      imports: [at('engine.js')],
    },
    'engine.js': { imports: [] },
    'sdk.js': { entryPoint: 'node_modules/@anthropic-ai/sdk/index.mjs', imports: [] },
    'styles.css': { imports: [] },
    'main.js.map': { imports: [] },
  },
};

describe('the home route budget (OPS-05)', () => {
  it('is 350 KB, as the spec writes it', () => {
    expect(BUDGET_BYTES).toBe(350_000);
    expect(ROUTE_ENTRY).toBe('src/app/features/home/home.component.ts');
  });

  it('follows static imports from main, the polyfills and the home chunk, and no lazy one', () => {
    expect(routeFiles(METAFILE)).toEqual([
      'core.js',
      'home-dep.js',
      'home.js',
      'main.js',
      'polyfills.js',
      'shared.js',
    ]);
  });

  it('refuses to measure a build with no home chunk, or no main', () => {
    const { 'home.js': _home, ...noHome } = METAFILE.outputs;
    expect(() => routeFiles({ outputs: noHome })).toThrow(/no chunk for src\/app\/features\/home/);
    const { 'main.js': _main, ...noMain } = METAFILE.outputs;
    expect(() => routeFiles({ outputs: noMain })).toThrow(/no chunk for src\/main\.ts/);
  });

  it('sums gzipped sizes, largest first', () => {
    const files: Record<string, Buffer> = {
      'a.js': Buffer.from('x'.repeat(10_000)),
      'b.js': Buffer.from(
        Array.from({ length: 4000 }, (_, i) => String((i * 7919) % 1009)).join(','),
      ),
    };
    const { rows, total } = measure(Object.keys(files), (file) => files[file]!);
    expect(rows.map((row) => row.file)).toEqual(['b.js', 'a.js']);
    expect(rows[1]!.raw).toBe(10_000);
    expect(rows[1]!.gzip).toBeLessThan(200);
    expect(total).toBe(rows[0]!.gzip + rows[1]!.gzip);
  });

  describe('[S08, A31] every route', () => {
    // Each file's gzipped size is its byte length here: an identity "gzip" by fixed sizes.
    const SIZES: Record<string, number> = {
      'main.js': 100,
      'polyfills.js': 10,
      'core.js': 50,
      'shared.js': 40,
      'home.js': 30,
      'home-dep.js': 20,
      'game.js': 60,
      'engine.js': 90,
      'sdk.js': 500,
    };
    const sized = (budgetFor: Record<string, number>) => {
      const totals = new Map<string, number>();
      const read = (file: string): Buffer => {
        // Incompressible bytes, so the gzipped size grows with the length.
        let seed = file.length * 7919;
        const bytes = Buffer.alloc((budgetFor[file] ?? 0) * 40);
        for (let i = 0; i < bytes.length; i++) {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          bytes[i] = seed >> 16;
        }
        return bytes;
      };
      return { totals, read };
    };

    it('lists each lazily loaded feature component, and only those', () => {
      expect(routeEntries(METAFILE)).toEqual([GAME, ROUTE_ENTRY]);
      expect(REQUIRED_ROUTES).toEqual([ROUTE_ENTRY, GAME]);
    });

    it('measures each route from main, the polyfills and its own chunk', () => {
      const { read } = sized(SIZES);
      const routes = checkRoutes(METAFILE, read, Number.MAX_SAFE_INTEGER);
      expect(routes.map((r) => [r.route, r.files])).toEqual([
        // The game route: main, polyfills, core, shared, game, engine. Heaviest first.
        [GAME, 6],
        [ROUTE_ENTRY, 6],
      ]);
      const total = (files: string[]) =>
        files.reduce((sum, file) => sum + measure([file], read).total, 0);
      expect(routes[0]!.total).toBe(total(routeFiles(METAFILE, GAME)));
      expect(routes[1]!.total).toBe(total(routeFiles(METAFILE, ROUTE_ENTRY)));
      expect(routes.every((r) => r.within)).toBe(true);
    });

    it('fails a route at the budget, not only over it, and only that route', () => {
      const { read } = sized(SIZES);
      const routes = checkRoutes(METAFILE, read, Number.MAX_SAFE_INTEGER);
      const game = routes.find((r) => r.route === GAME)!;
      const home = routes.find((r) => r.route === ROUTE_ENTRY)!;
      expect(game.total).toBeGreaterThan(home.total);
      const atGame = checkRoutes(METAFILE, read, game.total);
      expect(atGame.find((r) => r.route === GAME)!.within).toBe(false);
      expect(atGame.find((r) => r.route === ROUTE_ENTRY)!.within).toBe(true);
      expect(checkRoutes(METAFILE, read, game.total + 1).every((r) => r.within)).toBe(true);
    });

    it('refuses a build without the game route, the heaviest', () => {
      const { 'game.js': _game, ...noGame } = METAFILE.outputs;
      const { read } = sized(SIZES);
      expect(() => checkRoutes({ outputs: noGame }, read)).toThrow(
        /no chunk for .*game\.component/,
      );
    });
  });
});
