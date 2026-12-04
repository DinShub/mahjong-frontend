import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { contrastRatio, parseHex } from '../src/app/shared/theme/contrast';
import type { Rgb } from '../src/app/shared/theme/contrast';
import { TEXT_PAIRS } from '../src/app/shared/theme/contrast-pairs';
import { progressFixture } from '../src/app/features/progress/progress.fixture';

import {
  answerPrompt,
  awaitPrompt,
  evidence,
  openReview,
  playToEnd,
  seedDatabase,
  startCoached,
} from './support/app';
import { paletteTokens, renderedText, smallTargets, tokenColours } from './support/contrast';

/**
 * The rendered contrast audit (TASKS M6.5; audit card A11Y-02): *"the unit audit covers every
 * foreground/background combination the components use, and passes."*
 *
 * Each screen, in each state worth seeing, is read for the colours its text really has and really
 * sits on (`support/contrast.ts`). Every one of those pairs must
 *
 * 1. measure AA itself, 4.5:1 (3:1 for large text), worst case over a gradient's stops; and
 * 2. be two palette tokens that `contrast-pairs.ts` lists — so the unit audit, which checks the
 *    list, checks everything drawn. A colour that is no token at all fails here, named.
 *
 * axe still runs on every screen (`expectAccessible`); this covers what it marks *incomplete*.
 */

test.describe.configure({ timeout: 240_000 });

const LISTED = new Set(TEXT_PAIRS.map((pair) => `${pair.foreground} on ${pair.background}`));

interface Finding {
  screen: string;
  problem: string;
}

class Audit {
  readonly findings: Finding[] = [];
  readonly pairs = new Set<string>();
  private tokens: Map<string, string[]> | null = null;

  constructor(private readonly page: Page) {}

  async check(screen: string): Promise<void> {
    this.tokens ??= await tokenColours(this.page, paletteTokens());
    const names = (rgb: string): string[] => this.tokens?.get(rgb) ?? [];
    // [M6.6] Every control at least 24 × 24 CSS px as drawn (WCAG 2.5.8, A11Y-06).
    for (const target of await smallTargets(this.page)) {
      this.findings.push({
        screen,
        problem: `target ${String(target.width)} × ${String(target.height)} < 24 × 24 — ${target.where} "${target.text}"`,
      });
    }
    for (const item of await renderedText(this.page)) {
      const background = item.backgrounds[0]!;
      const ratio = contrastRatio(rgbOf(item.foreground), rgbOf(background));
      const minimum = item.large ? 3 : 4.5;
      const where = `${item.where} "${item.text}"`;
      // The ratio as computed: rounding first would pass a 4.495:1 that AA fails.
      if (ratio < minimum) {
        this.findings.push({
          screen,
          problem: `${ratio.toFixed(2)}:1 < ${String(minimum)}:1 — ${item.foreground} on ${background} at ${where}`,
        });
      }
      const fg = names(item.foreground);
      const bg = names(background);
      const listed = fg.flatMap((f) => bg.map((b) => `${f} on ${b}`)).find((p) => LISTED.has(p));
      if (listed === undefined) {
        const said = (rgb: string, tokens: string[]) =>
          tokens.length === 0 ? `${rgb} (no token)` : tokens.join('|');
        this.findings.push({
          screen,
          problem: `not in contrast-pairs.ts: ${said(item.foreground, fg)} on ${said(background, bg)} at ${where}`,
        });
      } else {
        this.pairs.add(listed);
      }
    }
  }

  expectClean(): void {
    const lines = [...new Set(this.findings.map((f) => `${f.screen}: ${f.problem}`))];
    expect(lines, 'rendered text pairs').toEqual([]);
  }
}

