import { describe, expect, it, vi } from 'vitest';

import {
  DATA_EPOCH_KEY,
  DATA_REPLACED_KEY,
  TAB_PLACES_EPOCH_KEY,
  TAB_RUN_INDEX_KEY,
  TAB_RUN_KEY_PREFIX,
  announceDataReplaced,
  dataEpoch,
  forgetTabPlaces,
  keepTabPlacesUnder,
  localStore,
  sessionStore,
  isDataReplaced,
  reloadWhenDataReplaced,
} from './data-replaced';

/** A whole `Storage` over a map. */
function mapStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (key: string) => map.delete(key),
    setItem: (key: string, value: string) => map.set(key, value),
  } as Storage;
}

/**
 * **[S08 review; `SPEC.md` A30]** After an import or a reset, the app's other open tabs reload, so
 * none goes on showing — or writes back — what is no longer stored. The real two-tab run is
 * `e2e/data.spec.ts`; this holds the signal's own rules. **[S10, L.8]** Import and Reset also
 * clear every tab's kept drill places.
 */
describe('the "data replaced" signal between tabs', () => {
  it('is written and removed at once; only the epoch is left in storage', () => {
    const writes: [string, string | null][] = [];
    const storage = {
      setItem: (key: string, value: string) => writes.push([key, value]),
      removeItem: (key: string) => writes.push([key, null]),
    } as unknown as Storage;
    announceDataReplaced(storage, 1234);
    expect(writes).toEqual([
      [DATA_EPOCH_KEY, '1234'],
      [DATA_REPLACED_KEY, '1234'],
      [DATA_REPLACED_KEY, null],
    ]);
  });

  it('[L.8] the epoch moves on with each replacement and stays to be read', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    } as unknown as Storage;
    expect(dataEpoch(storage)).toBeNull();
    announceDataReplaced(storage, 1);
    expect(dataEpoch(storage)).toBe('1');
    announceDataReplaced(storage, 2);
    expect(dataEpoch(storage)).toBe('2');
    expect(store.has(DATA_REPLACED_KEY)).toBe(false);
    expect(dataEpoch(undefined)).toBeNull();
    const refusing = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    } as unknown as Storage;
    expect(dataEpoch(refusing)).toBeNull();
  });

  it('storage that refuses the write is no reason to fail the import', () => {
    const storage = {
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      removeItem: () => undefined,
    } as unknown as Storage;
    expect(() => announceDataReplaced(storage, 1)).not.toThrow();
    expect(() => announceDataReplaced(undefined, 1)).not.toThrow();
  });

  it('reloads on the write, not on the removal or on any other key', () => {
    expect(isDataReplaced({ key: DATA_REPLACED_KEY, newValue: '1' })).toBe(true);
    expect(isDataReplaced({ key: DATA_REPLACED_KEY, newValue: null })).toBe(false);
    expect(isDataReplaced({ key: 'mj.settings.v1', newValue: '{}' })).toBe(false);
    // `localStorage.clear()` in another tab: key null. Not this signal.
    expect(isDataReplaced({ key: null, newValue: null })).toBe(false);
  });

  it('a listening tab reloads once per announcement', () => {
    const target = new EventTarget();
    const reload = vi.fn();
    reloadWhenDataReplaced(target, reload);
    const storage = (key: string, newValue: string | null) =>
      Object.assign(new Event('storage'), { key, newValue });
    target.dispatchEvent(storage(DATA_REPLACED_KEY, '1'));
    target.dispatchEvent(storage(DATA_REPLACED_KEY, null));
    target.dispatchEvent(storage('mj.claude.forget', '1'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('[L.8] Import and Reset delete this tab’s kept drill places, and nothing else of the tab’s', () => {
    const session = mapStorage();
    session.setItem(`${TAB_RUN_KEY_PREFIX}abc`, '{}');
    session.setItem(TAB_RUN_INDEX_KEY, '["abc"]');
    session.setItem('mj.claude.key', 'sk-ant-kept');
    announceDataReplaced(mapStorage(), 42, session);
    expect(session.getItem(`${TAB_RUN_KEY_PREFIX}abc`)).toBeNull();
    expect(session.getItem(TAB_RUN_INDEX_KEY)).toBeNull();
    expect(session.getItem(TAB_PLACES_EPOCH_KEY)).toBe('42');
    expect(session.getItem('mj.claude.key')).toBe('sk-ant-kept');
  });

  it('[L.8] another tab’s Import or Reset deletes this tab’s places before it reloads', () => {
    const session = mapStorage();
    const target = new EventTarget();
    const reload = vi.fn(() => {
      expect(session.getItem(`${TAB_RUN_KEY_PREFIX}abc`)).toBeNull();
    });
    reloadWhenDataReplaced(target, reload, mapStorage, () => session);
    session.setItem(`${TAB_RUN_KEY_PREFIX}abc`, '{}');
    target.dispatchEvent(Object.assign(new Event('storage'), { key: 'other', newValue: '1' }));
    expect(session.getItem(`${TAB_RUN_KEY_PREFIX}abc`)).toBe('{}');
    target.dispatchEvent(
      Object.assign(new Event('storage'), { key: DATA_REPLACED_KEY, newValue: '1' }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('[L.8] at start, a tab’s places kept under another epoch go; under this one they stay', () => {
    const local = mapStorage();
    const session = mapStorage();
    // A tab that slept through an Import: its places were kept under no epoch.
    reloadWhenDataReplaced(
      new EventTarget(),
      vi.fn(),
      () => local,
      () => session,
    );
    session.setItem(`${TAB_RUN_KEY_PREFIX}old`, '{}');
    local.setItem(DATA_EPOCH_KEY, '9');
    reloadWhenDataReplaced(
      new EventTarget(),
      vi.fn(),
      () => local,
      () => session,
    );
    expect(session.getItem(`${TAB_RUN_KEY_PREFIX}old`)).toBeNull();
    expect(session.getItem(TAB_PLACES_EPOCH_KEY)).toBe('9');
    // The next start, same epoch: what was kept since stays.
    session.setItem(`${TAB_RUN_KEY_PREFIX}new`, '{}');
    reloadWhenDataReplaced(
      new EventTarget(),
      vi.fn(),
      () => local,
      () => session,
    );
    expect(session.getItem(`${TAB_RUN_KEY_PREFIX}new`)).toBe('{}');
    keepTabPlacesUnder(session, '9');
    expect(session.getItem(`${TAB_RUN_KEY_PREFIX}new`)).toBe('{}');
    forgetTabPlaces(session);
    expect(session.length).toBe(0);
  });

  it('[L.8] storage the browser refuses is read as none, never thrown', () => {
    const refused = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    try {
      expect(localStore()).toBeUndefined();
      expect(sessionStore()).toBeDefined();
      expect(() => {
        reloadWhenDataReplaced(new EventTarget(), vi.fn());
      }).not.toThrow();
    } finally {
      if (refused !== undefined) Object.defineProperty(globalThis, 'localStorage', refused);
    }
  });

  it('[L.8] a page back from the back-forward cache reloads only if the data was replaced meanwhile', () => {
    const store = new Map<string, string>();
    const local = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    } as unknown as Storage;
    const target = new EventTarget();
    const reload = vi.fn();
    reloadWhenDataReplaced(target, reload, () => local);
    const pageshow = (persisted: boolean) => Object.assign(new Event('pageshow'), { persisted });

    // An ordinary load, and a cached page with nothing replaced: no reload.
    target.dispatchEvent(pageshow(false));
    target.dispatchEvent(pageshow(true));
    expect(reload).not.toHaveBeenCalled();

    // Another document of this tab reset everything; Back brings the cached page.
    announceDataReplaced(local, 7);
    target.dispatchEvent(pageshow(false));
    expect(reload).not.toHaveBeenCalled();
    target.dispatchEvent(pageshow(true));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
