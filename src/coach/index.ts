/**
 * The coach: analyzers, verdicts and templates. Pure TypeScript (`SPEC.md` §5.2): it runs in the
 * coach worker, in Node under vitest, and anywhere else the engine does.
 *
 * Every analyzer takes a `PlayerView` and nothing else (A15), and every verdict is computed here,
 * never by Claude (A5).
 */

export * from './constants.js';
export * from './verdict.js';
export * from './notation.js';
export * from './position.js';
export * from './unseen.js';
export * from './hand.js';
export * from './efficiency.js';
export * from './waits.js';
export * from './scoring.js';
export * from './defense.js';
export * from './decisions.js';
export * from './game.js';
export * from './templates.js';
export * from './voice.js';
export * from './selfplay.js';
export * from './drill.js';
export * from './drill-grade.js';
export * from './one-suit.js';
export * from './generator.js';
export * from './srs.js';
export * from './skill.js';
export * from './curated.js';
export * from './protocol.js';
export * from './client.js';
