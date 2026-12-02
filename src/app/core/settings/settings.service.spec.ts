import { TestBed } from '@angular/core/testing';

import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  STORAGE_KEY,
  SettingsService,
  migrateSettings,
} from './settings.service';

/**
 * The settings schema bumps (M0.18 and D.2, AC-S3).
 *
 * `PRE_PIVOT` is the object the multiplayer client wrote, field for field, as of the
 * `v1-multiplayer-final` tag: every value differs from today's default, so a value that was
 * silently reset would show up here as the default. Its `theme` is the one field that does not
 * survive: dark Mochi is the only look (`SPEC.md` A21), and a stored theme is dropped.
 */
const PRE_PIVOT = {
  theme: 'dark',
  tileSet: 'high-contrast',
  suitColour: true,
  discardMode: 'one-click',
  tileNaming: 'japanese',
  yakuNaming: 'kanji',
  highlightDora: false,
  autoSortHand: false,
  reduceMotion: true,
  locale: 'ja',
  // From before the voice channel: no `voice` key at all.
  sound: { sfx: 0.25 },
};

/** What schema 2 (S02 to S04) stored: the pivot's fields, and still a theme. */
const SCHEMA_2 = {
  ...PRE_PIVOT,
  sound: { sfx: 0.25, voice: 0.5 },
  schemaVersion: 2,
  fastBots: true,
  botLevel: 'hard',
  coachMode: 'flag-live',
};

/** Every value of `stored` except `theme`, which A21 removes. */
function withoutTheme(stored: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...stored };
  delete rest['theme'];
  return rest;
}

describe('migrateSettings', () => {
  it('keeps every value stored before the pivot, and adds the new fields with defaults', () => {
    const migrated = migrateSettings(PRE_PIVOT);
    expect(migrated).toEqual({
      ...withoutTheme(PRE_PIVOT),
      sound: { sfx: 0.25, voice: 0 },
      schemaVersion: SETTINGS_VERSION,
      fastBots: false,
      botLevel: 'normal',
      coachMode: 'silent',
    });
  });

  it('loads a stored classic-green or dark theme without error, and drops it (D.2, AC-S3)', () => {
    for (const theme of ['classic-green', 'dark']) {
      const stored = { ...SCHEMA_2, theme };
      const migrated = migrateSettings(stored) as unknown as Record<string, unknown>;
      expect(migrated).not.toHaveProperty('theme');
      expect(migrated).toEqual({ ...withoutTheme(stored), schemaVersion: SETTINGS_VERSION });
    }
  });

  it('has no theme in the current schema at all', () => {
    expect(SETTINGS_VERSION).toBe(3);
    expect(DEFAULT_SETTINGS).not.toHaveProperty('theme');
  });

  it('leaves a current object exactly as it is', () => {
    const current = { ...DEFAULT_SETTINGS, fastBots: true, botLevel: 'hard' as const };
    expect(migrateSettings(current)).toEqual(current);
  });

  it('drops a value of the wrong type for its default, and keeps the rest', () => {
    const migrated = migrateSettings({ ...PRE_PIVOT, autoSortHand: 'yes', theme: 3 });
    expect(migrated.autoSortHand).toBe(DEFAULT_SETTINGS.autoSortHand);
    expect(migrated).not.toHaveProperty('theme');
    expect(migrated.tileSet).toBe('high-contrast');
  });

  it('keeps an explicit "follow the system" for reduced motion', () => {
    expect(migrateSettings({ reduceMotion: null }).reduceMotion).toBeNull();
    expect(migrateSettings({ reduceMotion: false }).reduceMotion).toBe(false);
  });

  it('treats anything that is not an object as nothing stored', () => {
    for (const junk of [null, 'dark', 7, [1, 2]]) {
      expect(migrateSettings(junk)).toEqual(DEFAULT_SETTINGS);
    }
  });
});

describe('SettingsService over stored settings', () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['motion'];
    TestBed.resetTestingModule();
  });

  it('reads pre-pivot settings, keeps them, and writes them back once in the new shape', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(PRE_PIVOT));
    const service = TestBed.inject(SettingsService);

    expect(service.discardMode()).toBe('one-click');
    expect(service.locale()).toBe('ja');
    expect(service.tileSet()).toBe('high-contrast');
    expect(service.fastBots()).toBe(false);
    expect(service.botLevel()).toBe('normal');

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    expect(stored['schemaVersion']).toBe(SETTINGS_VERSION);
    expect(stored).not.toHaveProperty('theme');
    expect(stored['coachMode']).toBe('silent');
  });

  for (const theme of ['classic-green', 'dark']) {
    it(`boots over a stored ${theme} theme and writes it out of storage`, () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...SCHEMA_2, theme }));
      const service = TestBed.inject(SettingsService);

      expect(service.botLevel()).toBe('hard');
      expect(service.coachMode()).toBe('flag-live');
      expect(service.sound()).toEqual({ sfx: 0.25, voice: 0.5 });
      // No theme class and no theme attribute: there is nothing to apply.
      expect(document.documentElement.className).not.toMatch(/theme-/);
      expect(document.documentElement.dataset['theme']).toBeUndefined();

      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<
        string,
        unknown
      >;
      expect(stored).toEqual({ ...withoutTheme(SCHEMA_2), schemaVersion: SETTINGS_VERSION });
    });
  }

  it('writes a new setting straight away', () => {
    const service = TestBed.inject(SettingsService);
    service.set('fastBots', true);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    expect(stored['fastBots']).toBe(true);
  });

  it('marks the root with the motion preference the player chose, and nothing when they did not', () => {
    const service = TestBed.inject(SettingsService);
    expect(document.documentElement.dataset['motion']).toBeUndefined();

    service.set('reduceMotion', true);
    TestBed.flushEffects();
    expect(document.documentElement.dataset['motion']).toBe('reduce');

    service.set('reduceMotion', false);
    TestBed.flushEffects();
    expect(document.documentElement.dataset['motion']).toBe('full');

    service.set('reduceMotion', null);
    TestBed.flushEffects();
    expect(document.documentElement.dataset['motion']).toBeUndefined();
  });
});
