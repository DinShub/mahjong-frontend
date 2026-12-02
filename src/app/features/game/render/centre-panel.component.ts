import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import type { Wind } from '@contracts/actions';
import { doraFromIndicatorKind, kindToStr, tileStrToKind } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { tileName } from '@shared/tiles/tile-names';

import { DoraStripComponent } from './dora-strip.component';
import { WIND_KANJI, WIND_NAME } from '../state/seat-position';

/**
 * The round centre dial (D.5, docs/08 §2): the round (`東4`), honba and riichi sticks, the wall
 * count in a pill, and the dora indicators with the dora they point to named in words.
 *
 * Scores, whose turn it is and who is in riichi moved out to the nameplates and the sticks beside
 * this dial, where docs/08 §5 says a player looks for them. The dora stay here, in the middle: the
 * one tile that changes what every hand at the table is worth belongs where the eye already is.
 * Five indicator slots always, so "how many kan have happened" cannot hide behind a layout change.
 */
@Component({
  selector: 'mj-centre-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DoraStripComponent],
  host: { class: 'mj-centre', '[attr.data-testid]': '"centre-panel"' },
  template: `
    <div class="round" data-testid="round">
      <span aria-hidden="true">{{ roundKanji() }}{{ kyoku() }}</span>
      <span class="mj-sr-only">{{ roundName() }}</span>
    </div>
    <p class="line">
      <span data-testid="honba">{{ honba() }} honba</span>
      <span aria-hidden="true">·</span>
      <span data-testid="sticks">
        <span class="stick-icon" aria-hidden="true"></span>{{ riichiSticks() }}
        <span class="mj-sr-only">riichi sticks on the table</span>
      </span>
    </p>
    <span class="wall" data-testid="wall-count"
      ><b>{{ wallRemaining() }}</b> left</span
    >
    <mj-dora-strip [indicators]="doraIndicators()" [ura]="ura()" />
    <p class="dora" data-testid="dora-name">Dora: {{ doraNames() }}</p>
  `,
  styles: `
    /* A round card on the tray, sitting on the rim's green edge (prototype .centre). */
    :host {
      display: grid;
      place-content: center;
      justify-items: center;
      gap: 3px;
      width: 208px;
      height: 208px;
      padding: 18px;
      border-radius: 50%;
      background: var(--card);
      box-shadow:
        0 6px 0 var(--tray-rim),
        0 10px 20px var(--drop);
      text-align: center;
      color: var(--plum);
    }

    .round {
      font-size: 30px;
      font-weight: 800;
      line-height: 1;
    }

    p {
      margin: 0;
    }

    .line {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    .stick-icon {
      display: inline-block;
      width: 14px;
      height: 4px;
      margin-inline-end: 4px;
      border-radius: 2px;
      background: var(--mj-riichi-stick);
      box-shadow: 0 0 0 1px var(--riichi);
      vertical-align: middle;
    }

    .wall {
      padding: 1px 10px;
      border-radius: 999px;
      background: var(--lilac);
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }

    .wall b {
      font-weight: 800;
    }

    mj-dora-strip {
      margin-block-start: 3px;
    }

    .dora {
      max-width: 160px;
      font-size: 11px;
      line-height: 1.25;
      color: var(--muted);
    }
  `,
})
export class CentrePanelComponent {
  private readonly settings = inject(SettingsService);

  readonly round = input.required<Wind>();
  readonly kyoku = input.required<number>();
  readonly honba = input.required<number>();
  readonly riichiSticks = input.required<number>();
  readonly wallRemaining = input.required<number>();
  readonly doraIndicators = input<readonly TileStr[]>([]);
  readonly ura = input<readonly TileStr[]>([]);

  protected readonly roundKanji = computed(() => WIND_KANJI[this.round()] ?? '東');
  protected readonly roundName = computed(
    () => `${WIND_NAME[this.round()] ?? 'East'} ${String(this.kyoku())}`,
  );

  /** The tile each indicator makes dora, in words, in the player's tile naming. */
  protected readonly doraNames = computed(() => {
    const names = this.doraIndicators().map((indicator) =>
      tileName(
        kindToStr(doraFromIndicatorKind(tileStrToKind(indicator))),
        this.settings.tileNaming(),
      ),
    );
    return names.length === 0 ? 'none yet' : names.join(', ');
  });
}
