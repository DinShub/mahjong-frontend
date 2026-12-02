/**
 * Build the self-hosted M PLUS Rounded 1c subsets (`SPEC.md` A23, TASKS D.3).
 *
 *   npm run build:font   download the pinned source once, write public/fonts/*.woff2
 *   npm run check:font   offline: fail if the shipped subsets no longer map what the app draws
 *
 * Dark Mochi sets everything in M PLUS Rounded 1c, kanji included (docs/08 §6). The whole family is
 * ~3.4 MB a weight, so the app ships three subset `woff2` files — weights 500, 700 and 800 — holding
 * only what it draws: Latin, the punctuation its English copy uses, the four winds, `局`, and every
 * kanji in `src/app/shared/yaku/yaku-names.ts` that the font has. Two it does not have at all
 * ({@link UPSTREAM_GAPS}: 發 and 槓) are drawn in the system font, as is anything else outside the
 * subset (most of the `ja` catalogue). docs/08 §8 caps the three at 150 KB together; this script
 * refuses to write more.
 *
 * **Where the source comes from.** The OFL binaries in `google/fonts`, at a pinned commit, each file
 * checked against its git blob hash before it is used. They are build inputs, not shipped assets, so
 * they are cached under `node_modules/.cache/` rather than committed (3.4 MB × 3). What ships — the
 * subsets — is committed under `public/fonts/`, and is what `ASSETS.md` and
 * `vendor/m-plus-rounded-1c/PROVENANCE.md` describe.
 *
 * **Never Google Fonts at runtime.** The CSP, the privacy page and AC-C6 all say a session talks to
 * no host but the site. The subsets are fetched from the site like any other file.
 *
 * The OFL notices travel inside each subset: the copyright, licence and licence-URL name records
 * (IDs 0, 13, 14) are kept, which is one of the two ways OFL §2 allows the licence to accompany a
 * modified version. The other — the text itself — is in `vendor/m-plus-rounded-1c/OFL.txt`.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = join(repoRoot, 'public', 'fonts');
/** What the subsets hold. Beside the provenance, not in `public/`: it is not for the browser. */
const MANIFEST = join(repoRoot, 'vendor', 'm-plus-rounded-1c', 'subset.txt');
const CACHE = join(repoRoot, 'node_modules', '.cache', 'mplus-rounded-1c');
const YAKU_NAMES = join(repoRoot, 'src', 'app', 'shared', 'yaku', 'yaku-names.ts');

/** The `google/fonts` commit the binaries are taken from ("hotfix v1.060", 2026-11-12). */
export const SOURCE_COMMIT = 'bc0a790ea62a542b47a4ba2478249c0625057ae4';
const SOURCE_DIR = 'ofl/mplusrounded1c';

/** Weight → upstream file, its size and its git blob hash at {@link SOURCE_COMMIT}. */
const WEIGHTS = [
  {
    weight: 500,
    file: 'MPLUSRounded1c-Medium.ttf',
    size: 3432376,
    blob: '07252f1174d0f745b039ce17c1d57971586068e5',
  },
  {
    weight: 700,
    file: 'MPLUSRounded1c-Bold.ttf',
    size: 3542384,
    blob: '1739cf3c9ffd95010519de424d702aaae7cd927b',
  },
  {
    weight: 800,
    file: 'MPLUSRounded1c-ExtraBold.ttf',
    size: 3628252,
    blob: 'c258033baf4cf8466d7ca25a213f3c14fdd98ae4',
  },
];

/** docs/08 §8: all three subsets together. */
export const BUDGET_BYTES = 150 * 1024;

/**
 * Punctuation and symbols the English interface draws, beyond ASCII: dashes and quotes in the copy,
 * `…` in "Dealing…", `·` in titles, `←` on the back button, `✓` on a chosen chip, `●` on an armed
 * auto-button, `±`/`−` in score changes.
 */
const PUNCTUATION = '‘’“”–—…·•←→↑↓✓●−±×';

/** The four winds and `局` (TASKS D.3), and the endonym the language picker always shows. */
const FIXED_CJK = '東南西北局日本語';

/** Every non-ASCII character in the string literals of `yaku-names.ts` (kanji, `え`, `々`). */
export function yakuCharacters(source = readFileSync(YAKU_NAMES, 'utf8')) {
  const chars = new Set();
  for (const [, literal] of source.matchAll(/'([^'\n]*)'/g)) {
    for (const char of literal) if (char.codePointAt(0) > 0x7e) chars.add(char);
  }
  return chars;
}

