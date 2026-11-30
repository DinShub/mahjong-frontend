import { TestBed } from '@angular/core/testing';

import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  STORAGE_KEY,
  SettingsService,
  migrateSettings,
} from './settings.service';

/**
 * The settings schema bump (M0.18, AC-S3).
 *
 * `PRE_PIVOT` is the object the multiplayer client wrote, field for field, as of the
 * `v1-multiplayer-final` tag: every value differs from today's default, so a value that was
 * silently reset would show up here as the default.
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

describe('migrateSettings', () => {
  it('keeps every value stored before the pivot, and adds the new fields with defaults', () => {
    const migrated = migrateSettings(PRE_PIVOT);
    expect(migrated).toEqual({
      ...PRE_PIVOT,
      sound: { sfx: 0.25, voice: 0 },
      schemaVersion: SETTINGS_VERSION,
      fastBots: false,
      botLevel: 'normal',
      coachMode: 'silent',
    });
  });

  it('leaves a current object exactly as it is', () => {
    const current = { ...DEFAULT_SETTINGS, fastBots: true, botLevel: 'hard' as const };
    expect(migrateSettings(current)).toEqual(current);
  });

  it('drops a value of the wrong type for its default, and keeps the rest', () => {
    const migrated = migrateSettings({ ...PRE_PIVOT, autoSortHand: 'yes', theme: 3 });
    expect(migrated.autoSortHand).toBe(DEFAULT_SETTINGS.autoSortHand);
    expect(migrated.theme).toBe(DEFAULT_SETTINGS.theme);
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
    TestBed.resetTestingModule();
  });

  it('reads pre-pivot settings, keeps them, and writes them back once in the new shape', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(PRE_PIVOT));
    const service = TestBed.inject(SettingsService);

    expect(service.theme()).toBe('dark');
    expect(service.discardMode()).toBe('one-click');
    expect(service.locale()).toBe('ja');
    expect(service.fastBots()).toBe(false);
    expect(service.botLevel()).toBe('normal');

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    expect(stored['schemaVersion']).toBe(SETTINGS_VERSION);
    expect(stored['theme']).toBe('dark');
    expect(stored['coachMode']).toBe('silent');
  });

  it('writes a new setting straight away', () => {
    const service = TestBed.inject(SettingsService);
    service.set('fastBots', true);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    expect(stored['fastBots']).toBe(true);
  });
});
