import { describe, expect, it } from 'vitest';

import {
  COACH_BOX,
  DIAL_BOX,
  LANDSCAPE_TRAY,
  PLATE_CORNER,
  PORTRAIT_COACH_BOX,
  PORTRAIT_SELF_BOX,
  PORTRAIT_TRAY,
  PORTRAIT_TRAY_LEFT,
  PORTRAIT_TRAY_TOP,
  PORTRAIT_WAITS_BOX,
  SELF_BOX,
  TRAY_LEFT,
  TRAY_TOP,
  WAITS_BOX,
  plateBox,
  pondBox,
  rackBox,
} from './board-layout';
import type { Box, TrayGeometry } from './board-layout';
import { POS_BOTTOM, POS_LEFT, POS_RIGHT, POS_TOP } from '../state/seat-position';
import type { SeatPos } from '../state/seat-position';

/**
 * The tray's geometry (D.5, D.6): nothing on it covers anything else, at either size.
 *
 * Written after the S04a review found the side racks running under the corner plates once a seat
 * held a drawn tile and a couple of melds. The sizes below are the worst the board draws: a rack
 * of fourteen backs and three melds, a pond whose riichi tile widens its row, a plate with all
 * three rows (score, name, tags).
 */

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The axis-aligned rectangle a centred, quarter-turned box covers. */
function rectOf(box: Box, along = box.width, across = box.height): Rect {
  const turned = Math.abs(box.rotate) === 90;
  const w = turned ? across : along;
  const h = turned ? along : across;
  return {
    left: box.cx - w / 2,
    top: box.cy - h / 2,
    right: box.cx + w / 2,
    bottom: box.cy + h / 2,
  };
}

