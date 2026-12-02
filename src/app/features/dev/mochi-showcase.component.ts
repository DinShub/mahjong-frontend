import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { analyzeDefense, gradeDefense } from '@coach/defense.js';
import { analyzeEfficiency, gradeEfficiency } from '@coach/efficiency.js';
import { viewOf } from '@coach/testkit.js';
import type { PositionSpec } from '@coach/testkit.js';
import type { Verdict } from '@coach/verdict.js';
import type { DiscardWire } from '@contracts/actions';
import type { TileStr } from '@contracts/tiles';

import { CoachBubbleComponent } from '@shared/coach/coach-bubble.component';

import { HandComponent } from '@features/game/render/hand.component';
import { PondComponent } from '@features/game/render/pond.component';

type Choice = 'inaccuracy' | 'mistake' | 'best' | 'defense';

/** The prototype's own position: a 1-shanten hand, the learner about to cut 3m. */
const ONE_SHANTEN: PositionSpec = { hand: '34m46p89s11122z55z', drawn: '5z' };

const WEST_RIICHI: PositionSpec = {
  hand: '239m567p456s5577z',
  drawn: '2s',
  seats: {
    0: { pond: '9s 8s 1p' },
    1: { pond: '2z 7m 3s' },
    2: { pond: '1z 9m 4pr', riichi: true },
    3: { pond: '4z 6m 2s' },
  },
};

const discard = (tile: TileStr, extra: Partial<DiscardWire> = {}): DiscardWire => ({
  tile,
  tsumogiri: false,
  riichiDeclaration: false,
  calledBy: null,
  ...extra,
});

/**
 * **Development builds only** (`app.routes.ts` adds the route under `ngDevMode`; a production build
 * drops it and everything it imports).
 *
 * Dark Mochi's coach pieces before any screen uses them (TASKS D.7, D.10, D.11): the coach bubble
 * with real verdicts from the analyzers, the better cut ringed and tagged in a hand, and a flagged
 * discard in a pond. M3.5, M4.3, M4.4 and M4.7 put these on real screens; until then this is where
 * the running app shows them, and where the e2e suite checks them, motion included.
 */
@Component({
  selector: 'mj-mochi-showcase',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CoachBubbleComponent, HandComponent, PondComponent, RouterLink],
  host: { '[attr.data-testid]': '"mochi-showcase"' },
  template: `
    <main class="mj-page wide">
      <h1>Mochi, the coach</h1>
      <p class="lede">
        Development only: the coach's pieces as M3 and M4 will use them, from real verdicts.
      </p>

      <div class="row" role="group" aria-label="Which verdict">
        @for (option of options; track option.key) {
          <button
            type="button"
            class="mj-button"
            [class.primary]="choice() === option.key"
            [attr.aria-pressed]="choice() === option.key"
            [attr.data-testid]="'show-' + option.key"
            (click)="choice.set(option.key)"
          >
            {{ option.label }}
          </button>
        }
      </div>

      <div class="stage">
        <section class="table" aria-label="Your hand and pond">
          <mj-pond [discards]="pond" [flaggedIndex]="1" testId="showcase-pond" />
          <mj-hand
            [hand]="hand()"
            [drawn]="drawn()"
            [interactive]="true"
            [betterTile]="better()"
            testId="showcase-hand"
          />
        </section>

        <mj-coach-bubble [verdict]="verdict()">
          <div mjCoachActions>
            <button type="button" class="mj-button" data-testid="take-back">Take it back</button>
            <button type="button" class="mj-button primary" data-testid="keep-playing">
              Keep playing
            </button>
          </div>
          <p class="note">Taking it back turns this into a practice game.</p>
        </mj-coach-bubble>
      </div>

      <p><a routerLink="/">Back to home</a></p>
    </main>
  `,
  styles: `
    .wide {
      max-width: 72rem;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .stage {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 430px);
      gap: 24px;
      align-items: start;
    }

    @media (max-width: 900px) {
      .stage {
        grid-template-columns: minmax(0, 1fr);
      }
    }

    .table {
      display: grid;
      justify-items: center;
      gap: 32px;
      padding: 28px 16px 36px;
      border-radius: 40px;
      background: radial-gradient(circle at 50% 45%, var(--tray-hi), var(--tray) 70%);
      box-shadow:
        0 0 0 8px var(--tray-rim),
        0 12px 0 8px var(--tray-base);
      overflow-x: auto;
    }

    .note {
      margin: 10px 0 0;
      font-size: 13px;
      color: var(--muted);
    }
  `,
})
export class MochiShowcaseComponent {
  protected readonly options: readonly { key: Choice; label: string }[] = [
    { key: 'inaccuracy', label: 'Inaccuracy' },
    { key: 'mistake', label: 'Mistake' },
    { key: 'best', label: 'Best' },
    { key: 'defense', label: 'Defense' },
  ];

  protected readonly choice = signal<Choice>('inaccuracy');

  private readonly efficiency = analyzeEfficiency(viewOf(ONE_SHANTEN));
  private readonly defense = analyzeDefense(viewOf(WEST_RIICHI));

  protected readonly verdict = computed<Verdict>(() => {
    switch (this.choice()) {
      case 'mistake':
        return gradeEfficiency(this.efficiency, '1z');
      case 'best':
        return gradeEfficiency(this.efficiency, '8s');
      case 'defense':
        return gradeDefense(this.defense, '6p');
      default:
        return gradeEfficiency(this.efficiency, '3m');
    }
  });

  private readonly view = computed(() =>
    viewOf(this.choice() === 'defense' ? WEST_RIICHI : ONE_SHANTEN),
  );

  protected readonly hand = computed(() => {
    const me = this.view().players[0]!;
    return me.hand ?? [];
  });

  protected readonly drawn = computed<TileStr | null>(() => this.view().players[0]!.drawn);

  /** The tile the bubble names as the better cut, ringed in the hand. */
  protected readonly better = computed<TileStr | null>(() => {
    const v = this.verdict();
    return v.kind === 'efficiency' || v.kind === 'defense' ? (v.better?.[0] ?? null) : null;
  });

  /** The learner's pond, with the cut the coach flagged (the second) ringed in berry. */
  protected readonly pond: DiscardWire[] = [
    discard('1z'),
    discard('3m'),
    discard('9p', { tsumogiri: true }),
    discard('2s'),
  ];
}
