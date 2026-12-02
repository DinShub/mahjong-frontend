import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import type { TileStr } from '@contracts/tiles';
import type { PlayerView, PlayerViewSeat } from '@contracts/views';

import { LANDSCAPE_TRAY, SELF_BOX, TRAY_LEFT, TRAY_TOP, WAITS_BOX, boxStyle } from './board-layout';
import type { HandTile } from './hand.component';
import { SeatZoneComponent } from './seat-zone.component';
import { TrayComponent } from './tray.component';
import { WaitsComponent } from './waits.component';
import { doraKinds } from '../state/dora';

/**
 * The 16:9 board, in dark Mochi (D.5).
 *
 * The tray in the middle of the plum room — opponents' racks, ponds, the round dial, the corner
 * plates ({@link TrayComponent}) — and your own hand under it at full size, as in the prototype.
 * What your hand waits on sits to the left of your hand, in the room, where it never covers your
 * own pond (the old strip did: UX-06). The game screen puts the action bar to the right.
 *
 * The board is presentational: it takes a `PlayerView` and reports what was touched. The store and
 * the prompt are the game component's business.
 */
@Component({
  selector: 'mj-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeatZoneComponent, TrayComponent, WaitsComponent],
  host: { class: 'mj-board', '[attr.data-testid]': '"board"' },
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
      <div class="slot waits-slot" [style]="waitsStyle">
        <mj-waits [waits]="waits" testId="waits" />
      </div>
    }

    @if (me(); as mine) {
      <div class="slot self-slot" [style]="selfStyle" data-pos="0">
        <mj-seat-zone
          [seat]="mine"
          [isSelf]="view().mySeat !== null"
          [revealAll]="revealAll()"
          [interactive]="interactive()"
          [selectable]="selectableTiles()"
          [selectedSlot]="selectedSlot()"
          [betterTile]="betterTile()"
          [doraKinds]="dora()"
          testId="seat-bottom"
          (pick)="pick.emit($event)"
          (dragDiscard)="dragDiscard.emit($event)"
        />
      </div>
    }
  `,
  styles: `
    /* The plum room: transparent, so the body's glow shows behind the tray. */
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

    .waits-slot {
      place-items: center end;
      pointer-events: none;
    }
  `,
})
export class BoardComponent {
  readonly view = input.required<PlayerView>();
  readonly interactive = input(false);
  /** Replay only: every hand face up. */
  readonly revealAll = input(false);
  readonly selectableTiles = input<readonly TileStr[] | null>(null);
  readonly selectedSlot = input<number | null>(null);
  readonly deadlineProgress = input<number | null>(null);
  /** The discard the coach flagged in your pond, by index: the berry ring (D.7, M4.4). */
  readonly flaggedDiscard = input<number | null>(null);
  readonly uraIndicators = input<readonly TileStr[]>([]);
  /** Per absolute seat, while a score change is being shown. */
  readonly scoreDeltas = input<readonly (number | null)[]>([]);
  /** The coach's better cut, ringed in your hand (D.7). */
  readonly betterTile = input<TileStr | null>(null);

  readonly pick = output<HandTile>();
  readonly dragDiscard = output<HandTile>();

  protected readonly geometry = LANDSCAPE_TRAY;
  protected readonly trayLeft = TRAY_LEFT;
  protected readonly trayTop = TRAY_TOP;
  protected readonly selfStyle = boxStyle(SELF_BOX);
  protected readonly waitsStyle = boxStyle(WAITS_BOX);

  protected readonly dora = computed(() => doraKinds(this.view().doraIndicators));

  /** Shown only when the seat is actually tenpai; an empty wait list is not a strip with nothing in it. */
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
