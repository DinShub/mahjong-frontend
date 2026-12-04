import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { FocusTrapDirective } from './focus-trap.directive';

/**
 * The one focus trap (A11Y-07): focus moves in when an overlay opens, Tab cannot walk out of it,
 * and focus goes back to what opened it when it closes.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  template: `
    <button type="button" data-testid="trigger">Open</button>
    <button type="button" data-testid="behind">Behind</button>
    @if (open()) {
      <div mjFocusTrap role="dialog" aria-modal="true" data-testid="dialog">
        <button type="button" data-testid="first">First</button>
        <button type="button" disabled>Disabled</button>
        <span hidden><button type="button">Hidden</button></span>
        <button type="button" tabindex="-1">Not in the tab order</button>
        <button type="button" [attr.data-autofocus]="autofocus() ? '' : null" data-testid="middle">
          Middle
        </button>
        <button type="button" data-testid="last">Last</button>
      </div>
    }
    @if (empty()) {
      <div mjFocusTrap data-testid="empty"><p>Nothing to press.</p></div>
    }
  `,
})
class HostComponent {
  readonly open = signal(false);
  readonly empty = signal(false);
  readonly autofocus = signal(false);
}

function el(fixture: { nativeElement: HTMLElement }, id: string): HTMLElement {
  return fixture.nativeElement.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
}

function tab(target: HTMLElement, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe('FocusTrapDirective (A11Y-07)', () => {
  function setup() {
    const fixture = TestBed.createComponent(HostComponent);
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('moves focus to the first control when it opens', async () => {
    const fixture = setup();
    el(fixture, 'trigger').focus();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el(fixture, 'first'));
  });

  it('prefers the control marked data-autofocus', async () => {
    const fixture = setup();
    fixture.componentInstance.autofocus.set(true);
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el(fixture, 'middle'));
  });

  it('cycles Tab and Shift+Tab inside, past disabled, hidden and untabbable controls', async () => {
    const fixture = setup();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    el(fixture, 'last').focus();
    const forward = tab(el(fixture, 'last'));
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el(fixture, 'first'));

    const back = tab(el(fixture, 'first'), true);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el(fixture, 'last'));

    // In the middle, Tab is the browser's own: nothing to correct.
    el(fixture, 'first').focus();
    expect(tab(el(fixture, 'first')).defaultPrevented).toBe(false);
  });

  it('pulls focus back in when it has got outside', async () => {
    const fixture = setup();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    el(fixture, 'behind').focus();
    tab(el(fixture, 'dialog'));
    expect(document.activeElement).toBe(el(fixture, 'first'));
  });

  it('gives focus back to the trigger when it closes', async () => {
    const fixture = setup();
    el(fixture, 'trigger').focus();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el(fixture, 'first'));

    fixture.componentInstance.open.set(false);
    fixture.detectChanges();
    await Promise.resolve();
    expect(document.activeElement).toBe(el(fixture, 'trigger'));
  });

  it('holds focus on an overlay with nothing to press, and swallows Tab', async () => {
    const fixture = setup();
    fixture.componentInstance.empty.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = el(fixture, 'empty');
    expect(document.activeElement).toBe(root);
    expect(root.getAttribute('tabindex')).toBe('-1');
    expect(tab(root).defaultPrevented).toBe(true);
  });
});
