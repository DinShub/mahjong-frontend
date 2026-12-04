import { AA_LARGE, AA_TEXT } from './contrast';

/**
 * Every colour pair dark Mochi draws, for the contrast audit (`contrast.spec.ts`, D.1; audit card
 * A11Y-02, TASKS M6.5).
 *
 * The unit audit holds each pair here to WCAG AA. **[M6.5]** It only knew the pairs it was told
 * about, so a component that drew a new one was checked by nothing — axe gives up on text over a
 * gradient, which is all of the room. `e2e/contrast.spec.ts` now reads the pairs each screen really
 * renders and fails on any that is not listed here, so this list is the whole of what is drawn.
 *
 * Plain data, no Angular: the e2e suite imports it too.
 */
export interface Pair {
  foreground: string;
  background: string;
  minimum: number;
  what: string;
}

const text = (foreground: string, background: string, what: string): Pair => ({
  foreground,
  background,
  minimum: AA_TEXT,
  what,
});

const graphic = (foreground: string, background: string, what: string): Pair => ({
  foreground,
  background,
  minimum: AA_LARGE,
  what,
});

/** Everything a player has to read. Each must be at least 4.5:1 (D.1). */
export const TEXT_PAIRS: readonly Pair[] = [
  text('--plum', '--bg', 'text in the room'),
  text('--plum', '--glow', 'text in the glow behind the tray'),
  text('--plum', '--card', 'text on a card'),
  text('--plum', '--well', 'text in a well'),
  text('--plum', '--lilac', 'text on a soft fill and a plain button'),
  text('--plum', '--tray', 'text on the tray'),
  text('--plum', '--tray-hi', 'text at the lit middle of the tray'),
  text('--muted', '--bg', 'secondary text in the room'),
  text('--muted', '--card', 'secondary text on a card'),
  text('--muted', '--well', 'secondary text in a well'),
  text('--muted', '--lilac', 'secondary text on a soft fill'),
  text('--muted', '--tray', 'secondary text on the tray'),
  text('--berry', '--card', 'a slip, on a card'),
  text('--berry', '--berry-soft', 'the grade tag of a slip, and a `yours` chip'),
  text('--berry', '--bg', 'an error message in the room'),
  text('--jade', '--card', 'a gain, on a card'),
  text('--jade', '--jade-soft', 'a `best` chip'),
  text('--go-ink', '--go', 'the primary button and the "this one" tag'),
  text('--face-ink', '--tile', 'ink on a tile and on the coach'),
  text('--face-ink', '--av-0', 'the dealer avatar'),
  text('--face-ink', '--av-1', 'an avatar'),
  text('--face-ink', '--av-2', 'an avatar'),
  text('--face-ink', '--av-3', 'an avatar'),
  text('--face-ink', '--berry', 'the leave button'),
  text('--riichi-ink', '--riichi', 'the riichi tag'),
  text('--butter', '--card', 'the accent on a card'),
  text('--plum', '--berry-soft', 'text in a slip chip'),
  text('--plum', '--jade-soft', 'text in a best chip'),
  // Added after the S04a review: pairs the coach bubble's chips really draw.
  text('--muted', '--berry-soft', 'a secondary line in a `yours` chip'),
  text('--muted', '--jade-soft', 'a secondary line in a `best` chip'),
  text('--jade', '--well', 'a gain in a well (score changes, chips)'),
  text('--berry', '--well', 'a loss in a well'),
  // [M6.5] Found by the rendered audit: drawn, and in no list until it read the screens.
  text('--muted', '--glow', 'a lede in the glow behind the page'),
  text('--face-ink', '--butter', 'a picked chip (New game, Drills) and the butter "coming" pill'),
  text('--butter', '--well', "the T2 tier's name in the defense map"),
  text('--mj-hc-man', '--tile', 'a high-contrast man numeral'),
  text('--mj-hc-pin', '--tile', 'a high-contrast pin numeral'),
  text('--mj-hc-sou', '--tile', 'a high-contrast sou numeral'),
  // The app's own names, through the mapping: what every component written before D still reads.
  text('--mj-text', '--mj-felt', 'text on the felt'),
  text('--mj-text', '--mj-surface', 'text on a panel'),
  text('--mj-text', '--mj-surface-raised', 'button text'),
  text('--mj-text-muted', '--mj-surface', 'secondary text on a panel'),
  text('--mj-text-muted', '--mj-felt', 'secondary text on the felt'),
  text('--mj-accent-ink', '--mj-accent', 'text on the accent'),
  text('--mj-danger', '--mj-surface', 'an error message'),
  text('--mj-ok', '--mj-surface', 'a positive score change'),
];

/** Boundaries and graphical objects: AA asks for 3:1. */
export const GRAPHIC_PAIRS: readonly Pair[] = [
  graphic('--plum', '--bg', 'the focus ring in the room'),
  graphic('--plum', '--tray', 'the focus ring on the tray'),
  graphic('--tile', '--tray', 'a tile against the tray'),
  graphic('--back-edge', '--tray', "the edge of an opponent's tile back"),
  graphic('--back', '--card', 'a face-down tile on a card'),
  graphic('--riichi', '--tray', 'the riichi marker'),
  graphic('--mj-riichi-stick', '--card', 'a riichi stick on the dial'),
  graphic('--butter', '--tray', 'the turn ring'),
  graphic('--butter', '--card', 'the turn ring on a plate'),
  graphic('--berry', '--tray', "the flagged discard's ring in the pond"),
  graphic('--jade', '--bg', "the better cut's ring in the hand"),
  graphic('--line', '--card', 'a border on a card'),
  graphic('--mj-face-red', '--tile', 'a red five'),
  graphic('--mj-face-green', '--tile', 'hatsu'),
  graphic('--mj-face-blue', '--tile', 'a pin ring'),
];
