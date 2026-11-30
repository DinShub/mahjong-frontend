# core/server-contracts — scheduled for deletion

The contract files that only the multiplayer server used: `auth`, `protocol`, `stats` and the zod
`schemas` built from them. They were synced from `mahjong-backend` until 2026-11 and are frozen at
the backend's tag `v1-multiplayer-final`.

They are **not** part of the trainer's contract (`src/contracts/`, `SPEC.md` §4 E2). They are kept
here, outside the pure boundary, only because client code that has not been removed yet still
imports them:

| Importer                                                         | Removed by                 |
| ---------------------------------------------------------------- | -------------------------- |
| `core/socket`, `core/auth`, `core/config`, lobby, table, profile | M0.15 (delete server code) |
| `features/game/state/game.store.ts` (`Ack`, `RATE_LIMITS`)       | M0.12 (`LocalTable` feed)  |
| `features/replay/*` (`ReplayLog`, `replayLogSchema`)             | M4.7 (review screen)       |

Do not add anything here and do not import it from new code. When the last importer is gone,
delete the folder.
