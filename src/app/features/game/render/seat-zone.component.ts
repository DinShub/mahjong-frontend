import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import type { TileKind, TileStr } from '@contracts/tiles';
import type { PlayerViewSeat } from '@contracts/views';

import { HandComponent } from './hand.component';
import type { HandTile } from './hand.component';
import { MeldsComponent } from './melds.component';

/**
 * One seat's rack: its hand and its melds — written for the bottom orientation only.
 *
 * Every opponent is this component inside a rotated container along an edge of the tray
 * (`docs/08-graphics-ux.md` §2), so there is one layout to get right instead of four; your own is
 * the same component under the tray, unrotated and at hand size. Nothing here knows which way up
 * it is.
 *
 * **[D.5]** The nameplate is no longer part of the zone. It moved to a corner of the tray and
 * stays upright, because text that turns with its seat ends up sideways or upside down.
 */
@Component({
  selector: 'mj-seat-zone',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HandComponent, MeldsComponent],
  host: {
    class: 'mj-seat-zone',
    '[class.self]': 'isSelf()',
    '[attr.data-testid]': 'testId()',
    '[attr.data-seat]': 'seat().seat',
  },
  template: `
    <mj-hand
      [hand]="revealedHand()"
      [count]="seat().handSize"
      [drawn]="seat().drawn"
      [detached]="holdsDrawnTile()"
      [size]="isSelf() ? 'hand' : 'opponent'"
      [interactive]="interactive()"
      [selectable]="selectable()"
      [selectedSlot]="selectedSlot()"
      [betterTile]="isSelf() ? betterTile() : null"
      [doraKinds]="doraKinds()"
      [showDora]="isSelf() || revealAll()"
      [label]="handLabel()"
      [testId]="testId() + '-hand'"
      (pick)="pick.emit($event)"
      (dragDiscard)="dragDiscard.emit($event)"
    />

    <mj-melds
      [melds]="seat().melds"
      [owner]="seat().seat"
      [size]="isSelf() ? 'meld' : 'opponent'"
      [testId]="testId() + '-melds'"
    />
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-end;
      justify-content: center;
      gap: 16px;
      width: 100%;
      height: 100%;
      padding: 0 8px;
    }

    :host(:not(.self)) {
      gap: 12px;
    }

    mj-hand {
      flex: none;
    }

    mj-melds {
      flex: none;
      margin-block-end: 2px;
    }
  `,
})
export class SeatZoneComponent {
  readonly seat = input.required<PlayerViewSeat>();
  readonly isSelf = input(false);
  readonly interactive = input(false);
  /** Replay only: show every seat's concealed hand. See {@link revealedHand}. */
  readonly revealAll = input(false);
  readonly selectable = input<readonly TileStr[] | null>(null);
  readonly selectedSlot = input<number | null>(null);
  /** The coach's better cut, ringed in your hand (D.7). Put on screen by M3.5 and M4.4. */
  readonly betterTile = input<TileStr | null>(null);
  readonly doraKinds = input<ReadonlySet<TileKind>>(new Set<TileKind>());
  readonly testId = input('seat');

  readonly pick = output<HandTile>();
  readonly dragDiscard = output<HandTile>();

  /**
   * Face up for you, and for anyone whose tenpai was revealed at an exhaustive draw.
   *
   * `revealAll` is the replay viewer's third case (`docs/07-frontend.md` §5 — *"`mySeat` selectable
   * to any of the 4 (or 'all revealed')"*). It only ever *shows* what the view already holds: a
   * live game's `PlayerView` has `null` in every other seat's `hand`, so setting it there would
   * reveal nothing. The tiles are in the view because the replay was fed an unredacted log.
   */
  protected readonly revealedHand = computed<readonly TileStr[] | null>(() => {
    const seat = this.seat();
    return this.isSelf() || this.revealAll() || seat.isTenpaiRevealed ? seat.hand : null;
  });

  /**
   * A seat is holding a drawn tile exactly when its concealed count is 2 mod 3 — 14 with no melds,
   * 11 with one, 8 with two. It is the one thing about an opponent's turn that is public, and it
   * is what makes their next discard readable as tedashi or tsumogiri.
   */
  protected readonly holdsDrawnTile = computed(() => this.seat().handSize % 3 === 2);

  protected readonly handLabel = computed(() => {
    const seat = this.seat();
    if (this.isSelf()) return 'your hand';
    return `${seat.player.displayName}, ${String(seat.handSize)} tiles`;
  });
}
