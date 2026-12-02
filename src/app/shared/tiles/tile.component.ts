import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { isRedTileStr } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { FALLBACK_TILE_SET, TILE_SET_INFO, backSymbolId, faceSymbolId } from './tile-faces';
import type { TileSet } from './tile-faces';
import { FACE_DOWN_LABEL, tileName } from './tile-names';
import { TileSpriteService } from './tile-sprite.service';

/** Nominal sizes in stage units (`docs/08-graphics-ux.md` §3). */
export type TileSize = 'hand' | 'meld' | 'pond' | 'opponent' | 'tiny';

/**
 * One tile.
 *
 * The *body* — the ivory slab, its side, its shadow — is CSS, and the *face* is an SVG `<use>`, so
 * the two are styled independently and a face-down tile is this same component with no face at all
 * (`docs/08-graphics-ux.md` §3). That split is also what makes the whole render layer swappable:
 * positions are computed as plain data by the parents, and this leaf is the only thing that knows
 * what a tile looks like.
 */
@Component({
  selector: 'mj-tile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  /**
   * Individual class bindings, not one `[class]` string.
   *
   * A host `[class]="someString"` binding takes ownership of the element's class list, which
   * silently drops the `[class.riichi]` and `[class.drawn]` bindings the *parents* put on this
   * element — the pond's rotated riichi discard and the hand's detached drawn tile both stop
   * rendering, and nothing errors. Found by an end-to-end test looking for a rotated discard that
   * was there in the state and not in the DOM.
   */
  host: {
    class: 'mj-tile',
    '[class.back]': 'tile() === null',
    '[class.whole-tile]': 'wholeTile()',
    '[class.red]': 'isRed()',
    '[class.suit-colour]': 'suitColour()',
    '[class.rotated]': 'rotated()',
    '[class.selected]': 'selected()',
    '[class.disabled]': 'disabled()',
    '[class.dimmed]': 'dimmed()',
    '[class.flagged]': 'flagged()',
    '[class.better]': 'better()',
    '[class.interactive]': 'interactive()',
    '[attr.data-suit]': 'suit()',
    '[attr.data-size]': 'size()',
    '[attr.role]': 'interactive() ? "button" : "img"',
    '[attr.aria-label]': 'label()',
    '[attr.aria-disabled]': 'interactive() && disabled() ? "true" : null',
    '[attr.tabindex]': 'interactive() && !disabled() ? 0 : null',
    '[attr.data-tile]': 'tile() ?? "back"',
    '[attr.data-testid]': 'testId()',
  },
  template: `
    @if (hasSymbol()) {
      <svg
        class="face"
        [attr.viewBox]="viewBox()"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
        focusable="false"
      >
        <use [attr.href]="'#' + symbolId()"></use>
      </svg>
    }
    @if (marker()) {
      <span class="marker" aria-hidden="true"></span>
    }
  `,
  styles: `
    /*
      The Mochi body (D.4, docs/08 §3): radius 28% of the width, an ivory slab a touch dimmer than
      white, on a dusty-pink side 12% of the width deep, with a soft drop under it. It stays light
      on purpose: both face sets draw dark ink on a transparent ground.

      The side and the drop are two shadows rather than a border, so the box the layout sees is the
      face alone and every row of tiles keeps its old spacing.
    */
    :host {
      --tile-side-colour: var(--mj-tile-side);
      --tile-depth: calc(var(--tile-w) * 0.12);
      --tile-ring: 0 0 0 0 transparent;
      display: block;
      position: relative;
      width: var(--tile-w);
      height: var(--tile-h);
      border-radius: calc(var(--tile-w) * 0.28);
      background: var(--mj-tile-body);
      box-shadow:
        var(--tile-ring),
        0 var(--tile-depth) 0 var(--tile-side-colour),
        0 calc(var(--tile-w) * 0.16) calc(var(--tile-w) * 0.14) var(--drop);
      color: var(--mj-tile-ink);
      flex: none;
      user-select: none;
      -webkit-user-select: none;
    }

    :host([data-size='hand']) {
      --tile-w: 44px;
      --tile-h: 60px;
    }
    :host([data-size='meld']) {
      --tile-w: 34px;
      --tile-h: 46px;
    }
    :host([data-size='pond']) {
      --tile-w: 30px;
      --tile-h: 41px;
    }
    :host([data-size='opponent']) {
      --tile-w: 26px;
      --tile-h: 36px;
    }
    :host([data-size='tiny']) {
      --tile-w: 20px;
      --tile-h: 28px;
    }

    /* The face is 80% of the slab, so the rounder corners never clip the art. */
    .face {
      position: absolute;
      inset: 10%;
      width: 80%;
      height: 80%;
      overflow: visible;
    }

    /* Only for art that is a complete tile, which no set draws any more (D.4): kept so a future set
       with whole-tile art does not paint a second slab around its own. */
    :host(.whole-tile) {
      background: none;
    }

    :host(.whole-tile) .face {
      inset: 0;
      width: 100%;
      height: 100%;
    }

    /*
      Face-down: the CSS lilac back (D.4) — a lilac gradient on a pale edge, and one soft round dot,
      so it reads as a tile turned over and not as "a tile that failed to draw".
    */
    :host(.back) {
      --tile-side-colour: var(--mj-tile-back-edge);
      background: linear-gradient(170deg, var(--mj-tile-back), var(--mj-tile-back-2));
    }

    :host(.back)::after {
      content: '';
      position: absolute;
      inset-inline-start: 30%;
      inset-block-start: 50%;
      width: 40%;
      aspect-ratio: 1;
      border-radius: 50%;
      background: var(--back-dot);
      translate: 0 -50%;
    }

    /* Suit tinting is opt-in (docs/08 §3) and never the only cue — the face already differs. */
    :host(.suit-colour[data-suit='m']) {
      color: var(--mj-ink-man);
    }
    :host(.suit-colour[data-suit='p']) {
      color: var(--mj-ink-pin);
    }
    :host(.suit-colour[data-suit='s']) {
      color: var(--mj-ink-sou);
    }

    /*
      Mochi's spring (D.7, D.11; docs/08 §4): hover or focus lifts 8 units and grows to 104%, a press
      squashes to 93%, 160 ms on cubic-bezier(.3,1.6,.5,1). Transitions, so the click lands at once
      and a second press simply retargets; under reduced motion styles.scss turns them off and the
      tile just moves.
    */
    :host(.interactive) {
      cursor: pointer;
      transition: transform 160ms var(--spring);
    }

    :host(.interactive:hover),
    :host(.interactive:focus-visible) {
      transform: translateY(-8px) scale(1.04);
    }

    :host(.interactive:active) {
      transform: translateY(-2px) scale(0.93);
    }

    /* Chosen and waiting for the confirming click: higher than a hover, and ringed in butter. */
    :host(.selected),
    :host(.selected:hover) {
      --tile-ring: 0 0 0 3px var(--butter);
      transform: translateY(-14px) scale(1.04);
    }

    /* The coach's marks (docs/08 §5, D.7): a berry ring on a discard it flagged, a jade ring and a
       jade side on the better cut. Each is a ring, never only a tint. */
    :host(.flagged) {
      --tile-ring: 0 0 0 3px var(--berry);
    }

    :host(.better) {
      --tile-ring: 0 0 0 3px var(--jade);
      --tile-side-colour: var(--better-side);
    }

    /* A chosen tile keeps the selection's ring whatever else marks it: the confirming click is the
       next thing the player does, and the ring is what says which tile it will throw. The better
       cut keeps its jade side, so both still show. */
    :host(.selected.better),
    :host(.selected.flagged) {
      --tile-ring: 0 0 0 3px var(--butter);
    }

    :host(.disabled) {
      opacity: 0.42;
      cursor: not-allowed;
    }

    :host(.dimmed) {
      opacity: 0.55;
    }

    /* Dora: a butter dot on the corner, outlined in ink, so it is a shape and not only a colour. */
    .marker {
      position: absolute;
      inset-block-start: -7%;
      inset-inline-end: -10%;
      width: 34%;
      aspect-ratio: 1;
      border-radius: 50%;
      background: var(--butter);
      box-shadow: 0 0 0 2px var(--face-ink);
    }

    /*
      Turned 90° for a riichi discard or a called tile. The side goes with the turn, so it is given
      along x here: rotated a quarter clockwise, that lands it under the tile on screen again.
    */
    :host(.rotated) {
      transform: rotate(90deg);
      box-shadow:
        var(--tile-ring),
        var(--tile-depth) 0 0 var(--tile-side-colour),
        calc(var(--tile-w) * 0.16) 0 calc(var(--tile-w) * 0.14) var(--drop);
    }
  `,
})
export class TileComponent {
  private readonly settings = inject(SettingsService);
  private readonly sprite = inject(TileSpriteService);

