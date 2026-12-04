# mahjong-frontend

The **Mahjong Trainer**: a single-player Riichi trainer that runs entirely in the browser. You play
East-only games against three bots, with drills and post-game review to come, judged by a rules
engine that replays 12,009 real Tenhou hands with zero divergence. There is no server, no account
and no login; everything you do is kept in this browser.

The specs live in the parent `mahjong-app` repo: `SPEC.md` (the product and its ASSUMPTIONS) and
`TASKS.md` (the task list, M0…M6). The multiplayer client this repo used to be is frozen at the tag
`v1-multiplayer-final`; its server, `mahjong-backend`, is retired.

Angular 22, **standalone components only**, **signals** for state, `OnPush` everywhere.

## Quick start

Node 22.22.3 or newer (or 24.15+), Angular 22's floor (`engines` in `package.json`).

```bash
npm ci
npm start                # http://localhost:4200
```

**Play** deals an East-only game against three bots. The game is saved after every move, so a
reload — or leaving and pressing **Resume** — picks it up exactly where it was. `/play?seed=abc`
deals a particular seed; the same seed is the same game.

## Scripts

| Script                                 | What                                                             |
| -------------------------------------- | ---------------------------------------------------------------- |
| `npm start`                            | `ng serve` on :4200                                              |
| `npm run build`                        | production bundle into `dist/frontend/browser/`, then the budget |
| `npm run check:budget`                 | each route's first-load JS under 350 KB gzip (SPEC A31)          |
| `npm run audit:gate`                   | `npm audit` against `audit-allowlist.json` (SPEC A29)            |
| `npm run typecheck`                    | `tsc --noEmit` over the app, its specs, e2e, and the pure code   |
| `npm run lint` / `lint:fix`            | eslint (flat config, angular-eslint incl. template a11y rules)   |
| `npm run format` / `format:check`      | prettier                                                         |
| `npm test` / `test:watch` / `test:cov` | vitest: `app` (jsdom + Angular) and `pure` (Node) projects       |
| `npm run e2e` / `e2e:ui`               | Playwright, the real app, three viewports, axe on every screen   |
| `npm run corpus:fetch`                 | download the Tenhou corpus into `test/corpus/cache/` (~20 min)   |
| `npm run corpus:gate`                  | the full conformance gate: ≥ 10 000 hands, zero divergence       |
| `npm run bots:soak`                    | bot self-play with every engine invariant on                     |
| `npm run build:tiles`                  | assemble `public/tiles/traditional.svg` from `vendor/`           |
| `npm run check:tiles`                  | fail if the tile sheet has drifted from the vendored art         |
| `npx tsx scripts/find-e2e-seeds.ts`    | play seeded games headless and report where each situation lies  |

## Layout

```
src/
├── contracts/       tile ids, actions, events, PlayerView, project()     pure TS, source
├── engine/          ported verbatim from mahjong-backend                 pure TS
├── bots/            baseline_v1, seat agent, pacing, knobs               pure TS
test/                corpus replay (+ committed sample), bot harness, fixtures, boundary probes
scripts/             corpus fetch + gate, soak, tile sprite build, e2e seed finder
types/               pure-globals.d.ts — the only host globals the pure code may use
```

**The pure boundary.** `contracts/`, `engine/`, `bots/` (and `coach/`, later) compile under
`tsconfig.pure.json` with no DOM lib and no Node types, and eslint bans `@angular/*`, `src/app/**`
and `node:*` imports there. `test/boundary/pure-boundary.test.ts` proves both rules fire. That is
what lets the same code run in the page, a Web Worker and Node.

```
src/app/
├── core/
│   ├── storage/     IndexedDB `mahjong-trainer`: six stores, migrations, persist()
│   ├── settings/    every preference, in localStorage, schema-versioned
│   ├── i18n/        the ja catalogue; installed before bootstrap
│   ├── sound/       one AudioContext, synthesised effects, two channels
│   ├── layout/      viewport → stage scale, portrait breakpoint
│   ├── time/        the one clock; a test drives it by hand
├── features/
│   ├── home/        the practice hub
│   ├── game/
│   │   ├── table/   LocalTable: the game, in the tab — queue, windows, seats; game-log.ts
│   │   │            replays a stored game for review
│   │   ├── play.service.ts  start, save after every action, resume; hold, flag, take back
│   │   ├── game-coach.service.ts  every human decision graded and stored, its card, the hint
│   │   ├── setup/   the new-game screen: length, bots, coach mode, Fast bots
│   │   ├── coach/   the coach on the stage: the flag and the hint
│   │   ├── state/   the event fold, the pacing queue, seat↔position
│   │   ├── render/  stage, board, seat zones, hands, ponds, melds, centre
│   │   ├── input/   action bar, auto-buttons
│   │   └── overlays/ agari, ryuukyoku, game end, leave, live region
│   ├── replay/      the replay viewer: the board half of review
│   ├── review/      a finished game, every decision graded: summary, timeline, verdict card
│   ├── games/       every game kept here: review, resume, delete
│   ├── settings/    every preference, in one place
│   ├── placeholder/ the screens still to be built say so
│   └── not-found/   an unknown URL says so instead of redirecting
└── shared/
    ├── tiles/       the tile component and the two face sets
    ├── motion/      the Web Animations API layer
    ├── nav/         the back link
    ├── a11y/        the one focus trap every overlay uses
    ├── coach/       Mochi: the face and the bubble every verdict is shown in
    ├── theme/       contrast maths, used by the audit test
    └── yaku/        yaku names in romaji, kanji and English
```

