import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
} from '@angular/core';

import { compareTileStr, tileStrToKind } from '@contracts/tiles';
import type { TileKind, TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { AnimateInDirective } from '@shared/motion/animate-in.directive';
import { MotionService } from '@shared/motion/motion';

import { TileComponent } from '@shared/tiles/tile.component';
import type { TileSize } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

import { isDora } from '../state/dora';

/** How far up a tile has to be dragged before it counts as a discard, in CSS pixels. */
const DRAG_DISCARD_THRESHOLD = 34;

export interface HandTile {
  tile: TileStr | null;
  /** Position in the rendered hand; `0` is the drawn tile, matching the keyboard binding. */
  slot: number;
  drawn: boolean;
  selectable: boolean;
  dora: boolean;
  key: string;
}

/**
 * A hand — the player's own, face up and sorted, or an opponent's, as backs.
 *
 * The drawn tile is rendered detached at the right (`docs/08-graphics-ux.md` §2). That is not
 * decoration: the difference between a tedashi and a tsumogiri is the single most-read piece of
 * information at the table, and a client that merged the drawn tile into the hand would make its
 * own tsumogiri indistinguishable while still showing everyone else's.
 *
 * Selection *policy* — one click or two, what riichi mode allows — belongs to the input layer. This
 * component reports what was touched and renders what it is told.
 */
@Component({
  selector: 'mj-hand',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AnimateInDirective, TileComponent],
  host: { class: 'mj-hand', '[class.wrap]': 'wrap()', '[attr.data-testid]': 'testId()' },
  template: `
    <div class="tiles" role="group" [attr.aria-label]="groupLabel()">
      @for (entry of tiles(); track entry.key) {
        <span class="slot" [class.drawn]="entry.drawn">
          <mj-tile
            [tile]="entry.tile"
            [size]="size()"
            [interactive]="interactive() && entry.selectable"
            [disabled]="interactive() && !entry.selectable"
            [selected]="entry.slot === selectedSlot() || pickSlots().has(entry.slot)"
            [better]="entry.slot === betterSlot()"
            [marker]="entry.dora && showDora()"
            [ariaLabel]="tileLabel(entry)"
            [testId]="testId() + '-' + entry.slot"
            [class.drawn]="entry.drawn"
            mjAnimateIn="draw"
            [mjAnimateWhen]="entry.drawn"
            (click)="pick.emit(entry)"
            (keydown.enter)="pick.emit(entry)"
            (keydown.space)="pick.emit(entry); $event.preventDefault()"
            (pointerdown)="onPointerDown($event, entry)"
          />
          @if (entry.slot === betterSlot()) {
            <!-- The better cut (docs/08 §5, D.7): a jade ring on the tile, and this tag over it.
                 It hops twice and the tag rises in (D.11); a click or a key finishes both. -->
            <span class="this-one" aria-hidden="true" data-testid="this-one">this one</span>
          }
          @if (pickSlots().get(entry.slot); as order) {
            <!-- An ordered pick (the defense drill, M3.8): its number, in a butter disc. -->
            <span
              class="pick-order"
              aria-hidden="true"
              [attr.data-testid]="'pick-order-' + order"
              >{{ order }}</span
            >
          }
        </span>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      touch-action: none;
    }

    .tiles {
      display: flex;
      align-items: flex-end;
      gap: 4px;
      padding-block-start: 16px;
    }

    .slot {
      position: relative;
      display: block;
      flex: none;
    }

    /*
      A11Y-05: the portrait stage is drawn at 0.4 on a 360 px phone, where a 44-wide tile is 18 css
      px — under WCAG 2.5.8's 24. Your own tiles grow to 60 × 82 here (24 × 33 css px at 360, 26 ×
      36 on a 393 px phone), nearly touching, which is all fourteen and the drawn tile's gap fit in
      the 880-wide row. 44 px wide is not reachable: fourteen of them are 616 css px on a 360 px
      screen. So the target is 44 px *tall* instead: a transparent strip above each tile takes the
      tap, and the painted tile does not change.
    */
    :host-context(.portrait) .tiles {
      gap: 1px;
    }

    :host-context(.portrait) mj-tile[data-size='hand'] {
      --tile-w: 60px;
      --tile-h: 82px;
    }

    :host-context(.portrait) mj-tile[data-size='hand'].interactive::before {
      content: '';
      position: absolute;
      inset: -28px 0 0;
    }

    :host-context(.portrait) .slot.drawn {
      margin-inline-start: 16px;
    }

    /* Off the table, on a page (the drills): the hand wraps onto a second row on a narrow screen
       rather than overflowing it. The drawn tile keeps its gap on whichever row it lands. */
    :host(.wrap) .tiles {
      flex-wrap: wrap;
      row-gap: 12px;
    }

    .pick-order {
      position: absolute;
      inset-block-start: -10px;
      inset-inline-end: -8px;
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--butter);
      color: var(--face-ink);
      font-size: 14px;
      font-weight: 800;
      line-height: 1;
      pointer-events: none;
    }

    /* The detached drawn tile: a real gap, wide enough to be unmistakable at a glance. */
    .slot.drawn {
      margin-inline-start: 22px;
    }

    /* The "this one" tag (prototype .this-one): a jade pill with a point, over the better cut. */
    .this-one {
      position: absolute;
      inset-block-end: calc(100% + 10px);
      inset-inline-start: 50%;
      padding: 2px 10px;
      border-radius: 999px;
      background: var(--go);
      color: var(--go-ink);
      font-size: 13px;
      font-weight: 700;
      line-height: 1.4;
      white-space: nowrap;
      translate: -50% 0;
      pointer-events: none;
    }

    .this-one::after {
      content: '';
      position: absolute;
      inset-inline-start: 50%;
      inset-block-end: -5px;
      width: 10px;
      height: 10px;
      border-radius: 2px;
      background: var(--go);
      translate: -50% 0;
      rotate: 45deg;
      z-index: -1;
    }
  `,
})
export class HandComponent {
  private readonly settings = inject(SettingsService);

