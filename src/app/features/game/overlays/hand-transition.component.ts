import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import type { Wind } from '@contracts/actions';

import { WIND_NAME } from '../state/seat-position';

/**
 * The card between hands.
 *
 * It exists because the board is being rebuilt underneath it — every pond emptied, every hand
 * replaced — and a cut straight from a finished hand to a fresh one reads as a glitch. 400 ms is
 * the `hand-start` dwell, so this is on screen for exactly as long as the queue is holding.
 */
@Component({
  selector: 'mj-hand-transition',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'mj-hand-transition',
    role: 'status',
    'aria-live': 'polite',
    '[attr.data-testid]': '"hand-transition"',
  },
  template: `
    <div class="card">
      <span class="round" data-testid="transition-round">{{ title() }}</span>
      @if (honba() > 0) {
        <span class="honba">{{ honba() }} honba</span>
      }
    </div>
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: var(--scrim);
      z-index: 15;
      pointer-events: none;
    }

    /* A Mochi card, popping in on the soft spring (D.8, D.11). */
    .card {
      display: grid;
      gap: 4px;
      justify-items: center;
      padding: 20px 44px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
      animation: rise 260ms var(--spring-soft);
    }

    :host-context(.portrait) .card {
      zoom: 2;
    }

    .round {
      font-size: 28px;
      font-weight: 800;
    }

    .honba {
      font-size: 14px;
      color: var(--muted);
    }

    @keyframes rise {
      from {
        opacity: 0;
        transform: translateY(10px);
      }
    }

    /* Reduced motion — the system's or the app's own setting — is styles.scss's one global rule. */
  `,
})
export class HandTransitionComponent {
  readonly round = input.required<Wind>();
  readonly kyoku = input.required<number>();
  readonly honba = input(0);

  protected readonly title = computed(
    () => `${WIND_NAME[this.round()] ?? 'East'} ${String(this.kyoku())}`,
  );
}