### The local table

`features/game/table/local-table.ts` is the retired server's `Table` actor reduced to one tab: one
serial queue, every seat that may act prompted at once, call windows resolved by the engine, three
`BotSeat`s and a `HumanSeat` behind the same `SeatAgent` seam. No turn clock; _Fast bots_ turns the
bots' thinking pause off and changes nothing they play. A game is its seed, its config and its list
of applied engine actions, written to IndexedDB after every one; a table built from a prefix of
that list replays it and carries on, and because each bot's random stream is keyed to the position
rather than to how long the tab has been open, the resumed game continues exactly as the unbroken
one would have.

### The conformance gate

`test/corpus/` replays real Tenhou games through the engine and requires the same result on every
hand. The 24 committed games in `test/corpus/sample/` run in the unit suite and on every PR; the
full corpus (12 009 hands, downloaded by `corpus:fetch`, gitignored) runs nightly in CI and must stay
at zero divergence. See [`test/corpus/README.md`](test/corpus/README.md).

### Fixtures built from the engine

`test-fixtures/` holds real hands the bot soak found (`test/bots/fixtures/`), replayed through the
engine and projected for one seat, as a snapshot, the events that followed, and **the view the
engine held at the end**. That last part is what `apply-event.spec.ts` holds the client's event fold
to. `test-fixtures/replay.json` is a **whole** game, unredacted, which the replay tests fold.

`test/fixtures/wire-fixtures.test.ts` rebuilds every file from the engine on each run and fails on
drift. After an intended engine change: `UPDATE_FIXTURES=1 npx vitest run test/fixtures`, then
review the diff.

## Testing

| Level             | Where                         | Notes                                                        |
| ----------------- | ----------------------------- | ------------------------------------------------------------ |
| Unit / component  | `src/app/**/*.spec.ts`        | vitest `app` project: jsdom; TestBed; fake IndexedDB         |
| Engine / bots     | `src/{contracts,engine,bots}` | vitest `pure` project, in Node, with the backend's coverage  |
| Harness / corpus  | `test/**/*.test.ts`           | bot hanchans, rare fixtures, sample corpus, wire fixtures    |
| E2E               | `e2e/game.spec.ts`            | seeded local games, reload, a whole East-only game           |
| E2E               | `e2e/shell.spec.ts`           | every route, not found, the settings upgrade, axe's own test |
| E2E               | `e2e/settings.spec.ts`        | the settings screen                                          |
| Visual regression | `e2e/visual.spec.ts`          | screenshot diffs, linux and win32 baselines                  |

The e2e suite runs the real app — there is no mock server, because there is no server — at three
viewports: desktop, a Pixel 7 and a 360 px phone. Each test deals a seeded game and plays it with a
scripted player (`e2e/support/app.ts`); `scripts/find-e2e-seeds.ts` plays the same games headless
with the same player and reports where each situation happens, which is where the seeds in
`game.spec.ts` come from. Every screen a test reaches runs **axe** and fails on a serious or
critical violation; the few that are already ticketed are excused by rule and element in
`KNOWN_VIOLATIONS`, each naming the task that removes it.

The e2e run starts its own app server on :4300 and never reuses an existing one. Visual baselines
are per platform: the win32 ones are rendered locally, the linux ones by the CI `baselines` job
(`gh workflow run ci.yml -f update_snapshots=true`), and both are looked at before they are
committed.

## Deploying

`.github/workflows/deploy-pages.yml` builds the app and publishes it to GitHub Pages at
`https://mahjong.dinshub.com` (`SPEC.md` §11): base href `/`, `index.html` copied to `404.html` so
deep links load, `.nojekyll`, and a `CNAME`. It runs the tests first and deploys nothing that fails
them.

## Assets

Everything visual is listed in [`ASSETS.md`](ASSETS.md) with its origin and licence, and an asset in
the tree with no row there is a release blocker rather than a to-do.

Two tile face sets, sourced differently on purpose:

- **`traditional`** is CC0 art from
  [fluffystuff/riichi-mahjong-tiles](https://github.com/fluffystuff/riichi-mahjong-tiles), vendored
  unmodified in [`vendor/`](vendor/riichi-mahjong-tiles/) with its licence and provenance.
  `npm run build:tiles` assembles those 38 files into `public/tiles/traditional.svg`, which is
  committed and drift-checked by `check:tiles` in CI; the app fetches it once. A face file is the
  design alone on a transparent ground — the slab under it is the CSS tile body — while `Back.svg`
  is a complete tile and draws its own.
- **`high-contrast`** is first-party geometry in `shared/tiles/tile-faces.ts`, injected inline. It is
  both the low-vision set and the fallback: if the sheet cannot be fetched the board renders this
  rather than 136 blank slabs, which is why it must not depend on a fetch of its own.

Replacing the traditional art — a commission, say — means replacing the vendored files and
re-running `build:tiles`, not touching the components.
