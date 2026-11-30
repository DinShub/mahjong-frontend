/**
 * The shared vocabulary: tile ids, actions, events, `PlayerView` and the redaction rule.
 *
 * Until 2026-11 this folder was generated from the backend and synced here. Since the single-player
 * pivot (`SPEC.md` §4 E2) it is **source**: edit it here, and nowhere else.
 *
 * Rules for this folder (enforced by `tsconfig.pure.json` and `eslint.config.mjs`):
 * - Pure TypeScript. No DOM, no Node, no Angular: the same files run in the page, in the coach
 *   worker, and in Node for the corpus gate and the soak.
 * - It imports nothing but its own siblings.
 *
 * The server-only contracts (`auth`, `protocol`, `stats`, `schemas`) are not here. They sit in
 * `src/app/core/server-contracts/` until the code that still uses them is deleted (M0.15, M4.7).
 */

export * from './tiles.js';
export * from './actions.js';
export * from './views.js';
export * from './project.js';
