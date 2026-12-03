import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';

import type { WaitsAnswer } from '@coach/verdict.js';
import { kindToStr } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { TileComponent } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

const SUITS: readonly { name: string; kinds: number[] }[] = [
  { name: 'Characters', kinds: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
  { name: 'Circles', kinds: [9, 10, 11, 12, 13, 14, 15, 16, 17] },
  { name: 'Bamboo', kinds: [18, 19, 20, 21, 22, 23, 24, 25, 26] },
  { name: 'Honours', kinds: [27, 28, 29, 30, 31, 32, 33] },
];

/**
 * The waits answer (M3.6): all 34 kinds, any number of them toggled on, or *Not tenpai* — the two
 * are exclusive, so choosing one clears the other. Every toggle is a button with `aria-pressed`,
 * named by its tile, so the picker is the same with a keyboard and a screen reader as with a tap.
 */
@Component({
  selector: 'mj-waits-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TileComponent],
  host: { '[attr.data-testid]': '"waits-picker"' },
  template: `
    <div class="suits">
      @for (suit of suits; track suit.name) {
        <div class="suit" role="group" [attr.aria-label]="suit.name">
          @for (tile of tilesOf(suit.kinds); track tile) {
            <button
              type="button"
              class="kind"
              [attr.aria-pressed]="picked().has(tile)"
              [attr.aria-label]="name(tile)"
              [attr.data-testid]="'wait-' + tile"
              [disabled]="disabled()"
              (click)="toggle(tile)"
            >
              <mj-tile [tile]="tile" size="opponent" [selected]="picked().has(tile)" />
            </button>
          }
        </div>
      }
    </div>
    <div class="row">
      <button
        type="button"
        class="mj-button not-tenpai"
        [attr.aria-pressed]="notTenpai()"
        data-testid="not-tenpai"
        [disabled]="disabled()"
        (click)="toggleNotTenpai()"
      >
        Not tenpai
      </button>
      <button
        type="button"
        class="mj-button primary"
        data-testid="check-waits"
        [disabled]="disabled() || !ready()"
        (click)="submit()"
      >
        Check
      </button>
    </div>
    <p class="mj-sr-only" aria-live="polite">{{ summary() }}</p>
  `,
  styles: `
    :host {
      display: grid;
      gap: 12px;
    }

    .suits {
      display: grid;
      gap: 6px;
    }

    .suit {
      display: grid;
      grid-template-columns: repeat(9, minmax(0, 34px));
      gap: 4px;
    }

    .kind {
      display: grid;
      place-items: center;
      min-height: 44px;
      padding: 2px 0 6px;
      border: 0;
      border-radius: 12px;
      background: var(--well);
      cursor: pointer;
    }

    .kind[aria-pressed='true'] {
      background: var(--butter);
    }

    .kind:disabled {
      cursor: default;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .not-tenpai[aria-pressed='true'] {
      background: var(--butter);
      color: var(--face-ink);
    }
  `,
})
export class WaitsPickerComponent {
  private readonly settings = inject(SettingsService);

  readonly disabled = input(false);
  readonly answer = output<WaitsAnswer>();

  protected readonly suits = SUITS;
  protected readonly picked = signal<ReadonlySet<TileStr>>(new Set());
  protected readonly notTenpai = signal(false);
  protected readonly ready = computed(() => this.notTenpai() || this.picked().size > 0);

  protected readonly summary = computed(() => {
    if (this.notTenpai()) return 'Not tenpai chosen';
    const tiles = [...this.picked()];
    return tiles.length === 0 ? '' : `Chosen: ${tiles.map((t) => this.name(t)).join(', ')}`;
  });

  protected tilesOf(kinds: readonly number[]): TileStr[] {
    return kinds.map((kind) => kindToStr(kind));
  }

  protected name(tile: TileStr): string {
    return tileName(tile, this.settings.tileNaming());
  }

  protected toggle(tile: TileStr): void {
    const next = new Set(this.picked());
    if (next.has(tile)) next.delete(tile);
    else next.add(tile);
    this.picked.set(next);
    this.notTenpai.set(false);
  }

  protected toggleNotTenpai(): void {
    this.notTenpai.update((on) => !on);
    if (this.notTenpai()) this.picked.set(new Set());
  }

  protected submit(): void {
    if (!this.ready()) return;
    // Kinds in table order, so an answer reads the way the waits are listed.
    const order = SUITS.flatMap((s) => this.tilesOf(s.kinds));
    this.answer.emit(
      this.notTenpai() ? 'not-tenpai' : order.filter((tile) => this.picked().has(tile)),
    );
  }
}
