import { Injectable, computed, effect, signal } from '@angular/core';

import type { BotLevel } from '@contracts/actions';

import { DEFAULT_CLAUDE_MODEL, isClaudeModel } from '@core/claude/claude-models';
import type { ClaudeModelId } from '@core/claude/claude-models';
import { DEFAULT_LOCALE, STORAGE_KEY } from '@core/i18n/locale';
import type { Locale } from '@core/i18n/locale';
import type { CoachMode } from '@core/storage/schema';

/**
 * Player preferences.
 *
 * Everything here changes how the board looks or responds and nothing here changes what is legal.
 * The settings *screen* is M5; the settings themselves are M4's, because half the render and input
 * items in the backlog are "…behind a setting" and a preference with no store is a hardcoded value
 * with extra steps.
 */
export type TileSetName = 'traditional' | 'high-contrast';
export type TileNaming = 'western' | 'japanese';
export type YakuNaming = 'romaji' | 'kanji' | 'english';
export type DiscardMode = 'select-confirm' | 'one-click';

export interface Settings {
  tileSet: TileSetName;
  /** Man/pin/sou tinted differently — an accessibility aid, off by default (`docs/08` §3). */
  suitColour: boolean;
  /** `one-click` is for experienced players; the default costs a click and saves misdiscards. */
  discardMode: DiscardMode;
  tileNaming: TileNaming;
  yakuNaming: YakuNaming;
  /** Outline the dora in your own hand. */
  highlightDora: boolean;
  autoSortHand: boolean;
  /** `null` follows `prefers-reduced-motion`; `true`/`false` override it. */
  reduceMotion: boolean | null;
  /**
   * **[M5]** `en` or `ja`. Read before bootstrap by `core/i18n/locale.ts` as well as here, because
   * `loadTranslations()` has to run before the injector exists.
   */
  locale: Locale;
  /**
   * **[M5]** Per-channel volume, 0…1. `docs/08-graphics-ux.md` §7 keeps SFX and voice separate and
   * turns voice off by default on mobile; open decision 8's default — *"Ship silent; voice is
   * optional"* — is why `voice` starts at 0 rather than at a level with nothing to play.
   */
  sound: { sfx: number; voice: number };
  /**
   * **[S02]** The shape of this object. Absent in everything stored before the trainer pivot,
   * which is schema 1; {@link migrateSettings} brings any older object up to {@link SETTINGS_VERSION}.
   */
  schemaVersion: number;
  /** **[S02]** Bots answer at once instead of pausing to "think". Never changes what they play. */
  fastBots: boolean;
  /** **[S02]** The level a new game's three bots play at (`SPEC.md` §7.3). */
  botLevel: BotLevel;
  /** **[S02]** The coach mode a new game starts in (`SPEC.md` A11). Used from M4. */
  coachMode: CoachMode;
  /**
   * **[M5.1]** The model every Claude request uses (`SPEC.md` A19), read on every call. The key is
   * **not** a setting: it lives in `ClaudeKeyService`, never in this object, which an export carries.
   */
  claudeModel: ClaudeModelId;
}

/**
 * The settings schema.
 *
 * 1. Everything up to the multiplayer client's last release (no `schemaVersion` field).
 * 2. The trainer pivot: `fastBots`, `botLevel`, `coachMode`.
 * 3. **[D.2]** Dark Mochi is the only look (`SPEC.md` A21): `theme` is gone. A stored one loads
 *    without error and is dropped, because {@link migrateSettings} keeps only the fields listed in
 *    {@link DEFAULT_SETTINGS}; every other stored value survives (AC-S3).
 * 4. **[M5.1]** `claudeModel`. A stored model this build does not offer (a retired one, a typo)
 *    loads as the default rather than reaching a request that would fail with a 404.
 */
export const SETTINGS_VERSION = 4;

export const DEFAULT_SETTINGS: Settings = {
  tileSet: 'traditional',
  suitColour: false,
  discardMode: 'select-confirm',
  tileNaming: 'western',
  yakuNaming: 'romaji',
  highlightDora: true,
  autoSortHand: true,
  reduceMotion: null,
  locale: DEFAULT_LOCALE,
  sound: { sfx: 0.7, voice: 0 },
  schemaVersion: SETTINGS_VERSION,
  fastBots: false,
  botLevel: 'normal',
  coachMode: 'silent',
  claudeModel: DEFAULT_CLAUDE_MODEL,
};

