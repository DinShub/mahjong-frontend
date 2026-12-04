#!/usr/bin/env node
/**
 * The dependency audit gate (TASKS M6.9; audit cards OPS-04 and TEST-05; SPEC.md A29).
 *
 * `npm audit --audit-level=high` alone could not be a gate in S08: the Angular 19 tree carried
 * advisories that only an Angular major upgrade cleared (A29), so it would have failed every run and
 * been ignored — the state CI was in before M6, `continue-on-error: true`. This gate fails on what is
 * *new* instead. **[L.9]** Angular 22 cleared every one of them and the list is empty, so today any
 * high or critical advisory fails CI until it is fixed or listed here with its reason:
 *
 * - every high or critical advisory must be listed in `audit-allowlist.json`, with its reason;
 * - a **runtime** entry (an advisory in the shipped bundle) carries a `guard`, a pattern for the API
 *   the advisory needs. The reason it does not apply is that the app never calls that API, so the
 *   gate searches `src/` for it and fails if it appears;
 * - a **dev** entry must not show up in `npm audit --omit=dev`: a dev-only reason cannot excuse code
 *   that ships;
 * - an entry the audit no longer reports fails too, so the list shrinks as fixes land;
 * - after the list's `until` date the whole list fails, until someone reviews it again.
 *
 * Usage: `npm run audit:gate`. Set `AUDIT_JSON` and `AUDIT_PROD_JSON` to saved `npm audit --json`
 * output to run it offline (the tests do).
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BLOCKING = new Set(['high', 'critical']);

/** `npm audit --json`, from a saved file when one is named. npm exits non-zero when it finds any. */
function audit(args, savedEnv) {
  const saved = process.env[savedEnv];
  if (saved) return JSON.parse(readFileSync(saved, 'utf8'));
  // Under `npm run`, npm names its own CLI: run that with this Node, no shell. Otherwise (a bare
  // `node scripts/audit-gate.mjs`), `npm` from the PATH; Windows needs a shell for `npm.cmd`.
  const cli = process.env['npm_execpath'];
  const options = { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
  const run =
    cli && /\.c?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, 'audit', '--json', ...args], options)
      : spawnSync('npm', ['audit', '--json', ...args], {
          ...options,
          shell: process.platform === 'win32',
        });
  if (run.stdout.trim() === '') {
    throw new Error(`npm audit printed nothing (exit ${String(run.status)}): ${run.stderr}`);
  }
  const report = JSON.parse(run.stdout);
  if (report.error) throw new Error(`npm audit failed: ${JSON.stringify(report.error)}`);
  return report;
}

/** Every blocking advisory in a report, as `package GHSA-…` → its title. */
export function blockingAdvisories(report) {
  const found = new Map();
  for (const entry of Object.values(report.vulnerabilities ?? {})) {
    for (const via of entry.via) {
      if (typeof via === 'string' || !BLOCKING.has(via.severity)) continue;
      const id = String(via.url).split('/').pop();
      found.set(`${via.name} ${id}`, `${via.severity}: ${via.title}`);
    }
  }
  return found;
}

/** Every `.ts`, `.scss` and `.html` file under `dir`. */
function sourceFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(ts|scss|html)$/.test(name) && !/\.spec\.ts$/.test(name)) files.push(path);
  }
  return files;
}

/**
 * Check the reports against the allowlist. Pure apart from reading `src/` for the guards, so the
 * tests can hand it reports and a list. Returns the problems, one line each; none means pass.
 */
export function check({ all, prod, list, today, sources }) {
  const problems = [];
  const allFound = blockingAdvisories(all);
  const prodFound = blockingAdvisories(prod);
  const listed = new Map();
  for (const scope of ['runtime', 'dev']) {
    for (const entry of list[scope] ?? []) {
      for (const id of entry.ids) listed.set(`${entry.package} ${id}`, { scope, entry });
    }
  }

  // [L.9] An empty list excuses nothing, so it has nothing to fall due. The date still has to be
  // well-formed, so the first entry added later meets a stale date at once and sets a new one.
  if (typeof list.until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(list.until)) {
    problems.push('audit-allowlist.json has no `until` date (YYYY-MM-DD).');
  } else if (listed.size > 0 && today > list.until) {
    problems.push(
      `audit-allowlist.json was due for review on ${list.until}: review every entry, then move the date.`,
    );
  }

  for (const [key, title] of allFound) {
    const known = listed.get(key);
    if (known === undefined) {
      problems.push(`New advisory, not reviewed: ${key} (${title}).`);
      continue;
    }
    if (known.scope === 'dev' && prodFound.has(key)) {
      problems.push(`${key} is listed as dev-only but ships: it is in \`npm audit --omit=dev\`.`);
    }
  }

  for (const [key] of listed) {
    if (!allFound.has(key)) {
      problems.push(`${key} is listed but no longer reported: delete its entry.`);
    }
  }

  for (const entry of list.runtime ?? []) {
    if (typeof entry.guard !== 'string' || entry.guard === '') {
      problems.push(`Runtime entry ${entry.package} ${entry.ids.join(', ')} has no guard.`);
      continue;
    }
    const pattern = new RegExp(entry.guard);
    for (const [file, text] of sources) {
      if (pattern.test(text)) {
        problems.push(
          `${entry.package} ${entry.ids.join(', ')} is excused because the app never uses ${entry.guard}, but ${file} does.`,
        );
      }
    }
  }

  return problems;
}

function main() {
  const list = JSON.parse(readFileSync(join(ROOT, 'audit-allowlist.json'), 'utf8'));
  const all = audit([], 'AUDIT_JSON');
  const prod = audit(['--omit=dev'], 'AUDIT_PROD_JSON');
  const sources = sourceFiles(join(ROOT, 'src')).map((file) => [
    relative(ROOT, file),
    readFileSync(file, 'utf8'),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const problems = check({ all, prod, list, today, sources });

  const counts = all.metadata?.vulnerabilities ?? {};
  console.log(
    `npm audit: ${String(counts.critical ?? 0)} critical, ${String(counts.high ?? 0)} high, ` +
      `${String(counts.moderate ?? 0)} moderate, ${String(counts.low ?? 0)} low ` +
      `(${String(blockingAdvisories(prod).size)} high or critical in shipped code).`,
  );
  if (problems.length > 0) {
    console.error(`\nAudit gate failed (${String(problems.length)}):`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(
    `Audit gate passed: every high or critical advisory is reviewed (until ${list.until}).`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
