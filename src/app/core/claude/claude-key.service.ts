import { Injectable, computed, signal } from '@angular/core';

/** Where the key is kept: `sessionStorage` by default, `localStorage` with *Remember*. */
export const CLAUDE_KEY_STORAGE = 'mj.claude.key';
/** Set and removed at once by *Forget key*: the `storage` event other tabs hear. Never holds a key. */
export const FORGET_SIGNAL = 'mj.claude.forget';

function storage(kind: 'session' | 'local'): Storage | null {
  try {
    return (kind === 'session' ? globalThis.sessionStorage : globalThis.localStorage) ?? null;
  } catch {
    // A sandboxed frame throws on access rather than returning null.
    return null;
  }
}

function readFrom(kind: 'session' | 'local'): string | null {
  try {
    const value = storage(kind)?.getItem(CLAUDE_KEY_STORAGE);
    return value === undefined || value === null || value === '' ? null : value;
  } catch {
    return null;
  }
}

/** Whether the write took. */
function writeTo(kind: 'session' | 'local', key: string | null): boolean {
  const store = storage(kind);
  if (store === null) return false;
  try {
    if (key === null) store.removeItem(CLAUDE_KEY_STORAGE);
    else store.setItem(CLAUDE_KEY_STORAGE, key);
    return true;
  } catch {
    // Private browsing with storage off, or a full quota: the key holds for this page and no longer.
    return false;
  }
}

/**
 * The learner's own Claude key (`SPEC.md` A18, §8.1; AC-C5).
 *
 * - **This tab only, by default**: the key is in `sessionStorage`, gone when the tab closes.
 * - **Remember on this device** (off by default) keeps it in `localStorage` instead, and only there.
 * - **Forget key** clears both.
 *
 * The key is never part of `Settings` (which an export carries, M6.2) and never in IndexedDB, so
 * nothing that is exported, logged or put in a URL can hold it. Only {@link ClaudeCoachService}
 * reads it, to build the client that sends it to `https://api.anthropic.com` and nowhere else.
 */
@Injectable({ providedIn: 'root' })
export class ClaudeKeyService {
  private readonly _key = signal<string | null>(readFrom('session') ?? readFrom('local'));
  private readonly _remember = signal(readFrom('local') !== null);

  /** Whether a key is set. With none, no Claude button is shown anywhere (§8.1: no nagging). */
  readonly hasKey = computed(() => this._key() !== null);
  /** Whether the key is (or, once entered, will be) kept on this device. */
  readonly remember = this._remember.asReadonly();

  constructor() {
    // A root service: it lives as long as the page, so the listener does too.
    globalThis.addEventListener?.('storage', (event: StorageEvent) => this.onStorage(event));
  }

  /** The key itself. For the client only: never render, log or store it anywhere else. */
  key(): string | null {
    return this._key();
  }

  /** Keep `key` in this tab, or on this device with *Remember*. Blank input clears it. */
  set(key: string): void {
    const trimmed = key.trim();
    if (trimmed === '') {
      this.forget();
      return;
    }
    const remember = this._remember();
    // Remembering it failed: keep it in this tab instead, and say so by turning Remember off.
    if (!this.store(trimmed, remember) && remember && this.store(trimmed, false)) {
      this._remember.set(false);
    }
    this._key.set(trimmed);
  }

  /**
   * Turn *Remember on this device* on or off, moving a key already set to match. If the key cannot
   * be moved, it stays where it is and so does the switch (S07 review R8).
   */
  setRemember(remember: boolean): void {
    const key = this._key();
    if (key !== null && !this.store(key, remember)) return;
    this._remember.set(remember);
  }

  /**
   * Clear the key from both stores, here and in every other tab of this app: they hear it through
   * a `storage` event (S07 review C8). *Remember* goes back to its default, off.
   */
  forget(): void {
    writeTo('local', null);
    this.forgetHere();
    // Written and removed at once: the write is the event other tabs hear, and nothing stays.
    const local = storage('local');
    try {
      local?.setItem(FORGET_SIGNAL, String(Date.now()));
      local?.removeItem(FORGET_SIGNAL);
    } catch {
      // Storage off: there are no other tabs holding a stored key to tell.
    }
  }

  /** This tab only: its own copy and its memory. */
  private forgetHere(): void {
    writeTo('session', null);
    this._key.set(null);
    this._remember.set(false);
  }

  /**
   * Another tab forgot the key, or removed the remembered one this tab was using: drop it here too,
   * so this tab neither keeps sending it nor writes it back with *Remember*.
   */
  private onStorage(event: StorageEvent): void {
    if (event.key === FORGET_SIGNAL && event.newValue !== null) {
      this.forgetHere();
    } else if (event.key === CLAUDE_KEY_STORAGE && event.newValue === null && this._remember()) {
      this.forgetHere();
    }
  }

  /**
   * In exactly one store: a key that is not remembered must not linger in `localStorage`. The old
   * copy goes only once the new one is written, so a refused write never leaves the key nowhere.
   */
  private store(key: string, remember: boolean): boolean {
    if (!writeTo(remember ? 'local' : 'session', key)) return false;
    writeTo(remember ? 'session' : 'local', null);
    return true;
  }
}
