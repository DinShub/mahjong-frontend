import { POS_BOTTOM, POS_LEFT, POS_RIGHT, POS_TOP, posRotation } from '../state/seat-position';
import type { SeatPos } from '../state/seat-position';

/**
 * Where things sit, in stage units.
 *
 * Positions are plain data, deliberately (`docs/08-graphics-ux.md` §1): the render layer's escape
 * hatch is that swapping DOM for canvas means reimplementing the leaf components, not redoing the
 * layout. Boxes are given by their **centre**, because every one of them may be rotated and a
 * rotation about the centre is the only placement that does not move with the angle.
 *
 * **[D.5] Dark Mochi's tray.** The table is a square tray (docs/08 §2): the three opponents' racks
 * along its edges, the four ponds ringing a round centre dial, and four upright nameplates in its
 * corners. Your own hand sits under the tray, at full size, as in the prototype
 * (`docs/ui-prototypes/2026-12-02/mochi.html`). Everything inside the tray is computed from its
 * side, so the landscape board (744) and the portrait board (860) are the same layout at two sizes.
 */
export interface Box {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotate: number;
}

export function boxStyle(box: Box): Record<string, string> {
  return {
    left: `${String(box.cx)}px`,
    top: `${String(box.cy)}px`,
    width: `${String(box.width)}px`,
    height: `${String(box.height)}px`,
    transform: `translate(-50%, -50%) rotate(${String(box.rotate)}deg)`,
  };
}

/** The tray's own geometry, in tray units: everything inside is derived from these. */
export interface TrayGeometry {
  /** The side of the square. */
  size: number;
  /** The centre dial's diameter, before {@link chrome}. */
  dial: number;
  /** From the tray's centre to the inner edge of each pond. */
  pondInner: number;
  /**
   * How much larger the dial is drawn than its design size. 1 on a desktop; the portrait board is
   * scaled to under half size on a phone, so there it is drawn larger, or its text would be five
   * pixels tall.
   */
  chrome: number;
  /** The same for the plates, which have less room to grow: they must clear the ponds. */
  plateScale: number;
}

export const LANDSCAPE_TRAY: TrayGeometry = {
  size: 744,
  dial: 208,
  pondInner: 128,
  chrome: 1,
  plateScale: 1,
};
export const PORTRAIT_TRAY: TrayGeometry = {
  size: 860,
  dial: 208,
  pondInner: 168,
  chrome: 1.45,
  plateScale: 1.3,
};

/** A pond: six columns of 30 + gaps, four rows of 41 + gaps (`pond.component.ts`). */
export const POND_WIDTH = 190;
export const POND_HEIGHT = 170;

/** A rack: one opponent's hand backs and melds, along the tray's edge. */
const RACK_INSET = 16;
const RACK_DEPTH = 56;

/** A nameplate's design width, before {@link TrayGeometry.plateScale}. */
export const PLATE_WIDTH = 186;
/**
 * How far in from its corner a plate sits, from the side edge and from the top or bottom edge.
 *
 * A top corner has two racks running past it — the across seat's along the top and a side seat's
 * down the edge — and a side rack with a drawn tile and a few melds is longer than the room between
 * two plates in the same band (S04a review, finding 5). So a top plate sits inside both racks, in the
 * corner of the tray's middle, clear of the ponds. A bottom corner has only the side rack: your own
 * hand is under the tray, not on it, so a bottom plate sits right in the corner, below where any
 * side rack can reach.
 */
const PLATE_INSET_TOP = RACK_INSET + RACK_DEPTH + 8;
const PLATE_INSET_BOTTOM = RACK_INSET;

/**
 * Rotate a point given in a seat's own frame (its rack at the bottom) to the screen, the way the
 * seat's container is rotated: CSS `rotate(θ)` maps (x, y) to (x cos θ − y sin θ, x sin θ + y cos θ).
 */
function toScreen(pos: SeatPos, x: number, y: number): [number, number] {
  const radians = (posRotation(pos) * Math.PI) / 180;
  const cos = Math.round(Math.cos(radians));
  const sin = Math.round(Math.sin(radians));
  return [x * cos - y * sin, x * sin + y * cos];
}

function inTray(geometry: TrayGeometry, pos: SeatPos, x: number, y: number, w: number, h: number) {
  const [dx, dy] = toScreen(pos, x, y);
  const half = geometry.size / 2;
  return { cx: half + dx, cy: half + dy, width: w, height: h, rotate: posRotation(pos) };
}

/** A seat's pond, ringing the dial on that seat's side. */
export function pondBox(geometry: TrayGeometry, pos: SeatPos): Box {
  return inTray(geometry, pos, 0, geometry.pondInner + POND_HEIGHT / 2, POND_WIDTH, POND_HEIGHT);
}

/** An opponent's rack, along their edge of the tray. The bottom edge has none: your hand is below. */
export function rackBox(geometry: TrayGeometry, pos: SeatPos): Box {
  const along = geometry.size - 2 * RACK_INSET;
  const out = geometry.size / 2 - RACK_INSET - RACK_DEPTH / 2;
  return inTray(geometry, pos, 0, out, along, RACK_DEPTH);
}

/**
 * A riichi stick: between the dial and the pond, on the declarer's side, turned with the seat so
 * it lies along that side (docs/08 §5: "a persistent stick on their side of the centre").
 */
