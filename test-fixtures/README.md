# test-fixtures — built from the engine, do not hand-edit

Wire-form recordings of real hands. Each file is one hand from `test/bots/fixtures/` — a rare
situation the bot soak found — replayed through the engine and projected for a single seat:

- `snapshot` — the `PlayerView` at the start of the hand.
- `steps` — the projected events in order, with the prompts that seat was offered interleaved
  at the points it had to decide, and the answer it gave.
- `final` — the `PlayerView` after the last action.

`final` is what makes these worth having: the render layer's event fold is checked against the
engine's own state rather than against a literal somebody typed. The engine producing it is the one
held to the 12 009-hand conformance gate.

`replay.json` is a whole tonpuusen, unredacted, for the replay viewer.

`test/fixtures/wire-fixtures.test.ts` rebuilds every file here from the engine on each test run and
fails if a committed file differs. To regenerate after an intended engine change, run
`UPDATE_FIXTURES=1 npx vitest run test/fixtures` and review the diff.

Until 2026-11 these were emitted by `mahjong-backend` and copied in with `sync:fixtures`; that
pipeline is gone now that the engine lives in this repo (`SPEC.md` §4 E5).
