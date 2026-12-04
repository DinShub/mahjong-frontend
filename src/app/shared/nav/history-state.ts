import type { Location } from '@angular/common';

/**
 * **[S10, L.8, `SPEC.md` A34]** A value kept in the current history entry's state.
 *
 * A history entry's state is what makes *Back* different from a fresh visit: the browser keeps it
 * with the entry, gives it back on Back, Forward and reload, and a new visit (a link, Home, a
 * typed address) is a new entry without it. Angular's router keeps any key it does not own: on
 * Back and on a reload it copies the entry's other keys into the navigation's `state` and writes
 * them back with its own (`navigateToSyncWithBrowser`, `setBrowserUrl`).
 *
 * The value is written with `Location.replaceState`, which changes the entry in place: no
 * navigation, no new entry, nothing the router reacts to. The router's own keys (`navigationId`,
 * `ɵrouterPageId`) are kept, so its Back handling is unchanged.
 */

/** The current entry's value under `key`, or `undefined`. */
export function readHistoryState(location: Location, key: string): unknown {
  const state: unknown = location.getState();
  if (state === null || typeof state !== 'object') return undefined;
  return (state as Record<string, unknown>)[key];
}

/** Put `value` under `key` in the current entry, or take the key out with `undefined`. */
export function writeHistoryState(location: Location, key: string, value: unknown): void {
  const state: unknown = location.getState();
  const next: Record<string, unknown> =
    state !== null && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
  if (value === undefined) delete next[key];
  else next[key] = value;
  location.replaceState(location.path(true), '', next);
}
