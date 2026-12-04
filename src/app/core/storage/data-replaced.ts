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
 */

/** The `localStorage` key whose write means "reload". Never left behind: removed at once. */
export const DATA_REPLACED_KEY = 'mj.data.replaced';

/** Tell every other tab of this app to reload. Storage that cannot be written is no reason to fail. */
export function announceDataReplaced(storage: Storage | undefined, now: number): void {
  try {
    storage?.setItem(DATA_REPLACED_KEY, String(now));
    storage?.removeItem(DATA_REPLACED_KEY);
  } catch {
    // Private mode or full storage: the other tabs catch up on their next reload.
  }
}

/** Whether a `storage` event is another tab's announcement (its write, not its removal). */
export function isDataReplaced(event: Pick<StorageEvent, 'key' | 'newValue'>): boolean {
  return event.key === DATA_REPLACED_KEY && event.newValue !== null;
}

/** Reload this tab whenever another tab announces a replacement. For the app's initializer. */
export function reloadWhenDataReplaced(target: EventTarget | undefined, reload: () => void): void {
  target?.addEventListener('storage', (event) => {
    if (isDataReplaced(event as StorageEvent)) reload();
  });
}
