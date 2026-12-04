import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';

import { shantenName } from '@coach/efficiency.js';
import { explain } from '@coach/templates.js';
import type { Verdict } from '@coach/verdict.js';
import { GRADE_WORDS, gradeTone, voiceDetail, voiceLine } from '@coach/voice.js';
import { tileStrToKind } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { MotionService } from '@shared/motion/motion';
import { TileComponent } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

import { CoachFaceComponent } from './coach-face.component';
import { GLOSSARY } from './glossary';

/** One chip in "every cut, counted". */
interface Cut {
  tile: TileStr;
  /** The number the chip shows: tiles that help, or the danger tier. */
  value: string;
  /** In words, so best and yours are never colour alone: `best`, `yours`, or a plain note. */
  label: string;
  best: boolean;
  yours: boolean;
  /** Goes back a step in shanten: shown fainter. */
  drop: boolean;
}

interface Trade {
  mine: TileStr;
  mineCount: number;
  best: TileStr;
  bestCount: number;
}

let nextId = 0;

/** A chip's words: the mark in words, both when a cut is both (docs/08 §5), else a plain note. */
function labelOf(marked: boolean, yours: boolean, mark: string, plain: string): string {
  if (marked && yours) return `${mark}, yours`;
  if (marked) return mark;
  return yours ? 'yours' : plain;
}

/**
 * The coach speaks (D.10; `SPEC.md` A22, §10.6; docs/08 §4–5).
 *
 * One shared component for every place a verdict is shown — the efficiency drill (M3.5), a hint
 * (M4.3), *flag every mistake* (M4.4) and review (M4.7). It draws three layers, top to bottom, all
 * from the verdict alone:
 *
 * 1. **The grade**, in words, on a tag, with `exact` or `heuristic` beside it (§10.2).
 * 2. **The voice line**, Mochi's one warm sentence (`coach/voice.ts`), and the plain sentence that
 *    may restate the verdict's numbers.
 * 3. **In numbers**: the §6.6 template, unchanged and always visible.
 *
 * …beside the tile-faced coach, and above the cut chips, where the best cut and your own are
 * labelled `best` and `yours` in words as well as colour. The buttons are the caller's — M4.4 puts
 * **Take it back** and **Keep playing** here — projected with `mjCoachActions`.
 *
 * The bubble pops out of the coach as it appears (docs/08 §4): a click or a key finishes it at
 * once, nothing waits on it, and under reduced motion it does not play.
 */
