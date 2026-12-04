import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { FocusTrapDirective } from './focus-trap.directive';

/**
 * S06 regression review — `FocusTrapDirective` (A11Y-07) once focus has got outside the overlay.
 *
 * A browser dispatches `keydown` on the focused element. The existing spec ("pulls focus back in
 * when it has got outside") focuses a control *behind* the dialog and then dispatches Tab on the
 * *dialog* — an event a browser never produces — so the directive's `!inside` branch looks covered.
 * The listener is on the overlay's host, so with focus outside it never hears the Tab at all.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  template: `
    <button type="button" data-testid="behind">Behind (the board)</button>
    @if (open()) {
      <div mjFocusTrap role="dialog" aria-modal="true" data-testid="dialog">
        <button type="button" data-testid="first">Keep it</button>
        <button type="button" data-testid="last">Delete</button>
      </div>
    }
  `,
})
class HostComponent {
  readonly open = signal(false);
}

function el(fixture: { nativeElement: HTMLElement }, id: string): HTMLElement {
  return fixture.nativeElement.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
}

/** Tab as a browser sends it: to whatever has focus. */
function tabFromFocus(shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

describe('FocusTrapDirective (review)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('pulls focus back in on Tab when focus is on a control behind the open dialog', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el(fixture, 'first'));

    // A click on the board behind the scrim (or a screen reader's virtual cursor) moves focus out.
    el(fixture, 'behind').focus();
    const event = tabFromFocus();

    // The directive's own `!inside` branch says what should happen: focus goes to the first control.
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el(fixture, 'first'));
  });
});
