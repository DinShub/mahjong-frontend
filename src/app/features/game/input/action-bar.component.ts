import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';

import type { ClientAction } from '@contracts/actions';
import type { TileStr } from '@contracts/tiles';
import type { Prompt } from '@contracts/views';

import { TileComponent } from '@shared/tiles/tile.component';

import { actionSlots, variantLabel, variantTiles } from './action-slots';
import type { ActionKind, ActionSlot } from './action-slots';

/**
 * The buttons for a decision window.
 *
 * Every slot is always rendered; an unoffered one is an empty cell of the same size. That is the
 * whole point — a call window is five seconds, and a Pon button that moves because Chi was not
 * available this time costs the window (`docs/08-graphics-ux.md` §2).
 *
 * A call with more than one form — chi from either side of a run, pon with or without the red five
 * — opens a chooser rather than guessing. Guessing is how a player loses their red five to a
 * client that picked for them.
 */
@Component({
  selector: 'mj-action-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TileComponent],
  host: { class: 'mj-action-bar', '[attr.data-testid]': '"action-bar"' },
  template: `
    @if (expanded(); as kind) {
      <div class="variants" role="group" aria-label="choose which tiles" data-testid="variants">
        @for (option of variantsOf(kind); track $index) {
          <button
            type="button"
            class="variant"
            [attr.data-testid]="'variant-' + $index"
            [attr.aria-label]="variantLabel(option)"
            (click)="pick(option)"
          >
            @for (tile of variantTiles(option); track $index) {
              <mj-tile [tile]="asTile(tile)" size="tiny" />
            }
            <span class="variant-text">{{ variantLabel(option) }}</span>
          </button>
        }
        <button type="button" class="variant cancel" (click)="expanded.set(null)">Back</button>
      </div>
    }

    <div class="slots" role="group" aria-label="available actions">
      @for (slot of slots(); track slot.kind) {
        @if (slot.options.length > 0 || (slot.kind === 'riichi' && riichiMode())) {
          <button
            type="button"
            class="action"
            [class]="'kind-' + slot.kind"
            [class.armed]="slot.kind === 'riichi' && riichiMode()"
            [attr.data-testid]="'action-' + slot.kind"
            [attr.aria-pressed]="slot.kind === 'riichi' ? riichiMode() : null"
            (click)="activate(slot)"
          >
            {{ slot.label }}
            @if (slot.options.length > 1 && slot.kind !== 'riichi') {
              <span class="count" aria-hidden="true">{{ slot.options.length }}</span>
            }
          </button>
        } @else {
          <span class="action empty" aria-hidden="true"></span>
        }
      }
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: 10px;
      justify-items: end;
      align-content: end;
      width: 100%;
      height: 100%;
    }

    .slots {
      display: grid;
      /* Eight fixed cells, four by two. The empty ones are what keeps the offered ones from moving. */
      grid-template-columns: repeat(4, 92px);
      gap: 10px 8px;
    }

    /* Portrait: one row of eight, sized for a thumb on a stage drawn at under half size. */
    :host-context(.portrait) .slots {
      grid-template-columns: repeat(8, 100px);
      gap: 8px;
    }

    /* Mochi pills (D.7): raised on a solid edge, a spring on press (docs/08 §4). */
    .action {
      position: relative;
      height: 50px;
      padding: 0;
      border: 0;
      border-radius: 999px;
      background: var(--lilac);
      color: var(--plum);
      font: 800 15px/1 var(--font);
      box-shadow: 0 4px 0 var(--btn-edge);
      cursor: pointer;
      transition: transform 140ms var(--spring);
    }

    :host-context(.portrait) .action {
      height: 96px;
      font-size: 30px;
      box-shadow: 0 8px 0 var(--btn-edge);
    }

    .action:hover:not(.empty) {
      transform: translateY(-2px);
    }

    .action:active:not(.empty) {
      transform: translateY(2px) scale(0.97);
      box-shadow: 0 1px 0 var(--btn-edge);
    }

    .action.empty {
      background: none;
      box-shadow: inset 0 0 0 2px var(--dots);
      opacity: 0.35;
      cursor: default;
      pointer-events: none;
    }

    /* A win is the jade go button. */
    .kind-ron,
    .kind-tsumo {
      background: var(--go);
      color: var(--go-ink);
      box-shadow: 0 4px 0 var(--go-edge);
    }

    .kind-ron:active,
    .kind-tsumo:active {
      box-shadow: 0 1px 0 var(--go-edge);
    }

    /* Riichi armed: the riichi colour and pressed in, so it is a shape as well as a colour. */
    .kind-riichi.armed {
      background: var(--riichi);
      color: var(--riichi-ink);
      box-shadow: inset 0 3px 0 var(--inset-shade);
      transform: translateY(3px);
    }

    .kind-pass {
      color: var(--muted);
    }

    .count {
      position: absolute;
      inset-block-start: 4px;
      inset-inline-end: 12px;
      font-size: 11px;
      opacity: 0.85;
    }

    .variants {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
      padding: 10px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
    }

    .variant {
      display: flex;
      align-items: center;
      gap: 4px;
      min-height: 44px;
      padding: 4px 12px;
      border: 0;
      border-radius: 999px;
      background: var(--lilac);
      color: var(--plum);
      font: 700 13px/1 var(--font);
      box-shadow: 0 3px 0 var(--btn-edge);
      cursor: pointer;
    }

    .variant-text {
      /* The tiles carry the meaning; the text is for screen readers and narrow layouts. */
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    .variant.cancel {
      color: var(--muted);
    }
  `,
})
export class ActionBarComponent {
  readonly prompt = input<Prompt | null>(null);
  readonly riichiMode = input(false);

  readonly choose = output<ClientAction>();
  readonly toggleRiichiMode = output<boolean>();

  /**
   * Which call's chooser is open. **[S06]** Owned by the screen (UX-02, UX-03): Escape closes it
   * before it passes, and a new prompt closes it, neither of which the bar can see.
   */
  readonly expanded = model<ActionKind | null>(null);
  protected readonly variantLabel = variantLabel;
  protected readonly variantTiles = variantTiles;

  protected readonly slots = computed<ActionSlot[]>(() => actionSlots(this.prompt()));

  protected variantsOf(kind: ActionKind): ClientAction[] {
    return this.slots().find((slot) => slot.kind === kind)?.options ?? [];
  }

  protected asTile(tile: string): TileStr {
    return tile as TileStr;
  }

  protected activate(slot: ActionSlot): void {
    if (slot.kind === 'riichi') {
      this.expanded.set(null);
      this.toggleRiichiMode.emit(!this.riichiMode());
      return;
    }
    if (slot.options.length === 1) {
      this.pick(slot.options[0]!);
      return;
    }
    this.expanded.set(this.expanded() === slot.kind ? null : slot.kind);
  }

  protected pick(action: ClientAction): void {
    this.expanded.set(null);
    this.choose.emit(action);
  }
}