  /** `null` renders the back — an opponent's hand, or the dead wall. */
  readonly tile = input<TileStr | null>(null);
  readonly size = input<TileSize>('hand');
  readonly rotated = input(false);
  readonly selected = input(false);
  readonly disabled = input(false);
  readonly dimmed = input(false);
  /** A discard the coach flagged: the berry ring (docs/08 §5). Put on screen by M4.4. */
  readonly flagged = input(false);
  /** The better cut, in the hand: the jade ring and side (docs/08 §5). Put on screen by M3.5, M4.4. */
  readonly better = input(false);
  /**
   * Draw in a specific set rather than the player's.
   *
   * For the settings screen's tile-set picker and nothing else: both previews rendered in the
   * *selected* set, so the two options looked identical and the control could not be used to
   * choose between them. Everywhere else this stays unset and the tile follows the setting, which
   * is what keeps one preference in charge of every tile on the board.
   */
  readonly set = input<TileSet | null>(null);
  readonly interactive = input(false);
  /** The dora wedge. Set by the hand, which is the only place that knows the indicators. */
  readonly marker = input(false);
  readonly ariaLabel = input<string | null>(null);
  readonly testId = input<string | null>(null);

  /**
   * The set actually in use.
   *
   * The chosen set unless its sheet could not be fetched, in which case the inline set — which is
   * always in the document — rather than 136 blank slabs.
   */
  protected readonly activeSet = computed<TileSet>(() => {
    const chosen = this.set() ?? this.settings.tileSet();
    return this.sprite.failed().includes(chosen) ? FALLBACK_TILE_SET : chosen;
  });

