import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS,
  SETTING_CHOICES,
  SettingsService,
  migrateSettings,
} from '@core/settings/settings.service';

import { tablePlayers } from '@features/game/table/local-table';

import { TileComponent } from '@shared/tiles/tile.component';

import { buildExport } from './backup-export';
import { parseExport } from './backup-import';
import { emptyStores } from './storage.service';

/**
 * **[M6.2, S08 review; `SPEC.md` A30]** The settings half of an import.
 *
 * A setting this build cannot use — a tile set it does not draw, a bot level it cannot seat, a
 * volume that is not a number — once passed the importer (which checked only "an object") and the
 * settings migration (which checked only `typeof`). A tile set of `"modern"` then broke every
 * `<mj-tile>`, and a bot level of `"expert"` stopped new games from starting. Now:
 *
 * - the importer refuses such a file, naming the setting, and nothing changes; a retired Claude
 *   model is the one exception, and falls back to the default (A19);
 * - the migration drops such a value for its default however it arrived (a hand-edited
 *   `localStorage`, a newer build's settings in an older one), so nothing downstream sees it.
 */

function fileWith(patch: Record<string, unknown>): string {
  const file = buildExport(emptyStores(), DEFAULT_SETTINGS, Date.UTC(2026, 11, 4, 12));
  return JSON.stringify({ ...file, settings: { ...file.settings, ...patch } });
}

describe('importing settings this build cannot use', () => {
  it.each([
    [{ tileSet: 'modern' }, 'settings.tileSet is "modern", not one of traditional, high-contrast'],
    [{ botLevel: 'expert' }, 'settings.botLevel is "expert", not one of easy, normal, hard'],
    [{ coachMode: 'coach-everything' }, 'settings.coachMode'],
    [{ discardMode: 'double-click' }, 'settings.discardMode'],
    [{ yakuNaming: 'chinese' }, 'settings.yakuNaming'],
    [{ tileNaming: 'french' }, 'settings.tileNaming'],
    [{ locale: 'fr' }, 'settings.locale is "fr", not one of en, ja'],
    [
      { sound: { sfx: 'loud', voice: 0 } },
      'settings.sound is {"sfx":"loud","voice":0}, sfx is not',
    ],
    [{ sound: { sfx: 2, voice: 0 } }, 'sfx is not a volume from 0 to 1'],
    [{ autoSortHand: 'yes' }, 'settings.autoSortHand is "yes", not a boolean'],
    [{ reduceMotion: 'sometimes' }, 'settings.reduceMotion'],
  ])('refuses %j, naming the setting, and changes nothing', (patch, reason) => {
    const outcome = parseExport(fileWith(patch));
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain(reason);
      expect(outcome.reason).toMatch(/cannot use.*Nothing was changed\.$/);
    }
  });

  it('accepts a retired Claude model, and a setting this build has never heard of', () => {
    const outcome = parseExport(fileWith({ claudeModel: 'claude-retired-1', theme: 'light' }));
    expect(outcome.ok, outcome.ok ? '' : outcome.reason).toBe(true);
    if (outcome.ok) {
      const settings = migrateSettings(outcome.file.settings);
      expect(settings.claudeModel).toBe(DEFAULT_SETTINGS.claudeModel);
      expect('theme' in settings).toBe(false);
    }
  });

  it('accepts every value each choice offers', () => {
    for (const [key, choices] of Object.entries(SETTING_CHOICES)) {
      for (const value of Object.keys(choices)) {
        const outcome = parseExport(fileWith({ [key]: value }));
        expect(outcome.ok, `${key}=${value}: ${outcome.ok ? '' : outcome.reason}`).toBe(true);
      }
    }
  });
});

describe('settings that reach the service another way', () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
    TestBed.configureTestingModule({ imports: [TileComponent] });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    globalThis.localStorage.clear();
  });

  const replaced = (patch: Record<string, unknown>): SettingsService => {
    const settings = TestBed.inject(SettingsService);
    settings.replace({ ...DEFAULT_SETTINGS, ...patch });
    return settings;
  };

  it('a tile set this build does not have falls back, and every tile still draws', () => {
    expect(replaced({ tileSet: 'modern' }).tileSet()).toBe('traditional');
    const fixture = TestBed.createComponent(TileComponent);
    fixture.componentRef.setInput('tile', '5p');
    expect(() => fixture.detectChanges()).not.toThrow();
  });

  it('a bot level this build does not have falls back, and a game can seat its bots', () => {
    const settings = replaced({ botLevel: 'expert' });
    expect(settings.botLevel()).toBe('normal');
    expect(() => tablePlayers(0, settings.botLevel())).not.toThrow();
  });

  it('a bad volume falls back on its own; the good one is kept', () => {
    const settings = replaced({ sound: { sfx: 'loud', voice: 0.25 } });
    expect(settings.sound()).toEqual({ sfx: DEFAULT_SETTINGS.sound.sfx, voice: 0.25 });
    expect(migrateSettings({ sound: { sfx: Number.NaN, voice: -1 } }).sound).toEqual(
      DEFAULT_SETTINGS.sound,
    );
  });

  it('every other choice keeps a value this build offers', () => {
    const now = replaced({
      coachMode: 'coach-everything',
      discardMode: 'double-click',
      yakuNaming: 'chinese',
      tileNaming: 'french',
      locale: 'fr',
    }).settings();
    for (const key of ['coachMode', 'discardMode', 'yakuNaming', 'tileNaming', 'locale'] as const) {
      expect(now[key], key).toBe(DEFAULT_SETTINGS[key]);
    }
  });
});
