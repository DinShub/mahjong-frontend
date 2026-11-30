/**
 * The host globals the pure code (`contracts/`, `engine/`, `bots/`, `coach/`) may use.
 *
 * `tsconfig.pure.json` compiles that code with no DOM lib and no Node types, so anything not in the
 * ECMAScript library has to be named here — and is only named here if the page, the coach worker
 * and Node all provide it. Adding a line to this file is a decision about the pure boundary
 * (`SPEC.md` §5.2), not a way round it.
 *
 * - `setTimeout` / `clearTimeout`: bot pacing (`bots/seat-agent.ts`). The handle is opaque because
 *   it is a number in the browser and an object in Node.
 */

declare function setTimeout(callback: () => void, ms?: number): unknown;
declare function clearTimeout(handle: unknown): void;
