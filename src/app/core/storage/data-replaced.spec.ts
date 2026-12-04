import { describe, expect, it, vi } from 'vitest';

import {
  DATA_REPLACED_KEY,
  announceDataReplaced,
  isDataReplaced,
  reloadWhenDataReplaced,
} from './data-replaced';

/**
 * **[S08 review; `SPEC.md` A30]** After an import or a reset, the app's other open tabs reload, so
 * none goes on showing — or writes back — what is no longer stored. The real two-tab run is
 * `e2e/data.spec.ts`; this holds the signal's own rules.
 */
describe('the "data replaced" signal between tabs', () => {
  it('is written and removed at once: nothing is left in storage', () => {
    const writes: [string, string | null][] = [];
    const storage = {
      setItem: (key: string, value: string) => writes.push([key, value]),
      removeItem: (key: string) => writes.push([key, null]),
    } as unknown as Storage;
    announceDataReplaced(storage, 1234);
    expect(writes).toEqual([
      [DATA_REPLACED_KEY, '1234'],
      [DATA_REPLACED_KEY, null],
    ]);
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
});