  protected readonly info = computed(() => TILE_SET_INFO[this.activeSet()]);

  /**
   * Whether *this* symbol draws its own slab, in which case the CSS body steps aside.
   *
   * A property of the symbol, not of the set: the vendored back is a finished tile and the
   * vendored faces are designs on a transparent ground, so asking the set gets one of them wrong.
   */
  protected readonly wholeTile = computed(() => {
    const { face, back } = this.info().drawsBody;
    return this.tile() === null ? back : face;
  });

  /** A face-down tile: the set's own back if it has one, otherwise the CSS back. */
  protected readonly backId = computed(() => backSymbolId(this.activeSet()));

  protected readonly viewBox = computed(() => this.info().viewBox);

  protected readonly symbolId = computed(() => {
    const tile = this.tile();
    if (tile === null) return this.backId() ?? '';
    return faceSymbolId(tile, this.activeSet());
  });

  /** Whether there is anything to draw with `<use>` at all. */
  protected readonly hasSymbol = computed(() => this.symbolId().length > 0);

  protected readonly suit = computed(() => this.tile()?.[1] ?? 'z');
  protected readonly isRed = computed(() => {
    const tile = this.tile();
    return tile !== null && isRedTileStr(tile);
  });
  protected readonly suitColour = computed(() => this.settings.suitColour());

  protected readonly label = computed(() => {
    const override = this.ariaLabel();
    if (override !== null) return override;
    const tile = this.tile();
    return tile === null ? FACE_DOWN_LABEL : tileName(tile, this.settings.tileNaming());
  });
}
