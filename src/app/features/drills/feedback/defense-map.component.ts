import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { TIER_NAMES } from '@coach/defense.js';
import { windName } from '@coach/position.js';
import type { Position } from '@coach/position.js';
import type { DefenseVerdict, Tier } from '@coach/verdict.js';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { TileComponent } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

interface PickLine {
  order: number;
  tile: TileStr;
  tier: string;
  best: boolean;
  /** What was safer, when the pick was not the safest left. */
  better: TileStr[];
}

interface Row {
  tile: TileStr;
  tier: Tier;
  tierName: string;
  reasons: string[];
  pick: number | null;
}

/**
 * The tier map (M3.8, AC-D7): every tile in the hand with its danger tier and every reason for it,
 * safest first, under a badge that says these tiers are a **heuristic** — a reading of the table,
 * not a fact about the opponent's hand (A16). Above it, the learner's three picks in order, each
 * judged against the tiles still left when it was made.
 */
@Component({
  selector: 'mj-defense-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TileComponent],
  host: { class: 'mj-card', '[attr.data-testid]': '"defense-map"' },
  template: `
    <div class="head">
      <h3>The tier map</h3>
      <span class="badge" data-testid="defense-basis">heuristic</span>
    </div>
    <p class="sub">
      Against {{ threats() }}. T0 is safe, T4 is high. Tiers read the table; they cannot see the
      riichi hand.
    </p>

    <ol class="picks" aria-label="Your picks">
      @for (line of picks(); track line.order) {
        <li [class.best]="line.best" [attr.data-testid]="'defense-pick-' + line.order">
          <span class="order">{{ line.order }}</span>
          <mj-tile [tile]="line.tile" size="meld" [ariaLabel]="name(line.tile)" />
          <span>
            <b>{{ line.tier }}</b>
            —
            @if (line.best) {
              the safest left
            } @else {
              {{ betterText(line.better) }} {{ line.better.length === 1 ? 'was' : 'were' }} safer
            }
          </span>
        </li>
      }
    </ol>

    <ul class="rows">
      @for (row of rows(); track row.tile) {
        <li [attr.data-testid]="'tier-row-' + row.tile" [attr.data-tier]="row.tier">
          <mj-tile [tile]="row.tile" size="meld" [ariaLabel]="name(row.tile)" />
          <div class="text">
            <p>
              <b [class]="'tier t' + row.tier" data-testid="tier-name">{{ row.tierName }}</b>
              @if (row.pick !== null) {
                <span class="yours">your pick {{ row.pick }}</span>
              }
            </p>
            <ul class="reasons" data-testid="tier-reasons">
              @for (reason of row.reasons; track $index) {
                <li>{{ reason }}</li>
              }
            </ul>
          </div>
        </li>
      }
    </ul>
  `,
  styles: `
    :host {
      display: grid;
      gap: 10px;
    }

    p {
      margin: 0;
    }

    .head {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    h3 {
      margin: 0;
      font-size: 17px;
      font-weight: 800;
    }

    .badge {
      padding: 2px 10px;
      border-radius: 999px;
      background: var(--lilac);
      font-size: 13px;
      font-weight: 800;
    }

    .sub {
      font-size: 13px;
      color: var(--muted);
    }

    .picks,
    .rows,
    .reasons {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .picks {
      display: grid;
      gap: 6px;
    }

    .picks li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      padding: 6px 12px;
      border-radius: 18px;
      background: var(--berry-soft);
    }

    .picks li.best {
      background: var(--jade-soft);
    }

    .order {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--butter);
      color: var(--face-ink);
      font-weight: 800;
    }

    .rows {
      display: grid;
      gap: 6px;
    }

    .rows > li {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 8px 12px;
      border-radius: 18px;
      background: var(--well);
    }

    .text {
      display: grid;
      gap: 2px;
    }

    .tier.t0,
    .tier.t1 {
      color: var(--jade);
    }

    .tier.t2 {
      color: var(--butter);
    }

    .tier.t3,
    .tier.t4 {
      color: var(--berry);
    }

    .yours {
      margin-inline-start: 8px;
      font-size: 13px;
      font-weight: 800;
    }

    .reasons {
      font-size: 13px;
      color: var(--muted);
    }
  `,
})
export class DefenseMapComponent {
  private readonly settings = inject(SettingsService);

  /** The three picks' verdicts, in order. Each carries the full table. */
  readonly verdicts = input.required<readonly DefenseVerdict[]>();
  readonly position = input.required<Position>();

  private readonly table = computed(() => this.verdicts()[0]?.table ?? { threats: [], rows: [] });

  protected readonly threats = computed(() => {
    const p = this.position();
    return this.table()
      .threats.map((seat) => `${windName(seat, p.dealer)}’s riichi`)
      .join(' and ');
  });

  protected readonly picks = computed<PickLine[]>(() => {
    const rows = this.table().rows;
    return this.verdicts().map((v, i) => {
      const tier = rows.find((r) => r.tile === v.chosen)?.tier;
      return {
        order: i + 1,
        tile: v.chosen,
        tier: tier === undefined ? '' : TIER_NAMES[tier],
        best: v.grade === 'best',
        better: v.better ?? [],
      };
    });
  });

  protected readonly rows = computed<Row[]>(() => {
    const picked = this.verdicts().map((v) => v.chosen);
    return this.table().rows.map((row) => {
      const index = picked.indexOf(row.tile);
      return {
        tile: row.tile,
        tier: row.tier,
        tierName: TIER_NAMES[row.tier],
        reasons: row.reasons,
        pick: index < 0 ? null : index + 1,
      };
    });
  });

  protected name(tile: TileStr): string {
    return tileName(tile, this.settings.tileNaming());
  }

  protected betterText(tiles: readonly TileStr[]): string {
    return tiles.map((t) => this.name(t)).join(', ');
  }
}
