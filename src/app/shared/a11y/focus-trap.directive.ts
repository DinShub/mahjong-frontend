import { DOCUMENT } from '@angular/common';
import { Directive, ElementRef, afterNextRender, inject } from '@angular/core';
import type { OnDestroy } from '@angular/core';

/** What Tab can land on. Disabled and hidden controls are filtered out after the query. */
const FOCUSABLE = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  '[tabindex]',
  '[contenteditable="true"]',
].join(',');

/**
 * Keep focus inside an overlay while it is open, and give it back when it closes (A11Y-07,
 * `SPEC.md` §9: "a focus trap on every overlay").
 *
 * One directive for every dialog, so they cannot drift apart again:
 *
 * - **Opening** remembers what had focus (the trigger) and moves focus in: to the element marked
 *   `data-autofocus`, else the first control.
 * - **Tab and Shift+Tab** cycle within the overlay; focus cannot walk out onto the board behind a
 *   modal the screen says is in the way (`aria-modal`).
 * - **Closing** (the overlay leaves the DOM) puts focus back on the trigger, if it is still there.
 *
 * Tab is heard on the document, not on the overlay: once focus has got outside — a click on the
 * board behind the scrim — a browser sends the Tab to *that* element, and a listener on the
 * overlay would never hear it (S06 review, R3). With overlays stacked, the newest one traps.
 *
 * Put it on the element that *is* the dialog — or on a component host with `hostDirectives`.
 */
@Directive({
  selector: '[mjFocusTrap]',
  host: { '(document:keydown)': 'onKeydown($event)' },
})
export class FocusTrapDirective implements OnDestroy {
  /** Open traps, oldest first: only the last one handles Tab. */
  private static readonly open: FocusTrapDirective[] = [];

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly trigger: HTMLElement | null;

  constructor() {
    const active = this.document.activeElement;
    this.trigger = active instanceof HTMLElement && active !== this.document.body ? active : null;
    FocusTrapDirective.open.push(this);
    afterNextRender(() => {
      const root = this.host.nativeElement;
      if (root.contains(this.document.activeElement)) return;
      const target =
        root.querySelector<HTMLElement>('[data-autofocus]') ?? this.focusables()[0] ?? null;
      if (target !== null) {
        target.focus();
      } else {
        // Nothing to focus inside: hold focus on the dialog itself, so Tab still starts in it.
        if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
        root.focus();
      }
    });
  }

  ngOnDestroy(): void {
    const open = FocusTrapDirective.open;
    const index = open.indexOf(this);
    if (index >= 0) open.splice(index, 1);
    const trigger = this.trigger;
    if (trigger === null || !trigger.isConnected) return;
    // After the overlay has gone: focusing now would be undone by the element being removed.
    queueMicrotask(() => {
      if (trigger.isConnected) trigger.focus();
    });
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || FocusTrapDirective.open.at(-1) !== this) return;
    const items = this.focusables();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items.at(-1)!;
    const active = this.document.activeElement;
    const inside = active instanceof HTMLElement && this.host.nativeElement.contains(active);
    if (event.shiftKey && (active === first || !inside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !inside)) {
      event.preventDefault();
      first.focus();
    }
  }

  private focusables(): HTMLElement[] {
    return [...this.host.nativeElement.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) =>
        element.tabIndex >= 0 &&
        !(element as HTMLButtonElement).disabled &&
        element.closest('[hidden], [aria-hidden="true"], [inert]') === null,
    );
  }
}