  /** `null` renders `count` backs — an opponent, or your own hand before it is dealt. */
  readonly hand = input<readonly TileStr[] | null>(null);
  readonly count = input(13);
  readonly drawn = input<TileStr | null>(null);
  readonly size = input<TileSize>('hand');
  readonly interactive = input(false);
  /**
   * Whether the last tile is drawn — and so detached. For your own hand this follows `drawn`; for
   * an opponent it is `handSize % 3 === 2`, which is true exactly when a seat is mid-turn holding
   * a tile it has not discarded yet, melds or no melds.
   */
  readonly detached = input(false);
  /** `null` means every tile is selectable; a list restricts it (riichi mode does exactly this). */
  readonly selectable = input<readonly TileStr[] | null>(null);
  readonly selectedSlot = input<number | null>(null);
  readonly doraKinds = input<ReadonlySet<TileKind>>(new Set<TileKind>());
  readonly showDora = input(true);
  readonly testId = input('hand');
  readonly label = input<string | null>(null);
  /**
   * The coach's better cut (docs/08 §5, D.7): the tile gets the jade ring and the "this one" tag.
   * A face, not a slot — the coach names a tile, and the first copy of it in the hand carries the
   * mark. Put on screen by M3.5 (the efficiency drill) and M4.4 (flag every mistake).
   */
  readonly betterTile = input<TileStr | null>(null);
  /**
   * Ordered picks (the defense drill, M3.8): the n-th tile listed is selected and numbered `n`, on
   * the first copy of that exact face not already numbered.
   */
  readonly picks = input<readonly TileStr[]>([]);
  /** Wrap onto a second row instead of overflowing: a hand on a page, not on the table. */
  readonly wrap = input(false);

  readonly pick = output<HandTile>();
  readonly dragDiscard = output<HandTile>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly motion = inject(MotionService);

  /**
   * Which rendered slot carries the better-cut mark, `null` for none.
   *
   * The exact face first: the coach names a plain `5p` whenever one is held and `0p` only when the
   * red five is the only one (`efficiency.ts → heldAs`), and the hand sorts the red five first, so
   * matching by kind would ring the red five — telling the learner to cut their dora, and in the
   * wrong place when the plain one is the tile just drawn. The drawn tile is checked before the
   * hand for the same reason: cutting the tile you drew is a tsumogiri, and opponents read that.
   * Only when no tile matches exactly does the first tile of the same kind carry it.
   */
  protected readonly betterSlot = computed<number | null>(() => {
    const better = this.betterTile();
    if (better === null) return null;
    const tiles = this.tiles();
    const drawnFirst = [...tiles.filter((t) => t.drawn), ...tiles.filter((t) => !t.drawn)];
    const exact = drawnFirst.find((tile) => tile.tile === better);
    if (exact !== undefined) return exact.slot;
    const kind = tileStrToKind(better);
    return (
      drawnFirst.find((tile) => tile.tile !== null && tileStrToKind(tile.tile) === kind)?.slot ??
      null
    );
  });

