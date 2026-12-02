import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import type { Seat } from '@contracts/actions';
import type { TileStr } from '@contracts/tiles';
import type { PlayerView, PlayerViewSeat } from '@contracts/views';

import { CentrePanelComponent } from './centre-panel.component';
import {
  DIAL_BOX,
  LANDSCAPE_TRAY,
  boxStyle,
  plateStyle,
  pondBox,
  rackBox,
  stickBox,
} from './board-layout';
import type { TrayGeometry } from './board-layout';
import { NameplateComponent } from './nameplate.component';
import { PondComponent } from './pond.component';
import { SeatZoneComponent } from './seat-zone.component';
import { doraKinds } from '../state/dora';
import { POS_BOTTOM, SEAT_POSITIONS, posName, seatToPos, seatWindOf } from '../state/seat-position';
import type { SeatPos } from '../state/seat-position';

interface PlacedSeat {
  pos: SeatPos;
  name: string;
  seat: PlayerViewSeat;
  isSelf: boolean;
  wind: ReturnType<typeof seatWindOf>;
  placing: number;
  pondStyle: Record<string, string>;
  rackStyle: Record<string, string> | null;
  stickStyle: Record<string, string>;
  plateStyle: Record<string, string>;
}

/**
 * Dark Mochi's table (D.5, D.6; docs/08 §2): a square deep-jade tray with a lighter rim and a
 * darker base, so it reads as a raised object in the plum room.
 *
 * On it: the three opponents' racks along its edges (each written for the bottom and rotated as a
 * whole), four ponds ringing the round centre dial, a riichi stick on each declarer's side of the
 * dial, and four upright nameplates in the corners — at the start of each seat's rack going
 * clockwise. Your own hand is not on the tray; the board puts it underneath, at full size.
 *
 * The landscape and portrait boards both use this, at two sizes ({@link TrayGeometry}): the
 * "same tray, dial and plates in the portrait layout" of TASKS D.6.
 */
