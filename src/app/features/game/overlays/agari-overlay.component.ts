import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';

import type { AgariEvent, AgariResult, PlayerInfo } from '@contracts/actions';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { TileComponent } from '@shared/tiles/tile.component';
import { limitName, yakuName } from '@shared/yaku/yaku-names';

import { FocusTrapDirective } from '@shared/a11y/focus-trap.directive';

import { MeldsComponent } from '../render/melds.component';

interface YakuRow {
  name: string;
  han: string;
}

/**
 * The win.
 *
 * Everything shown here comes out of `AgariResult` — han, fu, the yaku list, the dora counts, the
 * per-seat deltas. None of it is recomputed: the server has already decided which decomposition
 * pays best, and a client that added its own arithmetic would eventually disagree with the score
 * it is displaying next to it.
 *
 * A double ron renders both winners, in head-bump order as the server sent them.
 */
@Component({
  selector: 'mj-agari-overlay',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A11Y-07: the overlay is the dialog, so the trap goes on its host.
  hostDirectives: [FocusTrapDirective],
  imports: [MeldsComponent, TileComponent],
  host: {
    class: 'mj-overlay',
    role: 'dialog',
    'aria-modal': 'true',
    '[attr.aria-label]': '"hand result"',
    '[attr.data-testid]': '"agari-overlay"',
  },
  template: `
    <div class="sheet">
      @for (winner of winners(); track winner.result.seat) {
        <article class="winner" [attr.data-testid]="'winner-' + winner.result.seat">
          <header>
            <h2>{{ winner.name }}</h2>
            <span class="how" data-testid="win-kind">{{ winner.kind }}</span>
            @if (winner.limit !== null) {
              <span class="limit" data-testid="limit-name">{{ winner.limit }}</span>
            }
          </header>

          <div class="hand">
            @for (tile of winner.result.hand; track $index) {
              <mj-tile
                [tile]="tile"
                size="meld"
                [class.winning]="tile === winner.result.winningTile"
              />
            }
            <mj-melds
              [melds]="winner.result.melds"
              [owner]="winner.result.seat"
              size="meld"
              [testId]="'agari-melds-' + winner.result.seat"
            />
          </div>

          <table class="yaku">
            <tbody>
              @for (row of winner.yaku; track row.name) {
                <tr>
                  <td>{{ row.name }}</td>
                  <td class="han">{{ row.han }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr>
                <td [attr.data-testid]="'han-fu-' + winner.result.seat">
                  {{ winner.result.han }} han{{
                    winner.result.fu > 0 ? ', ' + winner.result.fu + ' fu' : ''
                  }}
                </td>
                <td class="han points" [attr.data-testid]="'points-' + winner.result.seat">
                  {{ winner.result.points }}
                </td>
              </tr>
            </tfoot>
          </table>
        </article>
      }

      <div class="deltas" data-testid="score-deltas">
        @for (delta of deltas(); track $index) {
          <div
            class="delta"
            [class.negative]="delta.value < 0"
            [attr.data-testid]="'delta-' + $index"
          >
            <span class="who">{{ delta.name }}</span>
            <span class="value">{{ delta.value > 0 ? '+' : '' }}{{ delta.value }}</span>
          </div>
        }
      </div>

      @if (uraIndicators().length > 0) {
        <div class="ura" data-testid="ura-indicators">
          <span class="label">ura</span>
          @for (tile of uraIndicators(); track $index) {
            <mj-tile [tile]="tile" size="tiny" />
          }
        </div>
      }

      <button type="button" class="dismiss" data-testid="dismiss-agari" (click)="dismiss.emit()">
        Continue
      </button>
    </div>
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: var(--scrim);
      z-index: 20;
    }

    /* A Mochi card (D.8): radius 26 on a solid edge. */
    .sheet {
      display: grid;
      gap: 14px;
      max-width: 880px;
      max-height: 90%;
      overflow: auto;
      padding: 22px 26px 24px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
    }

    /* Portrait: drawn larger, since the stage is under half size on a phone. */
    :host-context(.portrait) .sheet {
      zoom: 1.6;
      max-width: 540px;
    }

    .winner {
      display: grid;
      gap: 10px;
    }

    header {
      display: flex;
      align-items: baseline;
      gap: 10px;
    }

    h2 {
      margin: 0;
      font-size: 22px;
      font-weight: 800;
    }

    .how {
      font-size: 13px;
      font-weight: 700;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }

    .limit {
      margin-inline-start: auto;
      padding: 2px 12px;
      border-radius: 999px;
      background: var(--butter);
      color: var(--face-ink);
      font-weight: 800;
      font-size: 13px;
    }

    .hand {
      display: flex;
      align-items: flex-end;
      gap: 3px;
      flex-wrap: wrap;
      padding: 12px 14px 16px;
      border-radius: 18px;
      background: var(--well);
    }

    /* The winning tile: a butter ring, the same ring as a chosen tile, never a tint alone. */
    .hand mj-tile.winning {
      --tile-ring: 0 0 0 3px var(--butter);
    }

    .hand mj-melds {
      margin-inline-start: 16px;
    }

    .yaku {
      border-collapse: collapse;
      font-size: 14px;
      min-width: 320px;
    }

    .yaku td {
      padding: 2px 0;
    }

    .yaku .han {
      text-align: right;
      padding-inline-start: 24px;
      font-variant-numeric: tabular-nums;
    }

    .yaku tfoot td {
      border-block-start: 2px dotted var(--dots);
      padding-block-start: 6px;
      font-weight: 800;
    }

    .yaku .points {
      color: var(--plum);
      font-weight: 800;
    }

    .deltas {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
    }

    .delta {
      display: grid;
      gap: 2px;
      padding: 8px 12px;
      border-radius: 18px;
      background: var(--well);
      font-variant-numeric: tabular-nums;
    }

    .delta .who {
      font-size: 12px;
      color: var(--muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .delta .value {
      font-size: 19px;
      font-weight: 800;
      color: var(--jade);
    }

    .delta.negative .value {
      color: var(--berry);
    }

    .ura {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .ura .label {
      font-size: 12px;
      color: var(--muted);
      margin-inline-end: 4px;
    }

    .dismiss {
      justify-self: end;
      min-height: 46px;
      padding: 0 24px;
      border: 0;
      border-radius: 999px;
      background: var(--go);
      color: var(--go-ink);
      font: 800 15px/1 var(--font);
      box-shadow: 0 4px 0 var(--go-edge);
      cursor: pointer;
      transition: transform 140ms var(--spring);
    }

    .dismiss:hover {
      transform: translateY(-2px);
    }

    .dismiss:active {
      transform: translateY(2px) scale(0.97);
      box-shadow: 0 1px 0 var(--go-edge);
    }
  `,
})
export class AgariOverlayComponent {
  private readonly settings = inject(SettingsService);