  constructor() {
    // The better cut hops twice in the hand and its tag rises in over it (docs/08 §4, D.11). Once
    // per mark — keyed on the tile the coach named, not the slot, so a new mark on the same slot
    // still hops and a re-sort does not replay it — after the render that put it there. A click or
    // a key finishes both at once, and under reduced motion neither plays.
    let shown: TileStr | null = null;
    afterRenderEffect(() => {
      const better = this.betterTile();
      const slot = this.betterSlot();
      if (better === shown) return;
      shown = better;
      if (better === null || slot === null) return;
      const tile = this.host.nativeElement.querySelector<HTMLElement>('mj-tile.better');
      const tag = this.host.nativeElement.querySelector<HTMLElement>('.this-one');
      if (tile !== null) this.motion.play(tile, 'hop');
      if (tag !== null) this.motion.play(tag, 'tag');
    });
  }

  /** Slot → its pick number, for {@link picks}. */
  protected readonly pickSlots = computed<ReadonlyMap<number, number>>(() => {
    const picks = this.picks();
    const out = new Map<number, number>();
    if (picks.length === 0) return out;
    const tiles = this.tiles();
    picks.forEach((tile, index) => {
      const slot = tiles.find((entry) => entry.tile === tile && !out.has(entry.slot))?.slot;
      if (slot !== undefined) out.set(slot, index + 1);
    });
    return out;
  });

  /** A tile's accessible name, when it carries a mark worth hearing; `null` keeps the tile's own. */
  protected tileLabel(entry: HandTile): string | null {
    const name = entry.tile === null ? '' : tileName(entry.tile, this.settings.tileNaming());
    if (entry.slot === this.betterSlot()) return `${name}, the better cut`;
    const order = this.pickSlots().get(entry.slot);
    return order === undefined ? null : `${name}, pick ${String(order)}`;
  }

  protected readonly groupLabel = computed(() => {
    const explicit = this.label();
    if (explicit !== null) return explicit;
    const hand = this.hand();
    return hand === null ? `${String(this.count())} tiles, face down` : 'your hand';
  });

  protected readonly tiles = computed<HandTile[]>(() => {
    const hand = this.hand();
    const drawn = this.drawn();
    const selectable = this.selectable();
    const kinds = this.doraKinds();
    const allowed = selectable === null ? null : new Set(selectable);

    const detached = drawn !== null || this.detached();
    const concealed =
      hand === null
        ? Array.from({ length: Math.max(0, this.count() - (detached ? 1 : 0)) }, () => null)
        : this.settings.autoSortHand()
          ? [...hand].sort(compareTileStr)
          : [...hand];

    // Slot 1..n for the hand, slot 0 for the drawn tile: the keyboard bindings are `1`-`9` and `0`.
    const entries: HandTile[] = concealed.map((tile, index) => ({
      tile,
      slot: index + 1,
      drawn: false,
      selectable: tile === null ? false : (allowed?.has(tile) ?? true),
      dora: tile !== null && isDora(tile, kinds),
      key: `${String(index)}:${tile ?? 'back'}`,
    }));

    if (detached) {
      entries.push({
        tile: drawn,
        slot: 0,
        drawn: true,
        selectable: drawn === null ? false : (allowed?.has(drawn) ?? true),
        dora: drawn !== null && isDora(drawn, kinds),
        key: `drawn:${drawn ?? 'back'}`,
      });
    }
    return entries;
  });

  /**
   * Drag up to discard. Pointer events rather than a drag-and-drop API: this has to work with a
   * thumb, and HTML5 drag-and-drop does not fire on touch at all.
   */
  protected onPointerDown(event: PointerEvent, entry: HandTile): void {
    if (!this.interactive() || !entry.selectable) return;
    const startY = event.clientY;
    const target = event.target as HTMLElement | null;

    const move = (moveEvent: PointerEvent): void => {
      if (startY - moveEvent.clientY < DRAG_DISCARD_THRESHOLD) return;
      cleanup();
      this.dragDiscard.emit(entry);
    };
    const cleanup = (): void => {
      target?.releasePointerCapture?.(event.pointerId);
      globalThis.removeEventListener('pointermove', move);
      globalThis.removeEventListener('pointerup', cleanup);
      globalThis.removeEventListener('pointercancel', cleanup);
    };

    globalThis.addEventListener('pointermove', move);
    globalThis.addEventListener('pointerup', cleanup);
    globalThis.addEventListener('pointercancel', cleanup);
  }
}
