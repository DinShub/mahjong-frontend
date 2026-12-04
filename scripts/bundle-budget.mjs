#!/usr/bin/env node
/**
 * The performance budget, enforced by the build (TASKS M6.8; audit card OPS-05; docs/08 §8;
 * `SPEC.md` A31): **the JavaScript any route needs on a first visit is under 350 KB gzipped.**
 *
 * `angular.json`'s `initial` budget measures the eagerly loaded chunks, raw. That is not the
 * number the spec sets: every screen is a lazy route, so what a first visit to a screen downloads
 * is the initial chunks *and* that route's chunk, with everything each imports statically. This
 * reads the build's own chunk graph — esbuild's metafile, `dist/frontend/browser-stats.json`, which
 * the production configuration writes (`statsJson`; Angular 19 named it `stats.json`, see
 * {@link STATS_FILES}) — and, for each route (each lazily loaded
 * `*.component.ts` under `src/app/features/`), follows it from `src/main.ts`, the polyfills and the
 * route's component through every static import, gzips each file the build wrote, and fails when
 * any route reaches the budget. A lazy import (another route, the Claude SDK, the import parser)
 * is not followed: the screen does not wait for it.
 *
 * **[S08]** Every route, not the home route alone: docs/08 §8 names the game route, which carries
 * the engine and the board, and TASKS M6.8 names home. And the home and game routes must both be
 * found, so a renamed file cannot quietly drop the heaviest route from the check.
 *
 * Run by `npm run build`, and by the deploy after its own `ng build`, so neither can ship a
 * regression the spec would reject.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** 350 KB, in bytes as the spec writes them (1 KB = 1000 bytes: the stricter reading). */
export const BUDGET_BYTES = 350_000;

/** The routes that must be in the build for the check to mean anything. */
export const REQUIRED_ROUTES = [
  'src/app/features/home/home.component.ts',
  'src/app/features/game/game.component.ts',
];

/**
 * **[L.9]** Where the metafile is, newest name first: Angular 22's builder writes
 * `browser-stats.json` (one per platform); Angular 19 wrote `stats.json`. Same esbuild format.
 */
export const STATS_FILES = ['browser-stats.json', 'stats.json'];

/** The home route: kept for the one-route measurement a caller may still ask for. */
export const ROUTE_ENTRY = REQUIRED_ROUTES[0];

const INITIAL_ENTRIES = (entryPoint) =>
  entryPoint === 'src/main.ts' || entryPoint.startsWith('angular:polyfills');

const IS_ROUTE = (entryPoint) =>
  entryPoint.startsWith('src/app/features/') && entryPoint.endsWith('.component.ts');

const jsOutputs = (metafile) =>
  Object.entries(metafile.outputs ?? {}).filter(([file]) => file.endsWith('.js'));

/** Every route's component file the build made a chunk for, sorted. */
export function routeEntries(metafile) {
  return jsOutputs(metafile)
    .map(([, output]) => output.entryPoint)
    .filter((entry) => typeof entry === 'string' && IS_ROUTE(entry))
    .sort();
}

/**
 * Every JS output a route loads before it can draw: the entry chunks and the route's chunk, then
 * each static import of each, transitively. Throws when an entry is missing, so a renamed file
 * cannot quietly shrink the measurement to nothing.
 */
export function routeFiles(metafile, routeEntry = ROUTE_ENTRY) {
  const outputs = jsOutputs(metafile);
  const starts = outputs.filter(
    ([, output]) =>
      typeof output.entryPoint === 'string' &&
      (INITIAL_ENTRIES(output.entryPoint) || output.entryPoint === routeEntry),
  );
  const found = new Set(starts.map(([, output]) => output.entryPoint));
  if (!found.has('src/main.ts')) throw new Error('the build has no chunk for src/main.ts');
  if (!found.has(routeEntry)) throw new Error(`the build has no chunk for ${routeEntry}`);

  const byFile = new Map(outputs);
  const files = new Set();
  const queue = starts.map(([file]) => file);
  while (queue.length > 0) {
    const file = queue.pop();
    if (files.has(file)) continue;
    files.add(file);
    for (const imported of byFile.get(file)?.imports ?? []) {
      if (imported.kind === 'import-statement' && !files.has(imported.path))
        queue.push(imported.path);
    }
  }
  return [...files].sort();
}

/** Raw and gzipped size of each file; `read` returns its bytes. */
export function measure(files, read) {
  const rows = files.map((file) => {
    const bytes = read(file);
    return { file, raw: bytes.length, gzip: gzipSync(bytes, { level: 6 }).length };
  });
  rows.sort((a, b) => b.gzip - a.gzip);
  const total = rows.reduce((sum, row) => sum + row.gzip, 0);
  return { rows, total };
}

/**
 * Each route's first-load total, heaviest first, and whether it is within the budget: strictly
 * under it (A31: "at or above" fails). Throws when a required route has no chunk.
 */
export function checkRoutes(metafile, read, budget = BUDGET_BYTES) {
  const entries = routeEntries(metafile);
  for (const required of REQUIRED_ROUTES) {
    if (!entries.includes(required)) throw new Error(`the build has no chunk for ${required}`);
  }
  const sizes = new Map();
  const gzipOf = (file) => {
    if (!sizes.has(file)) sizes.set(file, measure([file], read).total);
    return sizes.get(file);
  };
  return entries
    .map((route) => {
      const files = routeFiles(metafile, route);
      const total = files.reduce((sum, file) => sum + gzipOf(file), 0);
      return { route, files: files.length, total, within: total < budget };
    })
    .sort((a, b) => b.total - a.total);
}

const kb = (bytes) => `${(bytes / 1000).toFixed(1)} KB`;

function main() {
  const dist = join(process.cwd(), 'dist', 'frontend');
  const stats = STATS_FILES.map((name) => join(dist, name)).find((path) => existsSync(path));
  if (stats === undefined) {
    console.error(
      `No ${STATS_FILES.join(' or ')} in ${dist}: build with the production configuration first (it writes the chunk graph).`,
    );
    process.exit(1);
  }
  const metafile = JSON.parse(readFileSync(stats, 'utf8'));
  const browser = join(dist, 'browser');
  const read = (file) => {
    const direct = join(browser, file);
    return readFileSync(existsSync(direct) ? direct : join(browser, basename(file)));
  };
  const routes = checkRoutes(metafile, read);

  for (const { route, files, total, within } of routes) {
    const name = route.replace('src/app/features/', '').replace('.component.ts', '');
    console.log(
      `  ${name.padEnd(34)} ${String(files).padStart(3)} files ${kb(total).padStart(10)} gzip${within ? '' : '  OVER'}`,
    );
  }
  const over = routes.filter((route) => !route.within);
  console.log(
    `Route JS on a first visit: ${String(routes.length)} routes, the heaviest ${kb(routes[0].total)} gzipped — ${over.length === 0 ? 'every route within' : `${String(over.length)} OVER`} the ${kb(BUDGET_BYTES)} budget (OPS-05, A31).`,
  );
  if (over.length > 0) process.exit(1);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) main();
