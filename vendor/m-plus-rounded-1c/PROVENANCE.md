# M PLUS Rounded 1c — subset, OFL 1.1

|                 |                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Font            | M PLUS Rounded 1c, by Coji Morishita and the M+ Fonts Project                                     |
| Source          | https://github.com/google/fonts/tree/bc0a790ea62a542b47a4ba2478249c0625057ae4/ofl/mplusrounded1c |
| Commit          | `bc0a790ea62a542b47a4ba2478249c0625057ae4` ("hotfix v1.060", 2026-11-12)                          |
| Fetched         | 2026-12-02, by `npm run build:font`                                                               |
| Licence         | **SIL Open Font License 1.1** — see [`OFL.txt`](OFL.txt)                                          |
| Reserved names  | None: the copyright statement names no Reserved Font Name                                         |
| Weights shipped | 500 (Medium), 700 (Bold), 800 (ExtraBold), as subset `woff2`                                      |

## The licence, read from the source itself

Each binary's own `name` table, read by `scripts/build-font-subset.mjs` (`nameRecords`) on the
Medium file at the commit above:

> **ID 0 (copyright):** Copyright 2016 The Rounded M+ Project Authors.
>
> **ID 13 (licence):** This Font Software is licensed under the SIL Open Font License, Version 1.1.
> This license is available with a FAQ at: http://scripts.sil.org/OFL
>
> **ID 14 (licence URL):** http://scripts.sil.org/OFL

and the directory's `METADATA.pb`: `license: "OFL"`, `copyright: "Copyright 2016 The Rounded M+
Project Authors."` for every weight.

That `google/fonts` directory carries no `OFL.txt` of its own, so [`OFL.txt`](OFL.txt) here is the
standard SIL OFL 1.1 text as `google/fonts` ships it for the sibling M+ family
(`ofl/mplus1p/OFL.txt`), with the copyright line set to this font's own ID 0 above. The licence
terms are the OFL's and are not altered.

## Which files, exactly

The build checks every download against its git blob hash at the commit, before using it:

| Weight | File                           | Bytes     | Git blob                                   |
| ------ | ------------------------------ | --------- | ------------------------------------------ |
| 500    | `MPLUSRounded1c-Medium.ttf`    | 3,432,376 | `07252f1174d0f745b039ce17c1d57971586068e5` |
| 700    | `MPLUSRounded1c-Bold.ttf`      | 3,542,384 | `1739cf3c9ffd95010519de424d702aaae7cd927b` |
| 800    | `MPLUSRounded1c-ExtraBold.ttf` | 3,628,252 | `c258033baf4cf8466d7ca25a213f3c14fdd98ae4` |

The full binaries are build inputs, cached under `node_modules/.cache/mplus-rounded-1c/` and not
committed. What ships is the subset of each, under `public/fonts/`.

## The modified version that ships

A subset is a Modified Version under the OFL. It ships under the same licence, keeps the family name
(there is no Reserved Font Name to avoid), and carries the notices in its machine-readable metadata
— name records 0, 13 and 14 are preserved in each `woff2` — which is one of the two ways OFL §2
allows; this directory is the other.

The subset holds Latin, the punctuation the English copy uses, the four winds, `局`, the endonym
`日本語`, and every non-ASCII character in `src/app/shared/yaku/yaku-names.ts` that the font has.
The font has no glyph for **發** (U+767C) or **槓** (U+69D3) in any weight at this commit — checked
by reading each binary's cmap with HarfBuzz — so those two are drawn in the system font. The exact
list is [`subset.txt`](subset.txt), generated with the woff2 files; `npm run check:font` reads the
shipped woff2 files and fails if they stop mapping a character the list holds or the app draws.
