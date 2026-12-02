import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { PreSelection } from '../state/game.store';

/**
 * The auto-buttons.
 *
 * Persistent toggles that fire the moment a matching prompt arrives — what experienced players
 * expect (`docs/07-frontend.md` §3). Two things make them safe rather than a way to throw a hand
 * away: they are unmistakably marked while armed, and they are cleared at the end of every hand,
 * so an auto-pass armed to sit out one dangerous hand does not survive into the next one.
 */
@Component({
  selector: 'mj-pre-selection',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'mj-pre-selection', '[attr.data-testid]': '"pre-selection"' },
  template: `
    <button
      type="button"
      class="toggle"
      [class.armed]="state().autoWin"
      [attr.aria-pressed]="state().autoWin"
      data-testid="auto-win"
      (click)="armToggled.emit('autoWin')"
    >
      Auto win
    </button>
    <button
      type="button"
      class="toggle"
      [class.armed]="state().autoPass"
      [attr.aria-pressed]="state().autoPass"
      data-testid="auto-pass"
      (click)="armToggled.emit('autoPass')"
    >
      Auto pass
    </button>
    <button
      type="button"
      class="toggle"
      [class.armed]="state().autoTsumogiri"
      [attr.aria-pressed]="state().autoTsumogiri"
      data-testid="auto-tsumogiri"
      (click)="armToggled.emit('autoTsumogiri')"
    >
      Auto discard
    </button>
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 6px;
    }

    /* Mochi pills, quieter than the action bar: a well with a fine edge, never a raised button. */
    .toggle {
      min-height: 30px;
      padding: 3px 12px;
      border: 0;
      border-radius: 999px;
      background: var(--well);
      box-shadow: inset 0 0 0 2px var(--dots);
      color: var(--muted);
      font: 700 12px/1.2 var(--font);
      cursor: pointer;
    }

    /* Portrait: the stage is drawn at under half size, so the type and the target are doubled. */
    :host-context(.portrait) .toggle {
      min-height: 64px;
      padding: 6px 26px;
      font-size: 26px;
    }

    /* Armed is a filled butter pill *and* a dot, so it is not colour alone. */
    .toggle.armed {
      background: var(--butter);
      box-shadow: none;
      color: var(--face-ink);
      font-weight: 800;
    }

    .toggle.armed::before {
      content: '● ';
    }
  `,
})
export class PreSelectionComponent {
  readonly state = input.required<PreSelection>();
  readonly armToggled = output<keyof PreSelection>();
}