export function stickBox(geometry: TrayGeometry, pos: SeatPos): Box {
  const out =
    (geometry.dial * geometry.chrome) / 2 +
    (geometry.pondInner - (geometry.dial * geometry.chrome) / 2) / 2;
  return inTray(geometry, pos, 0, out, 72, 10);
}

export const DIAL_BOX = (geometry: TrayGeometry): Box => ({
  cx: geometry.size / 2,
  cy: geometry.size / 2,
  width: geometry.dial,
  height: geometry.dial,
  rotate: 0,
});

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/**
 * Which corner a seat's plate sits in (docs/08 §2): at the start of its seat's rack going
 * clockwise — across top-left, right top-right, left bottom-left, you bottom-right.
 */
export const PLATE_CORNER: Readonly<Record<number, Corner>> = {
  [POS_BOTTOM]: 'bottom-right',
  [POS_RIGHT]: 'top-right',
  [POS_TOP]: 'top-left',
  [POS_LEFT]: 'bottom-left',
};

/**
 * A plate's anchor: the corner it grows from, so a larger `plateScale` scales it into the tray and
 * never out over the rim. Plates are not rotated — text that turns with its seat ends up sideways.
 */
export function plateStyle(geometry: TrayGeometry, pos: SeatPos): Record<string, string> {
  const corner = PLATE_CORNER[pos] ?? 'bottom-right';
  const [vertical, horizontal] = corner.split('-') as ['top' | 'bottom', 'left' | 'right'];
  const inset = vertical === 'top' ? PLATE_INSET_TOP : PLATE_INSET_BOTTOM;
  return {
    [vertical]: `${String(inset)}px`,
    [horizontal]: `${String(inset)}px`,
    width: `${String(PLATE_WIDTH)}px`,
    transform: `scale(${String(geometry.plateScale)})`,
    'transform-origin': `${vertical} ${horizontal}`,
  };
}

/**
 * Where a plate sits in tray units, scaled — for the layout test that keeps plates, racks and ponds
 * apart. `height` is the tallest a plate gets (three rows: score, name, tags).
 */
export function plateBox(
  geometry: TrayGeometry,
  pos: SeatPos,
  height = 92,
): { left: number; top: number; right: number; bottom: number } {
  const corner = PLATE_CORNER[pos] ?? 'bottom-right';
  const inset = corner.startsWith('top') ? PLATE_INSET_TOP : PLATE_INSET_BOTTOM;
  const w = PLATE_WIDTH * geometry.plateScale;
  const h = height * geometry.plateScale;
  const left = corner.endsWith('left') ? inset : geometry.size - inset - w;
  const top = corner.startsWith('top') ? inset : geometry.size - inset - h;
  return { left, top, right: left + w, bottom: top + h };
}

// ---------------------------------------------------------------------------------------------
// The landscape stage, 1600 × 900
// ---------------------------------------------------------------------------------------------

/** The tray on the stage: centred, near the top, with room under it for your hand. */
export const TRAY_LEFT = (1600 - LANDSCAPE_TRAY.size) / 2;
export const TRAY_TOP = 18;

/** Your hand and melds, under the tray, at full size. */
export const SELF_BOX: Box = { cx: 800, cy: 842, width: 1160, height: 96, rotate: 0 };

/** The action bar and the auto-buttons, in the room to the right of the tray, above your hand. */
export const ACTION_BOX: Box = { cx: 1388, cy: 668, width: 404, height: 220, rotate: 0 };

/** What your hand waits on, in the room to the left of your hand: never over your own pond. */
export const WAITS_BOX: Box = { cx: 222, cy: 842, width: 412, height: 96, rotate: 0 };

// ---------------------------------------------------------------------------------------------
// The portrait stage, 900 × 1600
// ---------------------------------------------------------------------------------------------

/** The tray takes the stage's width, and the rest stacks under it. */
export const PORTRAIT_TRAY_LEFT = (900 - PORTRAIT_TRAY.size) / 2;
export const PORTRAIT_TRAY_TOP = 108;
/** What your hand waits on: under the tray, above your hand. */
export const PORTRAIT_WAITS_BOX: Box = { cx: 450, cy: 1036, width: 860, height: 70, rotate: 0 };
/** Your hand and melds. */
export const PORTRAIT_SELF_BOX: Box = { cx: 450, cy: 1132, width: 880, height: 110, rotate: 0 };

// ---------------------------------------------------------------------------------------------
// The coach, on either stage
// ---------------------------------------------------------------------------------------------

/**
 * **[M4.3, M4.4]** The coach (a hint, a flag), in the room to the left of the tray: never over the
 * tray, so every pond stays readable while Mochi talks, and clear of the waits strip below.
 */
export const COACH_BOX: Box = { cx: 214, cy: 418, width: 396, height: 700, rotate: 0 };

/**
 * The coach on the portrait stage: over the top of the tray, where the opponents sit, leaving your
 * own pond (where a flagged discard is ringed) and your hand and buttons in view. Drawn larger, as
 * the overlays are, because a phone draws this stage at under half size.
 */
export const PORTRAIT_COACH_BOX: Box = { cx: 450, cy: 350, width: 860, height: 560, rotate: 0 };
