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
 * The server-only contracts (`auth`, `protocol`, `stats`, `schemas`) are gone: the last of them,
 * `stats.ts` and its `ReplayLog`, went with the review rework (M4.7), which replays a stored game
 * locally instead (`features/game/table/game-log.ts`).
 */

export * from './tiles.js';
export * from './actions.js';
export * from './views.js';
export * from './project.js';
