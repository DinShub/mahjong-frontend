/**
 * The coach's analysis run (`TASKS.md` M2.12): every decision of N seeded self-play hands through
 * every analyzer, checked against the engine. See `test/coach/analysis-run.ts` for what is checked.
 *
 *   npm run coach:soak                         1 000 hands, the M2.12 run
 *   npm run coach:soak -- --hands 5000         more
 *   npm run coach:soak -- --seed nightly-7     change the seed prefix
 *
 * Exits 1 if anything threw or disagreed with the engine, printing the seed, hand and step that
 * reproduce it. The efficiency timing printed here is Node's; the §9 budget (< 20 ms) is checked
 * in the browser's worker by `e2e/coach.spec.ts`.
 */

import { runAnalysis } from '../test/coach/analysis-run.js';

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
}

const hands = Number(arg('hands', '1000'));
const seed = arg('seed', 'coach-soak');
if (!Number.isInteger(hands) || hands <= 0) {
  console.error(`--hands must be a positive integer, got ${String(hands)}`);
  process.exit(2);
}

const started = Date.now();
const result = await runAnalysis({ hands, seed });
const seconds = (Date.now() - started) / 1000;

console.log(JSON.stringify({ ...result, seconds }, null, 2));
if (result.failures.length > 0) {
  console.error(`\n${String(result.failures.length)} failure(s). First: ${result.failures[0]!}`);
  process.exit(1);
}
console.log(
  `\nOK: ${String(result.hands)} hands, ${String(result.decisions)} decisions analysed in ${seconds.toFixed(0)} s, nothing threw or disagreed with the engine.`,
);