@Component({
  selector: 'mj-tray',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CentrePanelComponent, NameplateComponent, PondComponent, SeatZoneComponent],
  host: {
    class: 'mj-tray',
    '[attr.data-testid]': '"tray"',
    '[style.width.px]': 'geometry().size',
    '[style.height.px]': 'geometry().size',
  },
  template: `
    @for (placed of seats(); track placed.seat.seat) {
      <div class="slot pond-slot" [style]="placed.pondStyle" [attr.data-pos]="placed.pos">
        <mj-pond
          [discards]="placed.seat.discards"
          [flaggedIndex]="placed.isSelf ? flaggedDiscard() : null"
          [testId]="'pond-' + placed.name"
        />
      </div>
    }

    <div class="slot dial-slot" [style]="dialStyle()">
      <mj-centre-panel
        [round]="view().round"
        [kyoku]="view().kyoku"
        [honba]="view().honba"
        [riichiSticks]="view().riichiSticks"
        [wallRemaining]="view().wallRemaining"
        [doraIndicators]="view().doraIndicators"
        [ura]="uraIndicators()"
      />
    </div>

    @for (placed of seats(); track placed.seat.seat) {
      @if (placed.seat.riichi !== null) {
        <span
          class="slot stick"
          [style]="placed.stickStyle"
          role="img"
          [attr.aria-label]="placed.seat.player.displayName + ' is in riichi'"
          [attr.data-testid]="'riichi-stick-' + placed.name"
        ></span>
      }
    }

    @for (placed of seats(); track placed.seat.seat) {
      @if (placed.rackStyle; as rack) {
        <div class="slot rack-slot" [style]="rack" [attr.data-pos]="placed.pos">
          <mj-seat-zone
            [seat]="placed.seat"
            [revealAll]="revealAll()"
            [doraKinds]="dora()"
            [testId]="'seat-' + placed.name"
          />
        </div>
      }
    }

    @for (placed of seats(); track placed.seat.seat) {
      <mj-nameplate
        class="plate"
        [style]="placed.plateStyle"
        [player]="placed.seat.player"
        [wind]="placed.wind"
        [score]="view().scores[placed.seat.seat]"
        [placing]="placed.placing"
        [dealer]="placed.seat.seat === view().dealer"
        [delta]="scoreDeltas()[placed.seat.seat] ?? null"
        [connection]="placed.seat.connection"
        [active]="view().turn === placed.seat.seat"
        [riichi]="placed.seat.riichi !== null"
        [progress]="view().turn === placed.seat.seat ? deadlineProgress() : null"
        [testId]="'nameplate-' + placed.name"
        [scoreTestId]="'score-value-' + placed.name"
      />
    }
  `,
  styles: `
    /* The tray (prototype .table): radius 64, a radial light in the middle, a 10-unit rim and a
       14-unit base under it, and a soft drop into the room. */
    :host {
      position: relative;
      display: block;
      border-radius: 64px;
      background: radial-gradient(circle at 50% 45%, var(--tray-hi), var(--tray) 70%);
      box-shadow:
        0 0 0 10px var(--tray-rim),
        0 14px 0 10px var(--tray-base),
        0 24px 40px 10px var(--drop);
    }

    .slot {
      position: absolute;
      display: grid;
      place-items: center;
    }

    .pond-slot {
      place-items: start center;
    }

    .rack-slot {
      place-items: end center;
    }

    .dial-slot {
      z-index: 1;
    }

    /* A riichi stick, ivory with a coral dot, lying along the declarer's side of the dial. */
    .stick {
      border-radius: 999px;
      background: var(--mj-riichi-stick);
      box-shadow:
        0 3px 0 var(--tray-base),
        inset 0 0 0 2px var(--riichi);
    }

    .stick::after {
      content: '';
      position: absolute;
      inset: 2px auto 2px 50%;
      width: 6px;
      border-radius: 50%;
      background: var(--riichi);
      translate: -50% 0;
    }

    .plate {
      position: absolute;
      z-index: 2;
    }
  `,
})
export class TrayComponent {
  readonly view = input.required<PlayerView>();
  readonly geometry = input<TrayGeometry>(LANDSCAPE_TRAY);
  /** Replay only: every hand face up. */
  readonly revealAll = input(false);
  readonly uraIndicators = input<readonly TileStr[]>([]);
  /** Per absolute seat, while a score change is being shown. */
  readonly scoreDeltas = input<readonly (number | null)[]>([]);
  readonly deadlineProgress = input<number | null>(null);
  /** The discard the coach flagged in *your* pond, by its index: the berry ring (D.7, M4.4). */
  readonly flaggedDiscard = input<number | null>(null);

  protected readonly dora = computed(() => doraKinds(this.view().doraIndicators));

  protected readonly dialStyle = computed(() => {
    const geometry = this.geometry();
    const style = boxStyle(DIAL_BOX(geometry));
    return { ...style, transform: `${style['transform'] ?? ''} scale(${String(geometry.chrome)})` };
  });

  /**
   * Placings by score, highest first; equal scores keep seat order from the first dealer, which
   * is the ruleset's tie-break for the final standings too.
   */
  private readonly placings = computed<number[]>(() => {
    const scores = this.view().scores;
    const order = [0, 1, 2, 3].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || a - b);
    const placing = [0, 0, 0, 0];
    order.forEach((seat, index) => {
      placing[seat] = index + 1;
    });
    return placing;
  });

  protected readonly seats = computed<PlacedSeat[]>(() => {
    const view = this.view();
    const geometry = this.geometry();
    const mine = view.mySeat;
    return SEAT_POSITIONS.map((pos) => {
      const seat = view.players[(pos + (mine ?? 0)) % 4]!;
      const at = seatToPos(seat.seat, mine);
      return {
        pos,
        name: posName(pos),
        seat,
        isSelf: mine !== null && seat.seat === mine,
        wind: seatWindOf(seat.seat as Seat, view.dealer),
        placing: this.placings()[seat.seat] ?? 0,
        pondStyle: boxStyle(pondBox(geometry, at)),
        // Your own rack is under the tray, not on it (a spectator's seat 0 likewise).
        rackStyle: at === POS_BOTTOM ? null : boxStyle(rackBox(geometry, at)),
        stickStyle: boxStyle(stickBox(geometry, at)),
        plateStyle: plateStyle(geometry, at),
      };
    });
  });
}