export { STORAGE_KEY };

type ChoiceKey =
  'tileSet' | 'discardMode' | 'tileNaming' | 'yakuNaming' | 'locale' | 'botLevel' | 'coachMode';

/**
 * **[S08]** Every value each choice setting can take in this build. A `Record` over each union, so
 * adding a value to a type without adding it here does not compile. {@link migrateSettings} drops
 * any other value for the default, and an import refuses a file that holds one (`SPEC.md` A30):
 * `"neon"` as a tile set reached every `<mj-tile>` and broke the board (S08 review).
 */
export const SETTING_CHOICES: { readonly [K in ChoiceKey]: Readonly<Record<Settings[K], true>> } = {
  tileSet: { traditional: true, 'high-contrast': true },
  discardMode: { 'select-confirm': true, 'one-click': true },
  tileNaming: { western: true, japanese: true },
  yakuNaming: { romaji: true, kanji: true, english: true },
  locale: { en: true, ja: true },
  botLevel: { easy: true, normal: true, hard: true },
  coachMode: { silent: true, 'hint-on-request': true, 'flag-live': true },
};

const isChoiceKey = (key: string): key is ChoiceKey => Object.hasOwn(SETTING_CHOICES, key);

/** A volume: a finite number from 0 to 1. */
const isVolume = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/**
 * **[S08]** Why `value` cannot be the setting `key` in this build, or `null` when it can. A key this
 * build does not know (`theme`, from before D.2) and `schemaVersion` are no problem: they are
 * dropped, never used.
 */
export function settingProblem(key: string, value: unknown): string | null {
  if (!Object.hasOwn(DEFAULT_SETTINGS, key) || key === 'schemaVersion') return null;
  if (isChoiceKey(key)) {
    const choices = SETTING_CHOICES[key];
    return typeof value === 'string' && Object.hasOwn(choices, value)
      ? null
      : `not one of ${Object.keys(choices).join(', ')}`;
  }
  switch (key) {
    case 'claudeModel':
      return isClaudeModel(value) ? null : 'not a model this app offers';
    case 'reduceMotion':
      return value === null || typeof value === 'boolean' ? null : 'not true, false or null';
    case 'sound': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return 'not a pair of volumes';
      }
      for (const channel of ['sfx', 'voice'] as const) {
        const level = (value as Record<string, unknown>)[channel];
        if (level !== undefined && !isVolume(level))
          return `${channel} is not a volume from 0 to 1`;
      }
      return null;
    }
    default:
      return typeof value === typeof DEFAULT_SETTINGS[key as keyof Settings]
        ? null
        : `not a ${typeof DEFAULT_SETTINGS[key as keyof Settings]}`;
  }
}

/**
 * Bring a stored settings object, of any version, up to the current one (AC-S3).
 *
 * The rule is the one this file has always followed — *merge, never replace* — made explicit and
 * versioned: every value the player stored survives, and each field a later version added takes
 * its default. A field a later version *removed* (`theme`, in version 3) is not in the defaults, so
 * it is not copied: it is dropped, and nothing reads it. A value of the wrong type (hand-edited
 * storage, a field renamed long ago) is dropped for its default rather than allowed to reach a
 * component that trusts the type.
 * `sound` is merged one level deeper, so a stored `{ sfx }` from before the voice channel existed
 * does not leave `voice` undefined for a slider to bind to.
 */
export function migrateSettings(stored: unknown): Settings {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_SETTINGS;
  }
  const raw = stored as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (key === 'sound' || key === 'schemaVersion' || !Object.hasOwn(raw, key)) continue;
    // [S08] A value this build cannot use — wrong type, or a choice it does not offer — is dropped
    // for the default, never kept for a component to trip on.
    if (settingProblem(key, raw[key]) === null) merged[key] = raw[key];
  }
  // One level deeper: each volume on its own, so a stored `{ sfx }` from before the voice channel
  // keeps its sfx, and a bad level loses only itself.
  const sound = raw['sound'];
  const levels =
    typeof sound === 'object' && sound !== null ? (sound as Record<string, unknown>) : {};
  merged['sound'] = {
    sfx: isVolume(levels['sfx']) ? levels['sfx'] : DEFAULT_SETTINGS.sound.sfx,
    voice: isVolume(levels['voice']) ? levels['voice'] : DEFAULT_SETTINGS.sound.voice,
  };
  merged['schemaVersion'] = SETTINGS_VERSION;
  return merged as unknown as Settings;
}

