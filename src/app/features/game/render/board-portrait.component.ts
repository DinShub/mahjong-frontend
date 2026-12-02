import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import type { TileStr } from '@contracts/tiles';
import type { PlayerView, PlayerViewSeat } from '@contracts/views';

import { PORTRAIT_TRAY, boxStyle } from './board-layout';
import type { Box } from './board-layout';
import type { HandTile } from './hand.component';
import { SeatZoneComponent } from './seat-zone.component';
import { TrayComponent } from './tray.component';
import { WaitsComponent } from './waits.component';
import { doraKinds } from '../state/dora';

/** The portrait stage is 900 × 1600; the tray takes its width, and the rest stacks under it. */
export const PORTRAIT_TRAY_LEFT = (900 - PORTRAIT_TRAY.size) / 2;
export const PORTRAIT_TRAY_TOP = 108;
const PORTRAIT_WAITS_BOX: Box = { cx: 450, cy: 1036, width: 860, height: 70, rotate: 0 };
const PORTRAIT_SELF_BOX: Box = { cx: 450, cy: 1132, width: 880, height: 110, rotate: 0 };

/**
 * The portrait board, in dark Mochi (D.6).
 *
 * The same tray, dial and plates as the landscape board ({@link TrayComponent}), at the stage's
 * full width, with what your hand waits on and your own hand stacked underneath and the action bar
 * below that (the game screen places it). On a phone the stage is drawn at under half size, so the
 * tray draws its dial and plates larger here ({@link PORTRAIT_TRAY}'s `chrome`), or their text
 * would be a few pixels tall.
 *
 * It replaces the S02 portrait module's strip of opponent cards and two-row pond grid with a tap to
 * expand: on the tray all four ponds fit at their full four rows, where a player reads them, so
 * there is nothing left to expand (`SPEC.md` §4.5).
 */
@Component({
  selector: 'mj-board-portrait',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeatZoneComponent, TrayComponent, WaitsComponent],
  host: { class: 'mj-board-portrait', '[attr.data-testid]': '"board-portrait"' },
  template: `
    <mj-tray
      class="tray"
      [style.left.px]="trayLeft"
      [style.top.px]="trayTop"
      [view]="view()"
      [geometry]="geometry"
      [revealAll]="revealAll()"
      [uraIndicators]="uraIndicators()"
      [scoreDeltas]="scoreDeltas()"
      [deadlineProgress]="deadlineProgress()"
      [flaggedDiscard]="flaggedDiscard()"
    />

    @if (myWaits(); as waits) {
      <div class="slot" [style]="waitsStyle">
        <mj-waits [waits]="waits" testId="portrait-waits" />
      </div>
    }

    @if (me(); as mine) {
      <div class="slot self-slot" [style]="selfStyle">
        <mj-seat-zone
          [seat]="mine"
          [isSelf]="view().mySeat !== null"
          [revealAll]="revealAll()"
          [interactive]="interactive()"
          [selectable]="selectableTiles()"
          [selectedSlot]="selectedSlot()"
          [betterTile]="betterTile()"
          [doraKinds]="dora()"
          testId="portrait"
          (pick)="pick.emit($event)"
          (dragDiscard)="dragDiscard.emit($event)"
        />
      </div>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      width: 100%;
      height: 100%;
    }

    .tray {
      position: absolute;
    }

    .slot {
      position: absolute;
      display: grid;
      place-items: center;
    }

    .self-slot {
      place-items: end center;
    }
  `,
})
export class BoardPortraitComponent {
  readonly view = input.required<PlayerView>();
  readonly interactive = input(false);
  /** Replay only: every seat's hand face up. */
  readonly revealAll = input(false);
  readonly selectableTiles = input<readonly TileStr[] | null>(null);
  readonly selectedSlot = input<number | null>(null);
  readonly deadlineProgress = input<number | null>(null);
  /** The discard the coach flagged in your pond, by index: the berry ring (D.7, M4.4). */
  readonly flaggedDiscard = input<number | null>(null);
  readonly uraIndicators = input<readonly TileStr[]>([]);
  readonly scoreDeltas = input<readonly (number | null)[]>([]);
  /** The coach's better cut, ringed in your hand (D.7). */
  readonly betterTile = input<TileStr | null>(null);

  readonly pick = output<HandTile>();
  readonly dragDiscard = output<HandTile>();

  protected readonly geometry = PORTRAIT_TRAY;
  protected readonly trayLeft = PORTRAIT_TRAY_LEFT;
  protected readonly trayTop = PORTRAIT_TRAY_TOP;
  protected readonly waitsStyle = boxStyle(PORTRAIT_WAITS_BOX);
  protected readonly selfStyle = boxStyle(PORTRAIT_SELF_BOX);

  protected readonly dora = computed(() => doraKinds(this.view().doraIndicators));

  /** See the landscape board: shown only when the seat is tenpai. */
  protected readonly myWaits = computed(() => {
    const waits = this.view().myWaits;
    return waits === null || waits.tiles.length === 0 ? null : waits;
  });

  /** The seat at the bottom: yours, or seat 0 for a spectator. */
  protected readonly me = computed<PlayerViewSeat | null>(() => {
    const view = this.view();
    return view.players.find((seat) => seat.seat === (view.mySeat ?? 0)) ?? null;
  });
}
