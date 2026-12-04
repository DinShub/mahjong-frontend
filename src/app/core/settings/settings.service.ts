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
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (key === 'sound' || key === 'schemaVersion' || !(key in raw)) continue;
    const value = raw[key];
    const nullable = key === 'reduceMotion';
    if (key === 'claudeModel') {
      if (isClaudeModel(value)) merged[key] = value;
    } else if (
      typeof value === typeof fallback ||
      (nullable && (value === null || typeof value === 'boolean'))
    ) {
      merged[key] = value;
    }
  }
  const sound = typeof raw['sound'] === 'object' && raw['sound'] !== null ? raw['sound'] : {};
  merged['sound'] = { ...DEFAULT_SETTINGS.sound, ...sound };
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