function rgbOf(css: string): Rgb {
  const [r, g, b] = (/\d+, \d+, \d+/.exec(css)?.[0] ?? '0, 0, 0').split(', ').map(Number);
  const hex = `#${[r!, g!, b!].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  return parseHex(hex)!;
}

const problem = (page: Page): Locator => page.getByTestId('drill-problem');
const handTiles = (page: Page): Locator =>
  page.locator('[data-testid="board-hand"] [role="button"]');

async function openDrill(page: Page, type: string, seed: string): Promise<void> {
  await page.goto(
    `/drills/play?source=generated&type=${type}&difficulty=normal&length=2&seed=${seed}`,
  );
  await expect(problem(page)).toBeVisible({ timeout: 30_000 });
}

/** Answer the drill on screen, wrongly where it can, so the result shows a slip and the best. */
async function answer(page: Page, type: string): Promise<void> {
  switch (type) {
    case 'efficiency':
      await handTiles(page).first().click();
      break;
    case 'waits':
      await page.getByTestId('not-tenpai').click();
      await page.getByTestId('check-waits').click();
      break;
    case 'scoring': {
      const fields = page.locator('[data-testid^="pay-"]');
      for (let i = 0; i < (await fields.count()); i++) await fields.nth(i).fill('1');
      await page.getByTestId('check-score').click();
      break;
    }
    case 'defense': {
      const seen = new Set<string>();
      for (const tile of await handTiles(page).all()) {
        const face = (await tile.getAttribute('data-tile')) ?? '';
        if (seen.has(face) || seen.size === 3) continue;
        seen.add(face);
        await tile.click();
      }
      await page.getByTestId('check-defense').click();
      break;
    }
  }
  await expect(page.getByTestId('drill-result')).toBeVisible();
}

test('the hub, Drills, and every drill type asked and answered', async ({ page }) => {
  const audit = new Audit(page);
  await page.goto('/');
  await expect(page.getByTestId('play-game')).toBeVisible();
  await audit.check('home');
  await page.goto('/drills');
  await expect(page.getByTestId('drill-setup')).toBeVisible();
  await audit.check('drills');
  for (const type of ['efficiency', 'waits', 'scoring', 'defense']) {
    await openDrill(page, type, `contrast-${type}`);
    await audit.check(`${type} question`);
    await answer(page, type);
    await audit.check(`${type} result`);
  }
  await page.getByTestId('coach-terms').click();
  await expect(page.getByTestId('coach-glossary')).toBeVisible();
  await audit.check('glossary');
  // Home again, now with a card due tomorrow and practice to show.
  await page.goto('/');
  await expect(page.getByTestId('play-game')).toBeVisible();
  await audit.check('home after practice');
  audit.expectClean();
});

test('Progress, Settings and its dialogs, Privacy, New game, Games, not found', async ({
  page,
}) => {
  const audit = new Audit(page);
  await page.goto('/progress');
  await expect(page.getByTestId('boxes-empty')).toBeVisible();
  await audit.check('progress, empty');
  const fixture = progressFixture(Date.now());
  await seedDatabase(page, {
    attempts: fixture.attempts,
    decisions: fixture.decisions,
    srsCards: fixture.cards,
  });
  await expect(page.getByTestId('boxes-due')).toBeVisible();
  await audit.check('progress');

  await page.goto('/settings');
  await expect(page.getByTestId('data-settings')).toBeVisible();
  await audit.check('settings');
  await page.getByTestId('data-import-file').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not an export'),
  });
  await expect(page.getByTestId('data-result')).toHaveAttribute('data-ok', 'false');
  await audit.check('settings, a refused file');
  await page.getByTestId('data-reset').click();
  await expect(page.getByTestId('reset-confirm')).toBeVisible();
  await audit.check('reset dialog');
  await page.getByTestId('reset-no').click();
  await page.getByTestId('claude-key').fill('not-a-key');
  await page.getByTestId('claude-key-save').click();
  await audit.check('settings, a refused key');

  await page.goto('/privacy');
  await expect(page.getByTestId('privacy')).toBeVisible();
  await audit.check('privacy');
  await page.goto('/play/new');
  await expect(page.getByTestId('setup-start')).toBeVisible();
  await audit.check('new game');
  await page.goto('/games');
  await expect(page.getByTestId('games')).toBeVisible();
  await audit.check('games, empty');
  await page.goto('/no-such-page');
  await expect(page.getByTestId('not-found')).toBeVisible();
  await audit.check('not found');
  audit.expectClean();
});

test('a coached game: the table, the flag, the end of the hand, Review and Games', async ({
  page,
}) => {
  const audit = new Audit(page);
  await startCoached(page, 'e2e-24', 'flag-live');
  await awaitPrompt(page);
  await audit.check('table');
  expect(await answerPrompt(page)).toBe(true);
  await expect(page.getByTestId('coach-flag')).toBeVisible({ timeout: 20_000 });
  await audit.check('flag');
  await page.getByTestId('keep-playing').click();
  await playToEnd(page);
  await audit.check('end of game');
  await openReview(page);
  await audit.check('review');
  await page.getByTestId('timeline-item').first().click();
  await expect(page.getByTestId('review-card')).toBeVisible();
  await audit.check('review card');
  await page.goto('/games');
  await expect(page.getByTestId('game-row').first()).toBeVisible();
  await audit.check('games');
  await evidence(page, 'M6.5', 'games');
  audit.expectClean();
});

test('the audit fails on a planted pair (too faint, off the palette, listed nowhere) and a small target', async ({
  page,
}) => {
  await page.goto('/privacy');
  await expect(page.getByTestId('privacy')).toBeVisible();
  await page.evaluate(() => {
    const card = document.querySelector('[data-testid="privacy-key"]')!;
    const plant = (id: string, style: string): void => {
      const p = document.createElement('p');
      p.dataset['testid'] = id;
      p.setAttribute('style', style);
      p.textContent = 'planted';
      card.append(p);
    };
    // Grey on the card: 2.1:1, and no token.
    plant('faint', 'color: rgb(90, 90, 110)');
    // Tokens both, and AA, but a pair no list has: berry ink on the butter fill.
    plant('unlisted', 'color: var(--berry); background: var(--butter)');
    // A 16 px button: under the 24 px floor.
    const button = document.createElement('button');
    button.dataset['testid'] = 'tiny';
    button.setAttribute(
      'style',
      'width: 16px; height: 16px; padding: 0; color: var(--plum); background: var(--lilac); border: 0',
    );
    button.textContent = 'x';
    card.append(button);
  });
  const audit = new Audit(page);
  await audit.check('planted');
  const problems = audit.findings.map((finding) => finding.problem);
  expect(problems.some((p) => /^\d\.\d\d:1 < 4\.5:1 .*\[faint\]/.test(p))).toBe(true);
  expect(problems.some((p) => /no token.*\[faint\]/.test(p))).toBe(true);
  expect(problems.some((p) => /^target 16 × 16 < 24 × 24 — button\[tiny\]/.test(p))).toBe(true);
  expect(
    problems.some((p) => /not in contrast-pairs\.ts: --berry.* on --butter.*\[unlisted\]/.test(p)),
  ).toBe(true);
  // And nothing else on the page.
  expect(
    problems.filter((p) => !['[faint]', '[unlisted]', '[tiny]'].some((id) => p.includes(id))),
  ).toEqual([]);
});
