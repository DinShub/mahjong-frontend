/**
 * The glossary on every verdict card (`SPEC.md` §10.1, A2; TASKS M6.4).
 *
 * The seven terms §10.1 names, each defined in a sentence or two. A definition, not a lesson: the
 * app is for people who know the rules (A2), and this is for the word they half-remember. Each one
 * is said the way the coach uses it, so a definition never disagrees with a verdict (the tiers are
 * §6.4's, kabe and one-chance included).
 */
export interface GlossaryEntry {
  term: string;
  definition: string;
}

export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    term: 'Shanten',
    definition:
      'How many tiles a hand is from tenpai (ready to win). Tenpai is 0; a 1-shanten hand needs one useful draw to get there.',
  },
  {
    term: 'Ukeire',
    definition:
      'The tiles that would lower your shanten, counted by the copies you have not seen. The coach calls them tiles that help.',
  },
  {
    term: 'Genbutsu',
    definition:
      'A tile a riichi player has discarded, or let pass since their riichi. They cannot ron on it, so it is safe against them.',
  },
  {
    term: 'Suji',
    definition:
      'Tiles three apart in a suit: 1-4-7, 2-5-8, 3-6-9. If a riichi player discarded the 4, a two-sided wait cannot win on the 1 or the 7, so those are safer, though not safe.',
  },
  {
    term: 'Kabe',
    definition:
      'A wall: every copy of a tile is visible, so no two-sided wait can use it. The tiles it would have completed are no-chance tiles, and safer.',
  },
  {
    term: 'One-chance',
    definition:
      'Three copies of a tile are visible, so a two-sided wait through it needs the last copy: possible, but unlikely.',
  },
  {
    term: 'Fu',
    definition:
      'Minipoints for how a hand is built and won: its sets, pair, wait and win, rounded up to the next 10 (seven pairs is always 25). With the han they set the score; from 5 han (mangan) up, fu no longer matters.',
  },
];