const overlap = (a: Rect, b: Rect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Fourteen 26-unit backs with their gaps and the drawn tile's gap, then three melds. */
const LONGEST_RACK = 520;
/** A riichi tile turned in a row: 6 × 30 + gaps + the turned tile's extra 11. */
const WIDEST_POND = 202;

const OPPONENTS: SeatPos[] = [POS_RIGHT, POS_TOP, POS_LEFT];
const SEATS: SeatPos[] = [POS_BOTTOM, POS_RIGHT, POS_TOP, POS_LEFT];

function rackContent(geometry: TrayGeometry, pos: SeatPos): Rect {
  return rectOf(rackBox(geometry, pos), LONGEST_RACK);
}

function pond(geometry: TrayGeometry, pos: SeatPos): Rect {
  return rectOf(pondBox(geometry, pos), WIDEST_POND);
}

for (const [name, geometry] of [
  ['landscape', LANDSCAPE_TRAY],
  ['portrait', PORTRAIT_TRAY],
] as const) {
  describe(`the ${name} tray`, () => {
    it('keeps every plate clear of every rack, even a rack of fourteen tiles and three melds', () => {
      for (const plateAt of SEATS) {
        const plate = plateBox(geometry, plateAt);
        for (const rackAt of OPPONENTS) {
          expect(
            overlap(plate, rackContent(geometry, rackAt)),
            `plate ${String(plateAt)} vs rack ${String(rackAt)}`,
          ).toBe(false);
        }
      }
    });

    it('keeps every plate clear of every pond, a riichi row included', () => {
      for (const plateAt of SEATS) {
        for (const pondAt of SEATS) {
          expect(
            overlap(plateBox(geometry, plateAt), pond(geometry, pondAt)),
            `plate ${String(plateAt)} vs pond ${String(pondAt)}`,
          ).toBe(false);
        }
      }
    });

    it('keeps the plates inside the tray, in their own corners', () => {
      for (const at of SEATS) {
        const plate = plateBox(geometry, at);
        expect(plate.left).toBeGreaterThanOrEqual(0);
        expect(plate.top).toBeGreaterThanOrEqual(0);
        expect(plate.right).toBeLessThanOrEqual(geometry.size);
        expect(plate.bottom).toBeLessThanOrEqual(geometry.size);
        const corner = PLATE_CORNER[at]!;
        const middle = geometry.size / 2;
        expect((plate.left + plate.right) / 2 < middle).toBe(corner.endsWith('left'));
        expect((plate.top + plate.bottom) / 2 < middle).toBe(corner.startsWith('top'));
      }
    });

    it('keeps the ponds clear of each other, of the racks, and of the dial', () => {
      const dial = DIAL_BOX(geometry);
      const radius = (dial.width * geometry.chrome) / 2;
      for (const a of SEATS) {
        for (const b of SEATS) {
          if (a !== b) expect(overlap(pond(geometry, a), pond(geometry, b))).toBe(false);
        }
        for (const rackAt of OPPONENTS) {
          expect(overlap(pond(geometry, a), rackContent(geometry, rackAt))).toBe(false);
        }
        // The pond's nearest edge to the centre is further out than the dial's rim.
        const box = pondBox(geometry, a);
        const inner = Math.min(
          Math.abs(box.cx - dial.cx) - (Math.abs(box.rotate) === 90 ? box.height : box.width) / 2,
          Math.abs(box.cy - dial.cy) - (Math.abs(box.rotate) === 90 ? box.width : box.height) / 2,
        );
        expect(Math.max(inner, geometry.pondInner)).toBeGreaterThan(radius);
      }
    });
  });
}

/** A box inside the tray, moved onto the stage. */
function onStage(rect: Rect, left: number, top: number): Rect {
  return {
    left: rect.left + left,
    top: rect.top + top,
    right: rect.right + left,
    bottom: rect.bottom + top,
  };
}

describe('the stage around the tray', () => {
  const stages = [
    {
      name: 'landscape',
      geometry: LANDSCAPE_TRAY,
      left: TRAY_LEFT,
      top: TRAY_TOP,
      waits: WAITS_BOX,
      self: SELF_BOX,
      coach: COACH_BOX,
    },
    {
      name: 'portrait',
      geometry: PORTRAIT_TRAY,
      left: PORTRAIT_TRAY_LEFT,
      top: PORTRAIT_TRAY_TOP,
      waits: PORTRAIT_WAITS_BOX,
      self: PORTRAIT_SELF_BOX,
      coach: PORTRAIT_COACH_BOX,
    },
  ] as const;

  for (const stage of stages) {
    const ownPond = onStage(pond(stage.geometry, POS_BOTTOM), stage.left, stage.top);

    // UX-06: the waits strip once sat over the bottom of your own pond, where your latest discards
    // are — the row you read to know what you can still win on.
    it(`keeps the waits strip off your own pond (${stage.name})`, () => {
      expect(overlap(rectOf(stage.waits), ownPond)).toBe(false);
    });

    it(`keeps your hand off your own pond and off the waits strip (${stage.name})`, () => {
      expect(overlap(rectOf(stage.self), ownPond)).toBe(false);
      if (stage.name === 'portrait') {
        expect(overlap(rectOf(stage.self), rectOf(stage.waits))).toBe(false);
      }
    });

    // M4.4: a flag rings the discard in your pond; Mochi must not cover it.
    it(`keeps the coach off your own pond (${stage.name})`, () => {
      expect(overlap(rectOf(stage.coach), ownPond)).toBe(false);
    });
  }

  it('keeps the landscape coach beside the tray, clear of every pond', () => {
    const tray: Rect = {
      left: TRAY_LEFT,
      top: TRAY_TOP,
      right: TRAY_LEFT + LANDSCAPE_TRAY.size,
      bottom: TRAY_TOP + LANDSCAPE_TRAY.size,
    };
    expect(overlap(rectOf(COACH_BOX), tray)).toBe(false);
    expect(overlap(rectOf(COACH_BOX), rectOf(WAITS_BOX))).toBe(false);
  });
});