/** The stored settings, upgraded, and whether the upgrade changed what is stored. */
function read(): { settings: Settings; upgraded: boolean } {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw == null) return { settings: DEFAULT_SETTINGS, upgraded: false };
    const parsed = JSON.parse(raw) as { schemaVersion?: unknown };
    return {
      settings: migrateSettings(parsed),
      upgraded: parsed.schemaVersion !== SETTINGS_VERSION,
    };
  } catch {
    return { settings: DEFAULT_SETTINGS, upgraded: false };
  }
}

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly stored = read();
  private readonly _settings = signal<Settings>(this.stored.settings);
  readonly settings = this._settings.asReadonly();

  private readonly systemReducedMotion = signal(matchReducedMotion());

  readonly tileSet = computed(() => this._settings().tileSet);
  readonly discardMode = computed(() => this._settings().discardMode);
  readonly tileNaming = computed(() => this._settings().tileNaming);
  readonly yakuNaming = computed(() => this._settings().yakuNaming);
  readonly highlightDora = computed(() => this._settings().highlightDora);
  readonly autoSortHand = computed(() => this._settings().autoSortHand);
  readonly suitColour = computed(() => this._settings().suitColour);
  readonly locale = computed(() => this._settings().locale);
  readonly sound = computed(() => this._settings().sound);
  readonly fastBots = computed(() => this._settings().fastBots);
  readonly botLevel = computed(() => this._settings().botLevel);
  readonly coachMode = computed(() => this._settings().coachMode);
  readonly claudeModel = computed(() => this._settings().claudeModel);

  /** The setting wins where the player expressed one; otherwise the operating system does. */
  readonly reducedMotion = computed(
    () => this._settings().reduceMotion ?? this.systemReducedMotion(),
  );

  constructor() {
    const query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    query?.addEventListener('change', (event) => {
      this.systemReducedMotion.set(event.matches);
    });

    // The motion preference is a *render* concern and an effect is the right shape for it: the
    // press springs and hover lifts are CSS transitions, and `styles.scss` turns them all off from
    // this one attribute (D.11). Persistence is not — see {@link persist}.
    effect(() => {
      applyMotionAttribute(this._settings().reduceMotion);
    });
    // …and once at construction, before the first effect runs, because the app initializer
    // constructs this service so the stored preference is on the page before first paint.
    applyMotionAttribute(this._settings().reduceMotion);

    // An older object is written back once in the current shape, so the upgrade happens once.
    if (this.stored.upgraded) this.persist(this._settings());
  }

  /**
   * Write to storage **synchronously**, at the point the setting changes.
   *
   * This used to live in the effect above, and it was wrong in a way only an end-to-end test
   * found: Angular schedules effects, so `set('locale', 'ja')` followed by `location.reload()`
   * reloaded before the write landed and the app came back in English. The same race made a
   * setting changed immediately before a `router.navigate` unreliable.
   *
   * A preference is not derived state, and storing it is not a side effect of rendering.
   */
  private persist(settings: Settings): void {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Private browsing: the preference holds for this session and no longer.
    }
  }

  update(patch: Partial<Settings>): void {
    const next = { ...this._settings(), ...patch };
    this.persist(next);
    this._settings.set(next);
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.update({ [key]: value } as Partial<Settings>);
  }

  reset(): void {
    this.persist(DEFAULT_SETTINGS);
    this._settings.set(DEFAULT_SETTINGS);
  }

  /**
   * **[M6.2]** Every setting at once, from an imported file: brought up to this version first, so a
   * file from an older build loads as a stored object of that age would (AC-S3), and a field this
   * build does not know — or a value of the wrong type — never gets in.
   */
  replace(stored: unknown): void {
    const next = migrateSettings(stored);
    this.persist(next);
    this._settings.set(next);
  }
}

function matchReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * `data-motion` on the root: `reduce` or `full` where the player chose, absent where they follow the
 * system — in which case the stylesheet's own `prefers-reduced-motion` query decides.
 */
function applyMotionAttribute(reduceMotion: boolean | null): void {
  const root = globalThis.document?.documentElement;
  if (root === undefined) return;
  if (reduceMotion === null) delete root.dataset['motion'];
  else root.dataset['motion'] = reduceMotion ? 'reduce' : 'full';
}
