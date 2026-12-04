import { Location } from '@angular/common';
import { ApplicationInitStatus, provideAppInitializer } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { position } from '@coach/testkit.js';

import { reloadWhenDataReplaced } from '@core/storage/data-replaced';

import { DrillRunStore, RUN_STATE_KEY } from './drill-run';
import type { DrillRunSnapshot } from './drill-run';
import { itemFromProblem } from './drill.service';

/**
 * **[S10 regression review]** The L.8 run store, and the data epoch it reads, against a browser
 * that *refuses* storage access: a sandboxed frame, or Chrome/Firefox with the site's data blocked.
 * There `globalThis.localStorage` and `globalThis.sessionStorage` throw a `SecurityError` on access
 * rather than returning a `Storage`. The rest of the app already guards that exact case
 * (`claude-key.service.ts`: "A sandboxed frame throws on access rather than returning null";
 * `locale.ts`: "Never throws — private browsing has no storage"). As first written, L.8 read the
 * getters through its default factories outside any `try`, and these tests failed; the factories
 * now read through `localStore()` and `sessionStore()` (`core/storage/data-replaced.ts`).
 *
 * Every test here uses the *default* `RUN_STORAGE` / `EPOCH_STORAGE` factories (they are not
 * overridden), so what throws is exactly what would throw in the browser.
 */

/** Make both storage getters throw as a browser with site data blocked does; returns the undo. */
function refuseStorage(): () => void {
  const saved = (['localStorage', 'sessionStorage'] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name] of saved) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new DOMException(
          `Failed to read the '${name}' property from 'Window': Access is denied for this document.`,
          'SecurityError',
        );
      },
    });
  }
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor === undefined) delete (globalThis as Record<string, unknown>)[name];
      else Object.defineProperty(globalThis, name, descriptor);
    }
  };
}

class FakeLocation {
  state: unknown = { navigationId: 3, ɵrouterPageId: 2 };
  getState(): unknown {
    return this.state;
  }
  path(): string {
    return '/drills/play?source=curated&set=starter';
  }
  replaceState(_path: string, _query: string, state: unknown): void {
    this.state = state;
  }
}

const WAITS = itemFromProblem(
  {
    id: 'kept-0:40:1:waits',
    type: 'waits',
    difficulty: 'normal',
    position: position({ hand: '1234m567p234678s', seat: 1, dora: ['3z'] }),
  },
  0,
);
const SESSION = 'source=curated&set=starter';

function snapshot(): DrillRunSnapshot {
  return {
    items: [WAITS],
    total: 1,
    index: 0,
    phase: 'answering',
    answered: [],
    result: null,
    answer: null,
    saved: false,
    saveError: null,
    restNote: null,
    restSettled: true,
    setTitle: null,
  };
}

describe('[regression] L.8 with storage access refused by the browser', () => {
  let location: FakeLocation;
  let undo: (() => void) | null = null;

  function store(): DrillRunStore {
    TestBed.resetTestingModule();
    // No RUN_STORAGE / EPOCH_STORAGE override: the defaults read the globals, as in the app.
    TestBed.configureTestingModule({
      providers: [DrillRunStore, { provide: Location, useValue: location }],
    });
    return TestBed.inject(DrillRunStore);
  }

  beforeEach(() => {
    location = new FakeLocation();
  });

  afterEach(() => {
    undo?.();
    undo = null;
  });

  // Reproduces: drill-run.ts:205 `dataEpoch(this.epochStorage())` evaluates the localStorage getter
  // outside dataEpoch's try, and drill-run.ts:220 `this.storage()` does the same for sessionStorage
  // in save(). start() runs inside DrillSessionComponent.begin(), so the throw turns every fresh
  // drill session into the "That did not work" error page (see drill-session.regression.spec.ts).
  it('start() keeps nothing, and does not throw, when storage access is refused', () => {
    const page = store();
    undo = refuseStorage();
    expect(() => {
      page.start(SESSION, snapshot());
    }).not.toThrow();
  });

  // Reproduces: drill-run.ts:158, the same unguarded epoch read in resume(). It runs before the
  // try in DrillSessionComponent.load() (drill-session.component.ts:659), so on Back or a reload
  // of an entry that names a run the load() promise rejects and the page stays on "Dealing the
  // first problem…" for good.
  it('resume() starts fresh, and does not throw, when the entry names a run and storage is refused', () => {
    location.state = { navigationId: 3, ɵrouterPageId: 2, [RUN_STATE_KEY]: 'a1b2c3d4e5f6' };
    const page = store();
    undo = refuseStorage();
    let resumed: unknown = 'not called';
    expect(() => {
      resumed = page.resume(SESSION);
    }).not.toThrow();
    expect(resumed).toBeNull();
  });

  // Reproduces: drill-run.ts:262 `const storage = this.storage();` outside any try in discard(),
  // reached from *Another session* (runAgain) on a curated set or My mistakes.
  it('discard() does not throw when storage access is refused', () => {
    location.state = { navigationId: 3, ɵrouterPageId: 2, [RUN_STATE_KEY]: 'a1b2c3d4e5f6' };
    const page = store();
    undo = refuseStorage();
    expect(() => {
      page.discard();
    }).not.toThrow();
  });
});

describe('[regression] the data epoch watcher at app start, with storage access refused', () => {
  let undo: (() => void) | null = null;

  afterEach(() => {
    undo?.();
    undo = null;
    TestBed.resetTestingModule();
  });

  // Reproduces: data-replaced.ts:68 `const loadedUnder = dataEpoch(storage());` — the default
  // `storage` is `() => globalThis.localStorage`, called outside dataEpoch's try. app.config.ts:30
  // calls reloadWhenDataReplaced() synchronously inside provideAppInitializer, and Angular does not
  // catch a synchronous initializer throw, so bootstrapApplication() rejects: the whole app is a
  // blank page where S09 booted (S09's reloadWhenDataReplaced never touched storage).
  it('reloadWhenDataReplaced() does not throw, so the app still boots', () => {
    undo = refuseStorage();
    expect(() => {
      reloadWhenDataReplaced(new EventTarget(), () => undefined);
    }).not.toThrow();
  });

  it('an app initializer written as app.config.ts writes it lets the app start', () => {
    undo = refuseStorage();
    TestBed.configureTestingModule({
      providers: [
        provideAppInitializer(() => {
          reloadWhenDataReplaced(globalThis, () => undefined);
        }),
      ],
    });
    // TestBed runs the initializers on first use, as bootstrapApplication does.
    expect(() => TestBed.inject(ApplicationInitStatus)).not.toThrow();
  });
});
