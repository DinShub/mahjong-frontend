import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CLAUDE_KEY_STORAGE, ClaudeKeyService } from './claude-key.service';

/**
 * S07 regression review (docs/review/S07/regression.md): the key service when storage refuses a
 * write — Safari's private mode and a full quota both throw from `setItem`.
 */

const KEY = 'sk-ant-review-0000000000';

function fresh(): ClaudeKeyService {
  TestBed.resetTestingModule();
  return TestBed.inject(ClaudeKeyService);
}

/** `localStorage.setItem` throws as a full or private-mode store does; sessionStorage works. */
function localStorageRefusesWrites(): void {
  const original = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    if (this === globalThis.localStorage) {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    original.call(this, key, value);
  });
}

describe('ClaudeKeyService, S07 regression review', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('R8: turning Remember on when localStorage refuses the write does not throw away the tab copy of the key', () => {
    const keys = fresh();
    keys.set(KEY);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBe(KEY);

    localStorageRefusesWrites();
    keys.setRemember(true);

    // store(): writes localStorage (throws, swallowed), then removes the sessionStorage copy anyway.
    // The key now lives nowhere but this page's memory, while Settings says "remembered on this
    // device"; a reload of the same tab comes back with no key.
    expect(
      sessionStorage.getItem(CLAUDE_KEY_STORAGE) ?? localStorage.getItem(CLAUDE_KEY_STORAGE),
    ).toBe(KEY);
    expect(fresh().key()).toBe(KEY);
  });

  it('guard: with storage that throws on every access (a sandboxed frame), a key still works for the page', () => {
    const session = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const local = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const deny = {
      configurable: true,
      get(): never {
        throw new DOMException('denied', 'SecurityError');
      },
    };
    Object.defineProperty(globalThis, 'sessionStorage', deny);
    Object.defineProperty(globalThis, 'localStorage', deny);
    try {
      const keys = fresh();
      expect(keys.key()).toBeNull();
      keys.set(KEY);
      expect(keys.key()).toBe(KEY);
      keys.setRemember(true);
      keys.forget();
      expect(keys.hasKey()).toBe(false);
    } finally {
      if (session) Object.defineProperty(globalThis, 'sessionStorage', session);
      if (local) Object.defineProperty(globalThis, 'localStorage', local);
    }
  });
});
