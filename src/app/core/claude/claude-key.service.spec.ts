import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { CLAUDE_KEY_STORAGE, ClaudeKeyService, FORGET_SIGNAL } from './claude-key.service';

/** M5.1, A18, AC-C5: where the key lives, and that *Forget* leaves nothing behind. */

const KEY = 'sk-ant-test-0000000000';

function fresh(): ClaudeKeyService {
  TestBed.resetTestingModule();
  return TestBed.inject(ClaudeKeyService);
}

describe('ClaudeKeyService', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('starts with no key and Remember off', () => {
    const keys = fresh();
    expect(keys.hasKey()).toBe(false);
    expect(keys.key()).toBeNull();
    expect(keys.remember()).toBe(false);
  });

  it('keeps a key in sessionStorage only by default, trimmed', () => {
    const keys = fresh();
    keys.set(`  ${KEY}\n`);
    expect(keys.key()).toBe(KEY);
    expect(keys.hasKey()).toBe(true);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBe(KEY);
    expect(localStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
  });

  it('moves the key to localStorage with Remember, and back without it', () => {
    const keys = fresh();
    keys.set(KEY);
    keys.setRemember(true);
    expect(localStorage.getItem(CLAUDE_KEY_STORAGE)).toBe(KEY);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();

    keys.setRemember(false);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBe(KEY);
    expect(localStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
  });

  it('with Remember on first, a new key goes straight to localStorage', () => {
    const keys = fresh();
    keys.setRemember(true);
    keys.set(KEY);
    expect(localStorage.getItem(CLAUDE_KEY_STORAGE)).toBe(KEY);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
  });

  it('reads a remembered key on a new page, with Remember on', () => {
    localStorage.setItem(CLAUDE_KEY_STORAGE, KEY);
    const keys = fresh();
    expect(keys.key()).toBe(KEY);
    expect(keys.remember()).toBe(true);
  });

  it('reads a tab-only key on reload, with Remember off', () => {
    sessionStorage.setItem(CLAUDE_KEY_STORAGE, KEY);
    const keys = fresh();
    expect(keys.key()).toBe(KEY);
    expect(keys.remember()).toBe(false);
  });

  it('Forget clears both stores and turns Remember off (AC-C5)', () => {
    const keys = fresh();
    keys.setRemember(true);
    keys.set(KEY);
    sessionStorage.setItem(CLAUDE_KEY_STORAGE, 'stale');
    keys.forget();
    expect(keys.hasKey()).toBe(false);
    expect(keys.remember()).toBe(false);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
    expect(localStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
    expect(fresh().hasKey()).toBe(false);
  });

  it('treats a blank key as Forget', () => {
    const keys = fresh();
    keys.set(KEY);
    keys.set('   ');
    expect(keys.hasKey()).toBe(false);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
  });

  // S07 review C8. A browser fires `storage` only in the *other* tabs, so each test plays the other
  // tab by dispatching the event this one would hear.
  it('Forget leaves nothing in localStorage, the signal included', () => {
    const keys = fresh();
    keys.set(KEY);
    keys.forget();
    expect(localStorage.length).toBe(0);
  });

  it('Forget in another tab drops this tab’s key, whichever store it was in', () => {
    const keys = fresh();
    keys.set(KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: FORGET_SIGNAL, newValue: '1' }));
    expect(keys.hasKey()).toBe(false);
    expect(sessionStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
  });

  it('a remembered key removed by another tab is dropped here, so Remember cannot write it back', () => {
    const keys = fresh();
    keys.setRemember(true);
    keys.set(KEY);
    localStorage.removeItem(CLAUDE_KEY_STORAGE);
    window.dispatchEvent(
      new StorageEvent('storage', { key: CLAUDE_KEY_STORAGE, oldValue: KEY, newValue: null }),
    );
    expect(keys.hasKey()).toBe(false);
    keys.setRemember(true);
    expect(localStorage.getItem(CLAUDE_KEY_STORAGE)).toBeNull();
  });

  it('a tab-only key is not dropped when another tab clears a remembered one', () => {
    const keys = fresh();
    keys.set(KEY);
    window.dispatchEvent(
      new StorageEvent('storage', { key: CLAUDE_KEY_STORAGE, oldValue: 'other', newValue: null }),
    );
    expect(keys.key()).toBe(KEY);
  });
});
