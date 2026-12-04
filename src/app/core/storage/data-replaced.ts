/**
 * **[S08, `SPEC.md` A30]** Telling the app's other open tabs that Import or Reset replaced
 * everything.
 *
 * Each tab holds the settings, the study plan and (on the game screen) a game in memory. After an
 * import or reset in one tab, another tab would go on showing — and writing back — what is no
 * longer there: a game the reset deleted, settings the import replaced. So the tab that replaced
 * the data writes this key to `localStorage` and removes it at once; every *other* tab of the same
 * origin gets a `storage` event for the write and reloads, starting again from what is stored. The
 * tab that wrote it gets no event (the platform sends `storage` events to other documents only).
 *
 * **[S10, L.8, A34]** A tab also keeps its drill sessions' places in `sessionStorage`
 * (`features/drills/drill-run.ts`): positions, cards and answers. Import and Reset clear them, in
 * every tab, so nothing of the replaced data stays behind.
 */

/** The `localStorage` key whose write means "reload". Never left behind: removed at once. */
export const DATA_REPLACED_KEY = 'mj.data.replaced';

/**
 * **[S10, L.8, A34]** When the data was last replaced, kept (unlike the announcement). A tab's
 * drill session keeps its place with the epoch it began under, and is not resumed under another:
 * its cards and answers are from data an Import or a Reset has replaced. A tab that missed the
 * announcement (frozen, or discarded by the browser) still sees the epoch.
 */
export const DATA_EPOCH_KEY = 'mj.data.epoch';

/**
 * **[S10, L.8]** Where a tab keeps its drill sessions' places, in its `sessionStorage`: one run
 * per key under {@link TAB_RUN_KEY_PREFIX}, the index of them, and the epoch they were kept under.
 * All three start with {@link TAB_PLACES_PREFIX}, so clearing them is one sweep.
 */
export const TAB_PLACES_PREFIX = 'mj.drill-run';
export const TAB_RUN_KEY_PREFIX = `${TAB_PLACES_PREFIX}.`;
export const TAB_RUN_INDEX_KEY = `${TAB_PLACES_PREFIX}s`;
export const TAB_PLACES_EPOCH_KEY = `${TAB_PLACES_PREFIX}s.epoch`;

/**
 * `localStorage`, or `undefined` where the browser refuses it. A sandboxed frame, or a browser
 * with this site's data blocked, throws on reading the property itself, not on a call.
 */
export function localStore(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** `sessionStorage`, or `undefined` where the browser refuses it (as {@link localStore}). */
export function sessionStore(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * Tell every other tab of this app to reload, move the epoch on, and clear this tab's kept drill
 * places. Storage that cannot be written is no reason to fail.
 */
export function announceDataReplaced(
  storage: Storage | undefined,
  now: number,
  session: Storage | undefined = sessionStore(),
): void {
  try {
    storage?.setItem(DATA_EPOCH_KEY, String(now));
  } catch {
    // As below.
  }
  keepTabPlacesUnder(session, String(now));
  try {
    storage?.setItem(DATA_REPLACED_KEY, String(now));
    storage?.removeItem(DATA_REPLACED_KEY);
  } catch {
    // Private mode or full storage: the other tabs catch up on their next reload.
  }
}

/** The epoch the data is in now: `null` until the first Import or Reset, or with no storage. */
export function dataEpoch(storage: Storage | undefined): string | null {
  try {
    return storage?.getItem(DATA_EPOCH_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Delete every drill place this tab keeps. */
export function forgetTabPlaces(session: Storage | undefined): void {
  if (session === undefined) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < session.length; i++) {
      const key = session.key(i);
      if (key?.startsWith(TAB_PLACES_PREFIX) === true) keys.push(key);
    }
    for (const key of keys) session.removeItem(key);
  } catch {
    // Nothing more can be done; a run kept under an old epoch is still never resumed.
  }
}

/**
 * Keep this tab's drill places only if they were kept under `epoch`; otherwise delete them all
 * and mark the tab as keeping places under `epoch` from now on.
 */
export function keepTabPlacesUnder(session: Storage | undefined, epoch: string | null): void {
  if (session === undefined) return;
  const marker = epoch ?? '';
  try {
    if (session.getItem(TAB_PLACES_EPOCH_KEY) === marker) return;
  } catch {
    return;
  }
  forgetTabPlaces(session);
  try {
    session.setItem(TAB_PLACES_EPOCH_KEY, marker);
  } catch {
    // The places are gone; without the marker the next start sweeps again, which is harmless.
  }
}

/** Whether a `storage` event is another tab's announcement (its write, not its removal). */
export function isDataReplaced(event: Pick<StorageEvent, 'key' | 'newValue'>): boolean {
  return event.key === DATA_REPLACED_KEY && event.newValue !== null;
}

/**
 * Reload this tab whenever another tab announces a replacement, clearing its kept drill places
 * first. For the app's initializer.
 *
 * **[S10, L.8]** At start, a tab's drill places kept under another epoch are deleted (a tab that
 * slept through an Import or a Reset). And a page the browser brings back from its back-forward
 * cache (Back after a full page load elsewhere) reloads if the data was replaced meanwhile: it was
 * frozen, so it heard no announcement, and it holds the old data in memory as any other tab would.
 */
export function reloadWhenDataReplaced(
  target: EventTarget | undefined,
  reload: () => void,
  storage: () => Storage | undefined = localStore,
  session: () => Storage | undefined = sessionStore,
): void {
  const loadedUnder = dataEpoch(storage());
  keepTabPlacesUnder(session(), loadedUnder);
  target?.addEventListener('storage', (event) => {
    if (!isDataReplaced(event as StorageEvent)) return;
    forgetTabPlaces(session());
    reload();
  });
  target?.addEventListener('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted && dataEpoch(storage()) !== loadedUnder) reload();
  });
}
