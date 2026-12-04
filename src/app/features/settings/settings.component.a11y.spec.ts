import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';

import { SoundService } from '@core/sound/sound.service';
import { IDB_FACTORY, STORAGE_MANAGER } from '@core/storage/storage.service';

import { SettingsComponent } from './settings.component';

/**
 * A11Y-09 (TASKS M6.7): every radiogroup on Settings is named by the label the page shows, which
 * is marked for translation — so a translated build is narrated in its own language, not English.
 * A hard-coded `aria-label` was a second, untranslated copy of each name.
 */

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'app', 'features', 'settings', 'settings.component.ts'),
  'utf8',
);

describe('Settings radiogroup names (A11Y-09)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('names each radiogroup by its shown label, never by an aria-label of its own', () => {
    TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        provideRouter([]),
        { provide: IDB_FACTORY, useValue: new IDBFactory() },
        { provide: STORAGE_MANAGER, useValue: undefined },
        { provide: SoundService, useValue: { hasVoice: () => false } },
      ],
    });
    const fixture = TestBed.createComponent(SettingsComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    const groups = [...root.querySelectorAll('[role="radiogroup"]')];
    const names = groups.map((group) => {
      expect(group.hasAttribute('aria-label'), group.outerHTML.slice(0, 80)).toBe(false);
      const label = root.querySelector(`#${group.getAttribute('aria-labelledby') ?? 'none'}`);
      expect(label, `the label of ${group.outerHTML.slice(0, 80)}`).not.toBeNull();
      return label?.textContent?.trim();
    });
    expect(names).toEqual([
      'Tile set',
      'Discard mode',
      'Yaku names',
      'Tile names',
      'Bot level',
      'During a game',
      'Model',
      'Motion',
      'Language',
    ]);
  });

  it('marks every label a radiogroup points at for translation', () => {
    const ids = [...SOURCE.matchAll(/role="radiogroup" aria-labelledby="([\w-]+)"/g)].map(
      (match) => match[1]!,
    );
    expect(ids).toHaveLength(9);
    for (const id of ids) {
      expect(SOURCE, id).toMatch(new RegExp(`id="${id}"[^>]*\\bi18n="@@`));
    }
    expect(SOURCE).not.toMatch(/\saria-label="[^"]*"(?![^>]*i18n-aria-label)/);
  });
});