  readonly event = input.required<AgariEvent>();
  readonly players = input<readonly PlayerInfo[]>([]);

  readonly dismiss = output<void>();

  protected readonly uraIndicators = computed<readonly TileStr[]>(
    () => this.event().uraIndicators ?? [],
  );

  protected readonly winners = computed(() =>
    this.event().winners.map((result) => ({
      result,
      name: this.nameOf(result.seat),
      kind: result.from === result.seat ? 'tsumo' : `ron off ${this.nameOf(result.from)}`,
      limit:
        result.limitName === null ? null : limitName(result.limitName, this.settings.yakuNaming()),
      yaku: this.yakuRows(result),
    })),
  );

  protected readonly deltas = computed(() =>
    this.event().scoreDeltas.map((value, seat) => ({ value, name: this.nameOf(seat) })),
  );

  private yakuRows(result: AgariResult): YakuRow[] {
    const naming = this.settings.yakuNaming();
    const rows: YakuRow[] = result.yakuman.map((id) => ({
      name: yakuName(id, naming),
      han: 'yakuman',
    }));

    if (rows.length === 0) {
      rows.push(
        ...result.yaku.map((value) => ({
          name: yakuName(value.name, naming),
          han: String(value.han),
        })),
      );
      // Dora are not yaku and are listed apart, as every scoring table does.
      if (result.dora > 0) rows.push({ name: 'dora', han: String(result.dora) });
      if (result.redDora > 0) rows.push({ name: 'red dora', han: String(result.redDora) });
      if (result.uraDora > 0) rows.push({ name: 'ura dora', han: String(result.uraDora) });
    }
    return rows;
  }

  private nameOf(seat: number): string {
    return this.players()[seat]?.displayName ?? `Seat ${String(seat)}`;
  }
}
