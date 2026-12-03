import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { shantenName } from '@coach/efficiency.js';
import type { EfficiencyVerdict } from '@coach/verdict.js';
import { tileStrToKind } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { TileComponent } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

interface Row {
  tile: TileStr;
  shanten: string;
  ukeire: number;
  accepts: { tile: TileStr; left: number }[];
  best: boolean;
  yours: boolean;
  /** `best`, `yours`, both, or nothing: the marks in words, so they are never colour alone. */
  marks: string;
}

/**
 * Every distinct discard, counted (M3.5, AC-D2): the shanten it leaves, how many tiles would help
 * after it, and which kinds those are with how many of each are still unseen. The best cut and the
 * learner's own are marked in words as well as colour. Best first, as the coach ranks them.
 */
@Component({
  selector: 'mj-efficiency-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TileComponent],
  host: { class: 'mj-card', '[attr.data-testid]': '"efficiency-table"' },
  template: `
    <h3 id="eff-table-heading">Every discard, counted</h3>
    <p class="sub">
      Shanten after the discard, then the tiles that would help: fewer shanten first.
    </p>
    <!-- On a narrow screen the table scrolls sideways; a keyboard can reach it to scroll it. -->
    <div class="scroll" role="region" tabindex="0" aria-labelledby="eff-table-heading">
      <table>
        <thead>
          <tr>
            <th scope="col">Discard</th>
            <th scope="col">Shanten</th>
            <th scope="col">Tiles that help</th>
            <th scope="col">Accepted</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.tile) {
            <tr
              [class.best]="row.best"
              [class.yours]="row.yours && !row.best"
              [attr.data-testid]="'eff-row-' + row.tile"
              [attr.data-best]="row.best"
              [attr.data-yours]="row.yours"
            >
              <th scope="row">
                <span class="cut">
                  <mj-tile [tile]="row.tile" size="opponent" [ariaLabel]="name(row.tile)" />
                  @if (row.marks) {
                    <span class="mark" data-testid="eff-mark">{{ row.marks }}</span>
                  }
                </span>
              </th>
              <td class="shanten">{{ row.shanten }}</td>
              <td class="num" data-testid="eff-ukeire">{{ row.ukeire }}</td>
              <td>
                <ul class="accepts" [attr.aria-label]="acceptsLabel(row)">
                  @for (accept of row.accepts; track accept.tile) {
                    <li>
                      <mj-tile [tile]="accept.tile" size="tiny" [ariaLabel]="name(accept.tile)" />
                      <span aria-hidden="true">×{{ accept.left }}</span>
                    </li>
                  } @empty {
                    <li class="none">none</li>
                  }
                </ul>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: 6px;
    }

    h3 {
      margin: 0;
      font-size: 17px;
      font-weight: 800;
    }

    .sub {
      margin: 0 0 6px;
      font-size: 13px;
      color: var(--muted);
    }

    .scroll {
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0 6px;
    }

    th,
    td {
      padding: 6px 8px;
      text-align: start;
      vertical-align: middle;
      background: var(--well);
    }

    /* "3-shanten" is one word to read; it does not break at its hyphen. */
    td.shanten {
      white-space: nowrap;
    }

    thead th {
      background: none;
      font-size: 13px;
      color: var(--muted);
      font-weight: 700;
      padding-block: 0;
    }

    tbody th {
      border-start-start-radius: 16px;
      border-end-start-radius: 16px;
    }

    tbody td:last-child {
      border-start-end-radius: 16px;
      border-end-end-radius: 16px;
    }

    tr.best > * {
      background: var(--jade-soft);
    }

    tr.yours > * {
      background: var(--berry-soft);
    }

    .cut {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .mark {
      font-size: 13px;
      font-weight: 800;
    }

    tr.best .mark {
      color: var(--jade);
    }

    tr.yours .mark {
      color: var(--berry);
    }

    .num {
      font-size: 18px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
    }

    .accepts {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 10px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .accepts li {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }

    .none {
      color: var(--muted);
    }
  `,
})
export class EfficiencyTableComponent {
  private readonly settings = inject(SettingsService);

  readonly verdict = input.required<EfficiencyVerdict>();

  protected readonly rows = computed<Row[]>(() => {
    const v = this.verdict();
    const top = v.table[0];
    const chosen = tileStrToKind(v.chosen);
    return v.table.map((row) => {
      const best = top !== undefined && row.shanten === top.shanten && row.ukeire === top.ukeire;
      // Rows are faces (`5p` stands for a red 5p as well), so the learner's is matched by kind.
      const yours = tileStrToKind(row.tile) === chosen;
      return {
        tile: row.tile,
        shanten: shantenName(row.shanten),
        ukeire: row.ukeire,
        accepts: row.accepts,
        best,
        yours,
        marks: [best ? 'best' : '', yours ? 'yours' : ''].filter(Boolean).join(', '),
      };
    });
  });

  protected name(tile: TileStr): string {
    return tileName(tile, this.settings.tileNaming());
  }

  protected acceptsLabel(row: Row): string {
    if (row.accepts.length === 0) return 'No tile helps';
    return row.accepts.map((a) => `${this.name(a.tile)}, ${String(a.left)} left`).join('; ');
  }
}
