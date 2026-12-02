import {
  ChangeDetectionStrategy,
  Component,
  effect,
  input,
  output,
  viewChild,
} from '@angular/core';
import type { ElementRef } from '@angular/core';

/**
 * Leaving a game in progress.
 *
 * There is a way out of every other screen, and this one needs one too.
 *
 * **[S02]** With the table in the tab, leaving costs nothing: the game is saved after every action
 * and *Play* resumes it exactly where it stopped. It still confirms first, because a stray `Leave`
 * in the middle of a hand is a surprise even when it is harmless, and the confirmation says what
 * happens rather than asking "are you sure?".
 */
@Component({
  selector: 'mj-leave-game',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="trigger"
      data-testid="leave-game"
      aria-haspopup="dialog"
      (click)="open.emit()"
    >
      Leave
    </button>

    @if (confirming()) {
      <div class="scrim" aria-hidden="true"></div>
      <div
        class="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="mj-leave-title"
        data-testid="leave-confirm"
      >
        <h2 id="mj-leave-title">Leave this game?</h2>
        <p>
          @if (seated()) {
            The game is saved. Play from the home screen picks it up exactly where you left it.
          } @else {
            Nothing in this game changes.
          }
        </p>
        <div class="row">
          <button
            #confirmButton
            type="button"
            class="primary"
            data-testid="leave-confirm-yes"
            (click)="confirm.emit()"
          >
            Leave
          </button>
          <button type="button" data-testid="leave-confirm-no" (click)="dismiss.emit()">
            Keep playing
          </button>
        </div>
      </div>
    }
  `,
  styles: `
    :host {
      display: contents;
    }

    /* A Mochi pill in the room's top-left corner (prototype .pillbtn). */
    .trigger {
      position: absolute;
      inset-block-start: 14px;
      inset-inline-start: 14px;
      z-index: 3;
      min-height: 42px;
      padding: 0 18px;
      border: 0;
      border-radius: 999px;
      background: var(--card);
      color: var(--plum);
      font: 700 14px/1 var(--font);
      box-shadow: 0 3px 0 var(--lift);
      cursor: pointer;
      transition: transform 120ms var(--spring);
    }

    .trigger:hover {
      transform: translateY(-2px);
    }

    .trigger:active {
      transform: translateY(1px) scale(0.97);
      box-shadow: 0 1px 0 var(--lift);
    }

    /* Portrait: the stage is drawn at under half size on a phone, so the pill is drawn larger. */
    :host-context(.portrait) .trigger {
      min-height: 76px;
      padding: 0 32px;
      font-size: 28px;
      box-shadow: 0 5px 0 var(--lift);
    }

    .scrim {
      position: absolute;
      inset: 0;
      z-index: 9;
      background: var(--scrim);
    }

    /* A Mochi card: radius 26 on a solid edge, its answers as pills. */
    .modal {
      position: absolute;
      inset-block-start: 50%;
      inset-inline-start: 50%;
      translate: -50% -50%;
      z-index: 10;
      inline-size: min(440px, 88%);
      padding: 22px 24px 24px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
      text-align: center;
    }

    :host-context(.portrait) .modal {
      zoom: 1.9;
    }

    .modal h2 {
      margin: 0 0 8px;
      font-size: 21px;
      font-weight: 800;
    }

    .modal p {
      margin: 0 0 18px;
      color: var(--muted);
      font-size: 15px;
      line-height: 1.5;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      justify-content: center;
    }

    .row button {
      min-height: 46px;
      padding: 0 20px;
      border: 0;
      border-radius: 999px;
      background: var(--lilac);
      color: var(--plum);
      font: 800 15px/1 var(--font);
      box-shadow: 0 4px 0 var(--btn-edge);
      cursor: pointer;
      transition: transform 140ms var(--spring);
    }

    .row button:active {
      transform: translateY(2px) scale(0.97);
      box-shadow: 0 1px 0 var(--btn-edge);
    }

    /* Leaving is safe (the game is saved), so it is berry, not alarm-red. */
    .row .primary {
      background: var(--berry);
      color: var(--face-ink);
      box-shadow: 0 4px 0 var(--berry-soft);
    }

    .row .primary:active {
      box-shadow: 0 1px 0 var(--berry-soft);
    }
  `,
})
export class LeaveGameComponent {
  /** Whether the player holds a seat: a spectator leaving changes nothing at the table. */
  readonly seated = input(false);
  /** Owned by the game screen, which also has to stop the board's keys while it is open. */
  readonly confirming = input(false);

  readonly open = output<void>();
  readonly dismiss = output<void>();
  readonly confirm = output<void>();

  private readonly confirmButton = viewChild<ElementRef<HTMLButtonElement>>('confirmButton');

  constructor() {
    // Move focus into the dialog when it opens. Without it focus stays on the trigger *behind* the
    // scrim, so the first Tab walks the board rather than the two answers — and a screen reader is
    // left reading a board the player can no longer act on.
    effect(() => {
      if (this.confirming()) this.confirmButton()?.nativeElement.focus();
    });
  }
}
