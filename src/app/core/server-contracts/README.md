# core/server-contracts — scheduled for deletion

What is left of the contract files only the multiplayer server used. They were synced from
`mahjong-backend` until 2026-11 and are frozen at the backend's tag `v1-multiplayer-final`.

They are **not** part of the trainer's contract (`src/contracts/`, `SPEC.md` §4 E2). M0.15 (S02)
deleted `auth`, `protocol` and the zod `schemas` with the socket, auth, lobby, table and profile
code that imported them. One file remains, because one importer remains:

| File       | Importer                                     | Removed by           |
| ---------- | -------------------------------------------- | -------------------- |
| `stats.ts` | `features/replay/*` (`ReplayLog`, its hands) | M4.7 (review screen) |

Do not add anything here and do not import it from new code. When the last importer is gone,
delete the folder.
