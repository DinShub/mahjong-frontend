import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import type { WaitsVerdict, WaitShape } from '@coach/verdict.js';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { TileComponent } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

const SHAPE_NAMES: Readonly<Record<WaitShape, string>> = {
  ryanmen: 'two-sided (ryanmen)',
  kanchan: 'middle (kanchan)',
  penchan: 'edge (penchan)',
  shanpon: 'pair (shanpon)',
  tanki: 'single (tanki)',
};

interface Row {
  tile: TileStr;
  left: number;
  dead: boolean;
  shapes: string;
  example: string;
  picked: boolean;
}

/**
 * The waits, every one (M3.6): how many of each are still unseen, the shapes it completes, and one
 * way the hand reads with it. The learner's picks are marked against them — found, missed, or a
 * tile that is not a wait at all.
 */
@Component({
  selector: 'mj-waits-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TileComponent],
  host: { class: 'mj-card', '[attr.data-testid]': '"waits-table"' },
  template: `
    <h3>{{ verdict().table.tenpai ? 'The waits' : 'Not ready' }}</h3>
    @if (!verdict().table.tenpai) {
      <p data-testid="waits-not-tenpai">
        This hand is not tenpai: no tile completes it. It still needs one more useful tile before it
        waits on anything.
      </p>
    } @else {
      <ul class="rows">
        @for (row of rows(); track row.tile) {
          <li [attr.data-testid]="'wait-row-' + row.tile" [class.found]="row.picked">
            <mj-tile [tile]="row.tile" size="meld" [ariaLabel]="name(row.tile)" />
            <div class="text">
              <p>
                <b>{{ row.picked ? 'You found it' : 'Missed' }}</b>
                · {{ row.dead ? 'none left: every copy is visible' : row.left + ' left' }}
              </p>
              <p class="muted">{{ row.shapes }}</p>
              <p class="muted mono">{{ row.example }}</p>
            </div>
          </li>
        }
      </ul>
    }
    @if (extras().length > 0) {
      <p class="extras" data-testid="waits-extras">
        You also picked {{ extrasText() }}: {{ extras().length === 1 ? 'it is' : 'they are' }} not a
        wait.
      </p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: 10px;
    }

    h3 {
      margin: 0;
      font-size: 17px;
      font-weight: 800;
    }

    p {
      margin: 0;
    }

    .rows {
      display: grid;
      gap: 8px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      gap: 12px;
      align-items: center;
      padding: 8px 12px;
      border-radius: 18px;
      background: var(--berry-soft);
    }

    li.found {
      background: var(--jade-soft);
    }

    .text {
      display: grid;
      gap: 2px;
    }

    .muted {
      color: var(--muted);
      font-size: 13px;
    }

    .mono {
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }

    .extras {
      color: var(--berry);
      font-weight: 700;
    }
  `,
})
export class WaitsTableComponent {
  private readonly settings = inject(SettingsService);

  readonly verdict = input.required<WaitsVerdict>();

  private readonly picked = computed(() => {
    const chosen = this.verdict().chosen;
    return new Set<string>(chosen === 'not-tenpai' ? [] : chosen);
  });

  protected readonly rows = computed<Row[]>(() =>
    this.verdict().table.waits.map((wait) => ({
      tile: wait.tile,
      left: wait.left,
      dead: wait.dead,
      shapes: wait.shapes.map((shape) => SHAPE_NAMES[shape]).join(', '),
      example: wait.decompositions[0] ?? '',
      picked: this.picked().has(wait.tile),
    })),
  );

  protected readonly extras = computed<TileStr[]>(() => {
    const waits = new Set<string>(this.verdict().table.waits.map((w) => w.tile));
    return [...this.picked()].filter((tile) => !waits.has(tile)) as TileStr[];
  });

  protected readonly extrasText = computed(() =>
    this.extras()
      .map((tile) => this.name(tile))
      .join(', '),
  );

  protected name(tile: TileStr): string {
    return tileName(tile, this.settings.tileNaming());
  }
}
