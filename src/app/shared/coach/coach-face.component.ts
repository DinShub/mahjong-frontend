import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The coach: a little ivory tile with a face (`SPEC.md` A22, docs/08 intro). Purely decorative —
 * the words are in the bubble beside it — so it is hidden from assistive technology. Drawn in CSS
 * from the tile tokens, so it is the brightest thing on the screen, as in the prototype's `.buddy`.
 */
@Component({
  selector: 'mj-coach-face',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'mj-coach-face', 'aria-hidden': 'true' },
  template: `
    <span class="eye"></span><span class="eye"></span><span class="cheek"></span
    ><span class="cheek"></span><span class="mouth"></span>
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      flex: none;
      width: 60px;
      height: 80px;
      border-radius: 18px;
      background: var(--tile);
      box-shadow:
        0 7px 0 var(--tile-side),
        0 12px 16px var(--drop);
    }

    .eye {
      position: absolute;
      top: 30px;
      width: 8px;
      height: 11px;
      border-radius: 4px;
      background: var(--face-ink);
    }

    .eye:first-child {
      left: 17px;
    }

    .eye:nth-child(2) {
      right: 17px;
    }

    .cheek {
      position: absolute;
      top: 45px;
      width: 10px;
      height: 6px;
      border-radius: 5px;
      background: var(--cheek);
    }

    .cheek:nth-child(3) {
      left: 9px;
    }

    .cheek:nth-child(4) {
      right: 9px;
    }

    .mouth {
      position: absolute;
      left: 50%;
      top: 48px;
      width: 12px;
      height: 6px;
      margin-left: -6px;
      border-bottom: 3px solid var(--face-ink);
      border-radius: 0 0 8px 8px;
    }
  `,
})
export class CoachFaceComponent {}
