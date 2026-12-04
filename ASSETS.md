# Assets and licences

Every visual and audio asset the client ships is listed here with its origin and licence. Nothing
ships without an entry. `docs/08-graphics-ux.md` §3 makes this a release blocker, and the launch
checklist in `tasks/backlog.md` ticks against this file.

The rule: **no "found it on GitHub" assets.** An asset whose licence has not been read is treated as
unusable, not as usable-until-someone-complains.

---

## Tile faces

| Asset                                 | Origin                                                                                              | Licence                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------- |
| `traditional` face set (37 + back)    | [fluffystuff/riichi-mahjong-tiles](https://github.com/fluffystuff/riichi-mahjong-tiles), `Regular/` | **CC0 1.0 / public domain** |
| `high-contrast` face set (37 symbols) | This repository, drawn as geometry                                                                  | Project-owned (first party) |

### `traditional` — vendored, CC0

Upstream's own licence statement, verbatim:

> This work is in the public domain. For more information, visit
> https://creativecommons.org/publicdomain/zero/1.0/.

Read from [`LICENSE.md`](vendor/riichi-mahjong-tiles/LICENSE.md) in the repository itself, not from a
third-party summary, and reproduced in the vendored copy alongside the files. CC0 waives copyright
and requires no attribution; the credit above is courtesy, and it stays regardless.

- **Vendored, unmodified**, at [`vendor/riichi-mahjong-tiles/`](vendor/riichi-mahjong-tiles/) —
  38 SVGs (37 faces + the tile back) from the `Regular/` variant, plus the upstream licence and
  README. Provenance, including the branch and the date fetched, is in
  [`PROVENANCE.md`](vendor/riichi-mahjong-tiles/PROVENANCE.md).
- **Shipped as one sprite sheet**, `public/tiles/traditional.svg`, generated from those files by
  `npm run build:tiles` and committed. `npm run check:tiles` fails if it has drifted from the
  vendored input, the same rule the contract and the test fixtures get.
- **One request, 290.9 kB raw / 21.9 kB gzipped** (290,883 and 21,869 bytes, re-measured for M6.10;
  the 284 first written here was KiB). Fetched rather than inlined into the JS bundle:
  that is `docs/08` §3's _"a single request"_, it keeps the art out of the app's cache key, and
  22 kB against a 350 kB budget is not worth arguing about.

Each face file draws **the design alone, on a transparent ground**. The slab it belongs on is a
separate upstream file, `Front.svg`, which is deliberately not vendored: the CSS tile body _is_ that
slab, so this set keeps §3's _"tile body is CSS, not part of the SVG"_ exactly as written, and the
body still themes independently of the face.

`Back.svg` is the one exception — that file is a complete tile, so `<mj-tile>` stands its own body
down for the face-down variant and lets the art draw it. That is why the "does the art include the
body" flag is per symbol rather than per set: asserting it of the whole set is what once shipped a
board of painted designs lying on the felt with no tiles under them.

### `high-contrast` — first party, inline

Source: [`src/app/shared/tiles/tile-faces.ts`](src/app/shared/tiles/tile-faces.ts). A large numeral
and a suit letter, built from rectangles and text at build time, so there is no file and no licence
question.

It exists for the reason §3 gives — _"larger, simplified numerals — critical for readability at pond
size and for low-vision players"_ — and it is also the **fallback**: if the traditional sheet cannot
be fetched, `<mj-tile>` renders this set rather than 136 blank slabs. That is why it stays inline and
first-party. A fallback that depends on a network request is not a fallback.

## Fonts

| Asset                                       | Origin                                                                                                                                        | Licence                  |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| UI text: M PLUS Rounded 1c, 500 / 700 / 800 | [google/fonts `ofl/mplusrounded1c`](https://github.com/google/fonts/tree/bc0a790ea62a542b47a4ba2478249c0625057ae4/ofl/mplusrounded1c), subset | **SIL OFL 1.1**          |
| Fallback                                    | `system-ui` / platform default stack                                                                                                          | N/A — nothing is shipped |

### M PLUS Rounded 1c — subset, self-hosted, OFL 1.1

Dark Mochi sets everything in M PLUS Rounded 1c, kanji included (`SPEC.md` A23). The licence was read
from the font itself — each binary's `name` table says _"This Font Software is licensed under the
SIL Open Font License, Version 1.1"_, copyright _"2016 The Rounded M+ Project Authors"_ — and the
text is kept at [`vendor/m-plus-rounded-1c/OFL.txt`](vendor/m-plus-rounded-1c/OFL.txt), with the
commit, file hashes and the reasoning in
[`PROVENANCE.md`](vendor/m-plus-rounded-1c/PROVENANCE.md).

- **Shipped as three subset `woff2` files**, `public/fonts/mplus-rounded-1c-{500,700,800}.woff2`,
  78.2 kB together (78,192 bytes, i.e. 76.4 KiB; re-measured for M6.10) against docs/08 §8's
  150 KB. `npm run build:font` cuts them from the pinned source (each download checked against its
  git blob hash). `npm run check:font` reads the
  shipped woff2 files themselves and fails CI if they stop mapping a character the app draws.
- **What the subset holds:** Latin, the punctuation the English copy uses, the four winds, `局`,
  the language picker's `日本語`, and every non-ASCII character in `yaku-names.ts` **that the font
  has**. M PLUS Rounded 1c has no glyph at all for **發** (hatsu, a traditional form) or **槓** (kan,
  in 搶槓, 三槓子, 四槓子), so in kanji yaku naming those two are drawn in the system font; the
  build declares them (`UPSTREAM_GAPS`) and fails on any other character the source lacks. The
  exact list is [`vendor/m-plus-rounded-1c/subset.txt`](vendor/m-plus-rounded-1c/subset.txt).
  Anything outside it — most of the `ja` catalogue — falls back to the system font;
  `font-display: swap` keeps text visible while a file loads.
- **Served by the site, never by Google Fonts.** The CSP, the privacy page and AC-C6 all say a
  session talks to no host but the site; `e2e/network.spec.ts` holds that, the font included. Only
  the 500 weight is preloaded.
- **The notices travel inside the files**: name records 0, 13 and 14 (copyright, licence, licence
  URL) are kept in each subset, one of the two ways OFL §2 allows a modified version to carry them.

The high-contrast tile set still draws its Latin digits and letters with `<text>` in the system
stack, not the webfont: it is the fallback set and must not depend on a fetch. **Nothing draws a
CJK glyph on a tile with a font** — a headless CI image frequently has no CJK font at all, and tofu
boxes render as a _passing_ screenshot test until a human looks. The kanji on tiles come from the
vendored art; the kanji in the interface come from the subset above.

## Sound

| Asset                                           | Origin                                                                    | Licence                     |
| ----------------------------------------------- | ------------------------------------------------------------------------- | --------------------------- |
| Effects: discard, draw, call, riichi, win, tick | Synthesised in the browser from oscillators and noise, `sound.service.ts` | Project-owned (first party) |
| Voice calls                                     | None shipped                                                              | N/A                         |

**No audio file ships.** Each effect is a table of tones in
[`src/app/core/sound/sound.service.ts`](src/app/core/sound/sound.service.ts), rendered once into an
`AudioBuffer` when the first gesture unlocks audio: there is no sample, so there is no licence
question. Open decision 8 — _"voice clips: record vs license"_ — still defaults to **ship silent**: the
voice channel exists (`registerVoice`) and nothing fills it. A clip gets a row here before it is
committed, under the same rule as the tiles.

## Icons and images

| Asset                | Origin                                                  | Licence                     |
| -------------------- | ------------------------------------------------------- | --------------------------- |
| `public/favicon.svg` | This repository: one Mochi tile, the 1 pin, as geometry | Project-owned (first party) |

Every other glyph in the interface is text or an inline SVG drawn in a component. **[M6.10]** The
`favicon.ico` the Angular CLI scaffold left here — Angular's logo, a placeholder this file had flagged
since S01 — is gone, so the shared link shows no one else's mark.

## Re-verified for M6.10 (4 December 2026)

Before the link is shared (`SPEC.md` E14): every file the production build ships, listed from
`dist/frontend/browser`, against this register. Besides the code (`*.js`, one `styles-*.css`) and
`index.html`, the build ships exactly `favicon.svg`, `fonts/mplus-rounded-1c-{500,700,800}.woff2` and
`tiles/traditional.svg`, each with a row above; the sizes were measured again, and the licence texts
are where the rows say. `test/assets/register.test.ts` now fails when a file under `public/` has no
row here, so the register cannot fall behind again.

---

## Adding an asset

1. Read the licence **before** committing the file, from the source itself. Keep a copy of the
   licence text in the repository next to the asset.
2. Vendor it. A remote URL is not an option: the board must render offline and under a strict CSP.
3. Add a row to the relevant table above, naming the upstream and the commit or release it came
   from.
4. If attribution is required, add it to the credits in the settings screen (M5) as well as here.

An asset in the tree with no row here is a release blocker, not a to-do.