/**
 * Characters the app draws that **M PLUS Rounded 1c does not have at all**, at the pinned commit:
 * `發` (hatsu, U+767C, a traditional form — Japanese text usually writes `発`) and `槓` (kan,
 * U+69D3, in 搶槓, 三槓子 and 四槓子). No subset can hold them; in kanji yaku naming they are
 * drawn in the system font, which is what `font-display: swap` and the fallback stack are for. The
 * build fails if the source lacks anything else the app needs, so this list cannot grow silently.
 */
export const UPSTREAM_GAPS = '發槓';

/** Everything the app draws in the interface font, sorted by code point. */
export function requiredText() {
  const chars = new Set();
  for (let code = 0x20; code <= 0x7e; code += 1) chars.add(String.fromCodePoint(code));
  for (const char of PUNCTUATION) chars.add(char);
  for (const char of FIXED_CJK) chars.add(char);
  for (const char of yakuCharacters()) chars.add(char);
  return [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join('');
}

/** The exact text the subsets are cut to: everything required that the font has. */
export function subsetText() {
  return [...requiredText()].filter((char) => !UPSTREAM_GAPS.includes(char)).join('');
}

function manifestText(text) {
  return (
    '# GENERATED by `npm run build:font` (scripts/build-font-subset.mjs). Do not edit.\n' +
    `# M PLUS Rounded 1c, google/fonts@${SOURCE_COMMIT}, weights 500 700 800.\n` +
    `# Not in the font at all, drawn in the system font: ${[...UPSTREAM_GAPS].join(' ')}\n` +
    '# The characters every subset holds, on the next line, in code-point order.\n' +
    `${text}\n`
  );
}

/** The code points a font file maps — TrueType or woff2 — read with HarfBuzz. */
export async function codePointsOf(bytes) {
  const { default: fontverter } = await import('fontverter');
  const { Blob, Face } = await import('harfbuzzjs');
  const sfnt = await fontverter.convert(bytes, 'truetype');
  return new Set(new Face(new Blob(sfnt), 0).collectUnicodes());
}

/** The shipped subset for a weight. */
export function subsetFile(weight) {
  return join(OUT_DIR, `mplus-rounded-1c-${String(weight)}.woff2`);
}

export const SUBSET_WEIGHTS = [500, 700, 800];

/** The characters the committed manifest says the subsets hold. */
export function committedText() {
  if (!existsSync(MANIFEST)) return null;
  const lines = readFileSync(MANIFEST, 'utf8').split('\n');
  return lines.find((line) => line.length > 0 && !line.startsWith('#')) ?? '';
}

function gitBlobHash(bytes) {
  return createHash('sha1')
    .update(`blob ${String(bytes.length)}\0`)
    .update(bytes)
    .digest('hex');
}

async function source(entry) {
  mkdirSync(CACHE, { recursive: true });
  const cached = join(CACHE, entry.file);
  let bytes = existsSync(cached) ? readFileSync(cached) : null;
  if (bytes === null || gitBlobHash(bytes) !== entry.blob) {
    const url = `https://raw.githubusercontent.com/google/fonts/${SOURCE_COMMIT}/${SOURCE_DIR}/${entry.file}`;
    console.log(`fetching ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${String(response.status)}`);
    bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(cached, bytes);
  }
  const hash = gitBlobHash(bytes);
  if (bytes.length !== entry.size || hash !== entry.blob) {
    throw new Error(
      `${entry.file}: expected blob ${entry.blob} (${String(entry.size)} B), got ${hash}`,
    );
  }
  return bytes;
}

/** The name records of a TrueType file, as `{ nameId: text }` (Windows Unicode records only). */
export function nameRecords(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = view.getUint16(4);
  let nameTable = -1;
  for (let index = 0; index < tables; index += 1) {
    const record = 12 + index * 16;
    if (bytes.toString('latin1', record, record + 4) === 'name') {
      nameTable = view.getUint32(record + 8);
    }
  }
  if (nameTable < 0) return {};
  const count = view.getUint16(nameTable + 2);
  const strings = nameTable + view.getUint16(nameTable + 4);
  const names = {};
  for (let index = 0; index < count; index += 1) {
    const record = nameTable + 6 + index * 12;
    const platform = view.getUint16(record);
    const nameId = view.getUint16(record + 6);
    const length = view.getUint16(record + 8);
    const offset = view.getUint16(record + 10);
    if (platform !== 3 || names[nameId] !== undefined) continue;
    const raw = bytes.subarray(strings + offset, strings + offset + length);
    let text = '';
    for (let at = 0; at + 1 < raw.length; at += 2)
      text += String.fromCharCode(raw.readUInt16BE(at));
    names[nameId] = text;
  }
  return names;
}

async function build() {
  const { default: subsetFont } = await import('subset-font');
  const text = subsetText();
  mkdirSync(OUT_DIR, { recursive: true });

  const outputs = [];
  for (const entry of WEIGHTS) {
    const bytes = await source(entry);
    // Everything the app needs must be in the source, except the gaps declared above: a character
    // the font lacks would be silently absent from the subset otherwise (review S04a, finding 3).
    const has = await codePointsOf(bytes);
    const lacking = [...text].filter((char) => !has.has(char.codePointAt(0)));
    if (lacking.length > 0) {
      throw new Error(
        `${entry.file} has no glyph for ${lacking.join(' ')}. Draw it some other way, or add it ` +
          'to UPSTREAM_GAPS with the reason, so it is documented as drawn in the system font.',
      );
    }
    const names = nameRecords(bytes);
    const woff2 = await subsetFont(bytes, text, {
      targetFormat: 'woff2',
      // Family and style names for the browser, and the OFL notices (copyright, licence, URL).
      preserveNameIds: [0, 1, 2, 3, 4, 5, 6, 13, 14],
    });
    outputs.push({ entry, woff2, names });
  }

  const total = outputs.reduce((sum, { woff2 }) => sum + woff2.length, 0);
  for (const { entry, woff2 } of outputs) {
    console.log(`  ${String(entry.weight)}  ${(woff2.length / 1024).toFixed(1)} KB`);
  }
  console.log(`  total ${(total / 1024).toFixed(1)} KB of ${String(BUDGET_BYTES / 1024)} KB`);
  if (total > BUDGET_BYTES) {
    throw new Error(`subsets are ${String(total)} B, over the ${String(BUDGET_BYTES)} B budget`);
  }

  for (const { entry, woff2 } of outputs) {
    writeFileSync(join(OUT_DIR, `mplus-rounded-1c-${String(entry.weight)}.woff2`), woff2);
  }
  writeFileSync(MANIFEST, manifestText(text));

  const { names } = outputs[0];
  console.log(`  ${String([...text].length)} characters`);
  console.log(`  copyright (0): ${names[0] ?? '—'}`);
  console.log(`  licence (13):  ${names[13] ?? '—'}`);
  console.log(`  licence URL (14): ${names[14] ?? '—'}`);
}

/**
 * Offline, from what is committed: the manifest is what the build would cut today, and every
 * shipped woff2 really maps every character the manifest lists — read from the files themselves,
 * not taken on the manifest's word.
 */
async function check() {
  const expected = subsetText();
  const committed = committedText();
  if (committed !== expected) {
    const have = new Set(committed ?? '');
    const missing = [...expected].filter((char) => !have.has(char));
    console.error(
      'The font subsets are stale: the app now draws characters they do not hold.\n' +
        `  missing: ${missing.join(' ') || '(none; the set shrank)'}\n` +
        '  run `npm run build:font` and commit the result.',
    );
    process.exit(1);
  }
  for (const weight of SUBSET_WEIGHTS) {
    const file = subsetFile(weight);
    if (!existsSync(file)) {
      console.error(`${file} is missing; run \`npm run build:font\`.`);
      process.exit(1);
    }
    const has = await codePointsOf(readFileSync(file));
    const lacking = [...expected].filter((char) => !has.has(char.codePointAt(0)));
    if (lacking.length > 0) {
      console.error(`${file} does not map ${lacking.join(' ')}; run \`npm run build:font\`.`);
      process.exit(1);
    }
  }
  console.log(
    `font subsets up to date: ${String([...expected].length)} characters in each of ` +
      `${String(SUBSET_WEIGHTS.length)} weights; not in the font: ${[...UPSTREAM_GAPS].join(' ')}`,
  );
}

/** Run as a command, also when reached through a symlink or junction (real paths compared). */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMain()) {
  if (process.argv.includes('--check')) await check();
  else await build();
}
