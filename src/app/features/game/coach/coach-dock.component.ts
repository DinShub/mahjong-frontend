import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
} from '@angular/core';

import type { Hint } from '@coach/game.js';
import type { Action } from '@contracts/actions';

import { SettingsService } from '@core/settings/settings.service';
import type { TileNaming } from '@core/settings/settings.service';

import { CoachBubbleComponent } from '@shared/coach/coach-bubble.component';
import { CoachFaceComponent } from '@shared/coach/coach-face.component';
import { tileName } from '@shared/tiles/tile-names';

import type { CoachFlag, HintState } from '../play.service';

/** Mochi's sentence for a move it would make. */
function describeMove(action: Action, naming: TileNaming): string {
  switch (action.type) {
    case 'discard':
      return action.riichi === true
        ? `I'd declare riichi, cutting the ${tileName(action.tile, naming)}.`
        : `I'd cut the ${tileName(action.tile, naming)}.`;
    case 'tsumo':
      return 'Tsumo! This hand is a win.';
    case 'ron':
      return 'Ron! That tile wins.';
    default:
      return `I'd go for ${moveName(action, naming)}.`;
  }
}

/** A move as a phrase: "cutting the 5 of circles", "calling pon", "a closed kan". */
function moveName(action: Action, naming: TileNaming): string {
  switch (action.type) {
    case 'discard':
      return action.riichi === true
        ? `riichi on the ${tileName(action.tile, naming)}`
        : `cutting the ${tileName(action.tile, naming)}`;
    case 'chi':
      return `calling chi with the ${action.tiles.map((tile) => tileName(tile, naming)).join(' and ')}`;
    case 'pon':
      return 'calling pon';
    case 'daiminkan':
      return 'calling an open kan';
    case 'ankan':
      return 'a closed kan';
    case 'shouminkan':
      return 'an added kan';
    case 'kyuushu':
      return 'the nine-terminal draw';
    case 'pass':
      return 'passing';
    default:
      return action.type;
  }
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "a, b and c". */
function listOf(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]!}`;
}

/** Mochi's whole line for a hint: the move, or why there is none. */
export function hintSentence(hint: Hint, naming: TileNaming): string {
  const best = hint.best;
  if (best === null) {
    return hint.avoid.length === 0
      ? "I don't grade this choice: any of these is yours to make."
      : `I'd avoid ${listOf(hint.avoid.map((move) => moveName(move, naming)))}. I don't grade the rest, so that choice is yours.`;
  }
  const tied = hint.ties.flatMap((move) =>
    move.type === 'discard' ? [`the ${tileName(move.tile, naming)}`] : [],
  );
  return tied.length === 0
    ? describeMove(best, naming)
    : `${describeMove(best, naming)} ${capitalized(listOf(tied))} ${tied.length === 1 ? 'grades' : 'grade'} the same.`;
}

/**
 * The coach on the game stage (M4.3, M4.4): the flag with **Take it back** and **Keep playing**, or
 * the hint the learner asked for. Never a modal — the board stays readable beside it (`SPEC.md`
 * §7.3: "a non-blocking banner") — and silent mode never draws it at all (AC-G3).
 *
 * When a flag appears the table is waiting on it, so focus moves to *Keep playing*: a keyboard
 * player can answer it at once, and a screen reader hears Mochi's line first.
 */
@Component({
  selector: 'mj-coach-dock',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CoachBubbleComponent, CoachFaceComponent],
  host: { class: 'mj-coach-dock', '[attr.data-testid]': '"coach-dock"' },
  template: `
    @if (flag(); as flagged) {
      <div class="card" role="region" aria-label="Coach" data-testid="coach-flag">
        <mj-coach-bubble [verdict]="flagged.verdict" [explanation]="flagged.explanation">
          <div mjCoachActions class="buttons">
            <button
              type="button"
              class="mj-button"
              data-testid="take-back"
              (click)="takeBack.emit()"
            >
              Take it back
            </button>
            <button
              type="button"
              class="mj-button primary"
              data-testid="keep-playing"
              (click)="keepPlaying.emit()"
            >
              Keep playing
            </button>
          </div>
          <p class="note">Taking it back turns this into a practice game.</p>
        </mj-coach-bubble>
      </div>
    } @else {
      @if (hint(); as state) {
        <div class="card" role="region" aria-label="Hint" data-testid="coach-hint">
          @switch (state.status) {
            @case ('loading') {
              <p class="plain" role="status" data-testid="hint-loading">
                <mj-coach-face class="face" /> Thinking…
              </p>
            }
            @case ('failed') {
              <p class="plain" role="alert" data-testid="hint-failed">
                <mj-coach-face class="face" /> No hint this time: {{ state.message }}
              </p>
            }
            @case ('ready') {
              @if (state.hint.verdicts[0]; as verdict) {
                <mj-coach-bubble
                  [verdict]="verdict"
                  [explanation]="state.hint.explanation"
                  [hint]="true"
                  [say]="hintLine()"
                />
              } @else {
                <p class="plain" role="status" data-testid="hint-plain">
                  <mj-coach-face class="face" /> {{ hintLine() }}
                </p>
              }
            }
          }
          <div class="close">
            <button
              type="button"
              class="mj-button"
              data-testid="hint-close"
              (click)="closeHint.emit()"
            >
              Got it
            </button>
          </div>
        </div>
      }
    }
  `,
  styles: `
    :host {
      position: absolute;
      z-index: 15;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      pointer-events: none;
    }

    .card {
      --mj-sticky-inset: 14px;
      pointer-events: auto;
      max-height: 100%;
      overflow: auto;
      padding: 14px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
    }

    /* Portrait: drawn larger, as the overlays are; the box is twice the width it lays out in. */
    :host-context(.portrait) .card {
      zoom: 2;
    }

    .buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .note {
      margin: 8px 0 0;
      color: var(--muted);
      font-size: 13px;
    }

    .plain {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 0;
      font-size: 16px;
      font-weight: 700;
    }

    .plain .face {
      flex: none;
      width: 56px;
    }

    .close {
      display: flex;
      justify-content: flex-end;
      margin-block-start: 10px;
    }
  `,
})
export class CoachDockComponent {
  private readonly settings = inject(SettingsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly flag = input<CoachFlag | null>(null);
  /** The hint to show; `null` when none was asked for, or it was put away. */
  readonly hint = input<HintState | null>(null);

  readonly takeBack = output();
  readonly keepPlaying = output();
  readonly closeHint = output();

  protected readonly hintLine = computed(() => {
    const state = this.hint();
    return state?.status === 'ready' ? hintSentence(state.hint, this.settings.tileNaming()) : '';
  });

  constructor() {
    let focused: CoachFlag | null = null;
    afterRenderEffect(() => {
      const flag = this.flag();
      if (flag === null || flag === focused) return;
      focused = flag;
      const root = this.host.nativeElement;
      // Focus without scrolling the button into view: on a phone that scrolled the card past its
      // grade and Mochi's line, the very things a flag is for (S06 review, S4).
      root
        .querySelector<HTMLElement>('[data-testid="keep-playing"]')
        ?.focus({ preventScroll: true });
      const card = root.querySelector<HTMLElement>('[data-testid="coach-flag"]');
      if (card !== null) card.scrollTop = 0;
    });
  }
}