@Component({
  selector: 'mj-coach-bubble',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CoachFaceComponent, TileComponent],
  host: {
    class: 'mj-coach-bubble',
    '[attr.data-testid]': '"coach-bubble"',
    '[attr.data-kind]': 'verdict().kind',
    '[attr.data-grade]': 'verdict().grade',
  },
  template: `
    <section class="coach" [attr.aria-labelledby]="sayId">
      <mj-coach-face class="face" />
      <div class="bubble">
        <div class="head">
          <span class="tag" [attr.data-tone]="tone()" data-testid="coach-grade">
            {{ gradeWord() }} <i data-testid="coach-basis">{{ verdict().basis }}</i>
          </span>
          <!-- M6.4 (SPEC.md §10.1): the glossary, a native popover — light dismiss, top layer. -->
          <button
            type="button"
            class="terms"
            [attr.popovertarget]="termsId"
            [attr.aria-controls]="termsId"
            data-testid="coach-terms"
          >
            Terms
          </button>
        </div>
        <div
          #glossary
          class="glossary"
          popover
          role="dialog"
          [id]="termsId"
          [attr.aria-labelledby]="termsId + '-title'"
          data-testid="coach-glossary"
          (beforetoggle)="onGlossaryToggle($event)"
          (toggle)="onGlossaryShown($event)"
        >
          <p class="glossary-title" [id]="termsId + '-title'">Terms</p>
          <dl>
            @for (entry of glossaryEntries; track entry.term) {
              <div class="entry">
                <dt>{{ entry.term }}</dt>
                <dd>{{ entry.definition }}</dd>
              </div>
            }
          </dl>
          <button
            type="button"
            class="close"
            [attr.popovertarget]="termsId"
            popovertargetaction="hide"
            #glossaryClose
            data-testid="coach-glossary-close"
          >
            Close
          </button>
        </div>
        <p class="say" [id]="sayId" data-testid="coach-say">{{ line() }}</p>
        @if (detail(); as text) {
          <p class="detail" data-testid="coach-detail">{{ text }}</p>
        }
        @if (trade(); as t) {
          <div class="trade" data-testid="coach-trade">
            <mj-tile [tile]="t.mine" size="opponent" [ariaLabel]="'Your cut, ' + name(t.mine)" />
            <b>{{ t.mineCount }}</b>
            <span class="arrow" aria-hidden="true">to</span>
            <mj-tile [tile]="t.best" size="opponent" [ariaLabel]="'Better cut, ' + name(t.best)" />
            <b>{{ t.bestCount }}</b>
            <span class="unit">tiles that help</span>
          </div>
        }
        <p class="exact" data-testid="coach-in-numbers"><b>In numbers:</b> {{ template() }}</p>
        <div class="actions">
          <ng-content select="[mjCoachActions]" />
        </div>
        <ng-content />
      </div>
    </section>

    @if (cuts().length > 0) {
      <section class="chips-card" [attr.aria-labelledby]="cutsId" data-testid="coach-cuts">
        <p class="chips-title" [id]="cutsId">Every cut, counted</p>
        <p class="sub">{{ cutsNote() }}</p>
        <ul class="cuts">
          @for (cut of cuts(); track cut.tile) {
            <li
              [class.is-best]="cut.best"
              [class.is-you]="cut.yours && !cut.best"
              [class.drop]="cut.drop"
              [attr.data-testid]="'cut-' + cut.tile"
            >
              <mj-tile [tile]="cut.tile" size="opponent" [ariaLabel]="'Cut ' + name(cut.tile)" />
              <b>{{ cut.value }}</b>
              <span class="label">{{ cut.label }}</span>
            </li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: 16px;
      align-content: start;
      color: var(--plum);
    }

    .coach {
      display: grid;
      grid-template-columns: 64px minmax(0, 1fr);
      gap: 12px;
      align-items: start;
    }

    .face {
      margin-block-start: 8px;
    }

    /* The speech bubble (prototype .bubble): a card with a point toward the coach. */
    .bubble {
      position: relative;
      padding: 16px 18px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
      transform-origin: 0 30px;
    }

    .bubble::before {
      content: '';
      position: absolute;
      inset-inline-start: -9px;
      inset-block-start: 26px;
      width: 20px;
      height: 20px;
      border-radius: 4px;
      background: var(--card);
      rotate: 45deg;
    }

    .head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .terms,
    .close {
      min-height: 32px;
      padding: 0 12px;
      border: 0;
      border-radius: 999px;
      background: var(--lilac);
      color: var(--plum);
      font: 700 13px/1 var(--font);
      cursor: pointer;
    }

    .close {
      justify-self: end;
      min-height: 40px;
      padding: 0 16px;
    }

    /* The popover: a Mochi card in the top layer, centred (the UA's own placement). */
    .glossary {
      width: min(92vw, 30rem);
      max-height: min(80dvh, 36rem);
      margin: auto;
      padding: 16px 18px;
      border: 0;
      border-radius: 26px;
      background: var(--card);
      color: var(--plum);
      box-shadow: 0 5px 0 var(--lift);
      font: 500 14px/1.5 var(--font);
    }

    .glossary:popover-open {
      display: grid;
      gap: 10px;
    }

    .glossary::backdrop {
      background: var(--scrim);
    }

    .glossary-title {
      margin: 0;
      font-size: 17px;
      font-weight: 800;
    }

    .glossary dl {
      display: grid;
      gap: 8px;
      margin: 0;
    }

    .glossary dt {
      font-weight: 800;
    }

    .glossary dd {
      margin: 0;
      color: var(--muted);
    }

    .tag {
      display: inline-flex;
      gap: 6px;
      align-items: center;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 800;
    }

    .tag[data-tone='slip'] {
      background: var(--berry-soft);
      color: var(--berry);
    }

    .tag[data-tone='good'] {
      background: var(--jade-soft);
      color: var(--jade);
    }

    .tag[data-tone='note'] {
      background: var(--lilac);
      color: var(--plum);
    }

    .tag i {
      font-style: normal;
      font-weight: 500;
      color: var(--muted);
    }

    .tag[data-tone='note'] i {
      color: var(--plum);
    }

    .say {
      margin: 10px 0 6px;
      font-size: 22px;
      font-weight: 800;
      line-height: 1.3;
    }

    .detail {
      margin: 0 0 8px;
    }

    .trade {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin: 10px 0 12px;
      padding: 10px 12px 12px;
      border-radius: 18px;
      background: var(--lilac);
    }

    .trade b {
      font-variant-numeric: tabular-nums;
    }

    .trade .arrow,
    .trade .unit {
      color: var(--muted);
      font-weight: 800;
    }

    .trade .unit {
      font-weight: 500;
    }

    .exact {
      margin: 0 0 14px;
      padding-block-start: 10px;
      border-block-start: 2px dotted var(--dots);
      font-size: 13px;
      color: var(--muted);
    }

    .exact b {
      color: var(--plum);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .actions:empty {
      display: none;
    }

    /* On the game stage, in a box shorter than the bubble (the flag on a phone): the answers stay
       at the foot of the box while the rest scrolls above them (S06 review, S4). */
    :host-context(.mj-coach-dock) .actions:not(:empty) {
      position: sticky;
      /* To the box's very edge, over its padding, which the box declares. */
      bottom: calc(-1 * var(--mj-sticky-inset, 0px));
      z-index: 1;
      padding-block: 8px;
      background: var(--card);
    }

    .chips-card {
      padding: 16px 18px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
    }

    .chips-title {
      margin: 0 0 2px;
      font-size: 17px;
      font-weight: 800;
    }

    .sub {
      margin: 0 0 10px;
      font-size: 13px;
      color: var(--muted);
    }

    .cuts {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
      gap: 8px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .cuts li {
      display: grid;
      justify-items: center;
      gap: 4px;
      padding: 8px 4px 6px;
      border-radius: 18px;
      background: var(--well);
      text-align: center;
      line-height: 1.2;
    }

    .cuts b {
      font-size: 18px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
    }

    .cuts .label {
      font-size: 13px;
      color: var(--muted);
    }

    .cuts .is-best {
      background: var(--jade-soft);
      box-shadow: inset 0 0 0 2px var(--jade);
    }

    .cuts .is-best .label {
      color: var(--jade);
      font-weight: 700;
    }

    .cuts .is-you {
      background: var(--berry-soft);
      box-shadow: inset 0 0 0 2px var(--berry);
    }

    .cuts .is-you .label {
      color: var(--berry);
      font-weight: 700;
    }

    /* A cut that goes back a step: only its tile fades. The words stay full strength — faded text
       on a berry chip fell to 3.7:1, under AA (review, spec 2). */
    .cuts .drop mj-tile {
      opacity: 0.6;
    }
  `,
})
export class CoachBubbleComponent {
  private readonly settings = inject(SettingsService);
  private readonly motion = inject(MotionService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly verdict = input.required<Verdict>();
  /**
   * The *In numbers* text. Defaults to the verdict's own §6.6 template; a caller that already has
   * it from the coach worker may pass it in, and it must be that same template.
   */
  readonly explanation = input<string | null>(null);
  /** Whether to draw the cut chips under the bubble, for the kinds that have a table of cuts. */
  readonly showCuts = input(true);
  /**
   * **[M4.3]** A hint: the verdict is the one the coach's own pick would get, not a move the learner
   * made, so nothing is marked `yours` and there is no "your cut against the better one" row.
   */
  readonly hint = input(false);
  /** Mochi's sentence, when the caller has a better one than the verdict's (a hint's "I'd cut…"). */
  readonly say = input<string | null>(null);

  protected readonly sayId = `mj-coach-say-${String(++nextId)}`;
  protected readonly cutsId = `mj-coach-cuts-${String(nextId)}`;
  protected readonly termsId = `mj-coach-terms-${String(nextId)}`;
  protected readonly glossaryEntries = GLOSSARY;

  private readonly glossary = viewChild<ElementRef<HTMLElement>>('glossary');
  private readonly glossaryClose = viewChild<ElementRef<HTMLButtonElement>>('glossaryClose');

  /**
   * Open, focus goes to Close; shut, the browser puts it back on Terms, which opened it. Close is
   * at the end of a list that scrolls on a short screen, so focusing it must not scroll: the
   * glossary opens at its first term (S08, seen in the visual baseline).
   */
  protected onGlossaryShown(event: Event): void {
    if ((event as Event & { newState?: string }).newState === 'open') {
      this.glossaryClose()?.nativeElement.focus({ preventScroll: true });
      const glossary = this.glossary()?.nativeElement;
      if (glossary !== undefined) glossary.scrollTop = 0;
    }
  }

  private escapeGuard: ((event: KeyboardEvent) => void) | null = null;

  /**
   * While the glossary is open, Escape is the glossary's: it closes it and goes no further. The
   * game screen binds Escape on the window (`game.component.ts → onKey`) to put back a chosen tile,
   * or else to *Pass*, and a hint's bubble is up while a prompt waits — without this, closing the
   * glossary would also do that. A capture listener on the window runs before any other handler.
   * It goes on at `beforetoggle`, which fires as the popover opens; `toggle` is queued, and an
   * Escape pressed at once reached the table first (S08).
   *
   * **[S08 review]** Tab is the glossary's too: it is a dialog drawn over the page, so focus cycles
   * inside it (today, Close is all there is to reach) rather than walking on to controls it covers.
   * `mjFocusTrap` is not used: it starts trapping when it is created, and this popover is in the
   * page from the start, open or not.
   */
  protected onGlossaryToggle(event: Event): void {
    const open = (event as Event & { newState?: string }).newState === 'open';
    this.removeEscapeGuard();
    if (!open) return;
    this.escapeGuard = (key: KeyboardEvent) => {
      const element = this.glossary()?.nativeElement;
      if (element?.matches(':popover-open') !== true) return;
      if (key.key === 'Escape') {
        key.preventDefault();
        key.stopPropagation();
        element.hidePopover();
      } else if (key.key === 'Tab') {
        key.preventDefault();
        key.stopPropagation();
        const items = [
          ...element.querySelectorAll<HTMLElement>(
            'button, a[href], [tabindex]:not([tabindex="-1"])',
          ),
        ];
        if (items.length === 0) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        const step = key.shiftKey ? -1 : 1;
        items[at === -1 ? 0 : (at + step + items.length) % items.length]!.focus();
      }
    };
    globalThis.addEventListener('keydown', this.escapeGuard, { capture: true });
  }

  private removeEscapeGuard(): void {
    if (this.escapeGuard === null) return;
    globalThis.removeEventListener('keydown', this.escapeGuard, { capture: true });
    this.escapeGuard = null;
  }

  protected readonly gradeWord = computed(() => GRADE_WORDS[this.verdict().grade]);
  protected readonly tone = computed(() => gradeTone(this.verdict().grade));
  protected readonly line = computed(() => this.say() ?? voiceLine(this.verdict()));
  protected readonly detail = computed(() => voiceDetail(this.verdict()));
  protected readonly template = computed(() => this.explanation() ?? explain(this.verdict()));

  /**
   * Your cut against the better one, with each one's count: efficiency short of best, and only when
   * both cuts keep the same shanten. Tiles that help are not comparable across shanten — a cut that
   * goes back a step usually has *more* of them — so there the row would make the better cut look
   * worse; the detail sentence says what happened instead.
   */
  protected readonly trade = computed<Trade | null>(() => {
    const v = this.verdict();
    if (this.hint() || v.kind !== 'efficiency' || v.grade === 'best') return null;
    const kind = tileStrToKind(v.chosen);
    const mine = v.table.find((row) => tileStrToKind(row.tile) === kind);
    const best = v.table[0];
    const better = v.better?.[0] ?? best?.tile;
    if (mine === undefined || best === undefined || better === undefined) return null;
    if (mine.shanten !== best.shanten) return null;
    return { mine: v.chosen, mineCount: mine.ukeire, best: better, bestCount: best.ukeire };
  });

  protected readonly cuts = computed<Cut[]>(() => {
    if (!this.showCuts()) return [];
    const v = this.verdict();
    const hint = this.hint();
    switch (v.kind) {
      case 'efficiency': {
        const top = v.table[0];
        if (top === undefined) return [];
        // Efficiency rows are faces (`5p` stands for a red 5p too), so yours is matched by kind.
        const chosen = tileStrToKind(v.chosen);
        return v.table.map((row) => {
          const best = row.shanten === top.shanten && row.ukeire === top.ukeire;
          const yours = !hint && tileStrToKind(row.tile) === chosen;
          return {
            tile: row.tile,
            value: String(row.ukeire),
            label: labelOf(best, yours, 'best', shantenName(row.shanten)),
            best,
            yours,
            drop: row.shanten > top.shanten,
          };
        });
      }
      case 'defense': {
        // Defense keeps red fives as rows of their own, so yours is the exact tile.
        const safest = v.table.rows[0]?.tier;
        return v.table.rows.map((row) => {
          const best = row.tier === safest;
          const yours = !hint && row.tile === v.chosen;
          return {
            tile: row.tile,
            value: `T${String(row.tier)}`,
            label: labelOf(best, yours, 'best', 'tier'),
            best,
            yours,
            drop: false,
          };
        });
      }
      case 'dominated-discard': {
        // A tile that dominates yours is at least as quick and strictly safer: `safer`, not `best`
        // — there may be several, and none is ranked above the others. Rows are exact tiles (a red
        // and a plain five apart), so yours is the exact tile, by kind only if no row is.
        const better = new Set(v.better ?? []);
        const exact = v.table.some((row) => row.tile === v.chosen);
        return v.table.map((row) => {
          const safer = better.has(row.tile);
          const yours =
            !hint &&
            (exact ? row.tile === v.chosen : tileStrToKind(row.tile) === tileStrToKind(v.chosen));
          return {
            tile: row.tile,
            value: String(row.ukeire),
            label: labelOf(safer, yours, 'safer', `T${String(row.tier)}`),
            best: safer,
            yours,
            drop: false,
          };
        });
      }
      default:
        return [];
    }
  });

  protected readonly cutsNote = computed(() => {
    switch (this.verdict().kind) {
      case 'defense':
        return 'How dangerous each discard is, safest first. Tiers are a heuristic.';
      case 'dominated-discard':
        return 'Tiles that would help after each discard, and its danger tier.';
      default:
        return 'Tiles that would help after each discard. Fewer shanten first.';
    }
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.removeEscapeGuard());
    // The bubble pops out of the coach once per verdict, after the render that shows it.
    let shown: Verdict | null = null;
    afterRenderEffect(() => {
      const verdict = this.verdict();
      if (verdict === shown) return;
      shown = verdict;
      const root = this.host.nativeElement;
      const bubble = root.querySelector<HTMLElement>('.bubble');
      const face = root.querySelector<HTMLElement>('.face');
      if (bubble !== null) this.motion.play(bubble, 'bubble');
      if (face !== null) this.motion.play(face, 'buddy');
    });
  }

  protected name(tile: TileStr): string {
    return tileName(tile, this.settings.tileNaming());
  }
}
