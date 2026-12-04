import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { RouterLink } from '@angular/router';

import { ClaudeCoachService } from '@core/claude/claude-coach.service';
import { ClaudeKeyService } from '@core/claude/claude-key.service';
import { CLAUDE_MODELS, claudeModel } from '@core/claude/claude-models';
import type { ClaudeModelId } from '@core/claude/claude-models';
import { SettingsService } from '@core/settings/settings.service';
import type { BotLevel } from '@contracts/actions';
import type {
  DiscardMode,
  TileNaming,
  TileSetName,
  YakuNaming,
} from '@core/settings/settings.service';
import type { Locale } from '@core/i18n/locale';
import type { CoachMode } from '@core/storage/schema';
import { SoundService } from '@core/sound/sound.service';

import { COACH_MODES } from '@features/game/setup/setup-options';

import { BackLinkComponent } from '@shared/nav/back-link.component';
import { TileComponent } from '@shared/tiles/tile.component';

/**
 * Every preference, in one place.
 *
 * `tasks/backlog.md` M5: *"Settings screen: theme, tile set, yaku naming, sound levels, locale,
 * discard mode."* All of them are here except the theme, which D.2 removed (dark Mochi is the only
 * look, `SPEC.md` A21), plus the three M4 added behind settings that had no screen to live on
 * (suit colour, dora highlight, auto-sort) — a preference with a store and no control is a
 * hardcoded value with extra steps.
 *
 * Two things behave unlike the rest and say so in the UI.
 *
 * **Locale reloads.** Translations are installed before Angular bootstraps
 * (`core/i18n/locale.ts`), so a locale change cannot take effect in a running app.
 *
 * **The voice slider is disabled until a pack exists.** Open decision 8 — *"record vs license"* —
 * is undecided and its default is to ship silent. A control that moves a volume with nothing behind
 * it is worse than one that explains why it is off.
 *
 * Changes are stored locally and immediately; there is no Save button because there is nothing to
 * fail, and no server to sync them to (`SPEC.md` A3).
 *
 * **[S02]** A Bots section: the level new games are dealt with, and *Fast bots*.
 */
@Component({
  selector: 'mj-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLinkComponent, FormsModule, RouterLink, TileComponent],
  host: { class: 'mj-settings', '[attr.data-testid]': '"settings"' },
  template: `
    <main>
      <header>
        <mj-back-link />
        <h1 i18n="@@settings.title">Settings</h1>
      </header>

      <section class="panel">
        <h2 i18n="@@settings.appearance">Appearance</h2>

        <!-- No theme control: dark Mochi is the only look (SPEC.md A21). The tile set below is a
             tile-face setting, not a theme. -->
        <div class="field">
          <span class="label" i18n="@@settings.tileSet">Tile set</span>
          <div class="group" role="radiogroup" aria-label="Tile set">
            @for (option of tileSets; track option.value) {
              <button
                type="button"
                class="chip tile-chip"
                role="radio"
                [class.on]="settings.tileSet() === option.value"
                [attr.aria-checked]="settings.tileSet() === option.value"
                [attr.data-testid]="'tileset-' + option.value"
                (click)="settings.set('tileSet', option.value)"
              >
                <!-- Each option previews *its own* set, so the choice can be made by looking. -->
                <span class="preview">
                  @for (tile of previewTiles; track tile) {
                    <mj-tile [tile]="tile" size="meld" [set]="option.value" />
                  }
                </span>
                <span>{{ option.label }}</span>
              </button>
            }
          </div>
        </div>

        <label class="check">
          <input
            type="checkbox"
            [ngModel]="settings.suitColour()"
            (ngModelChange)="settings.set('suitColour', $event)"
            name="suitColour"
            data-testid="suit-colour"
          />
          <span i18n="@@settings.suitColour">Colour the suits</span>
        </label>

        <label class="check">
          <input
            type="checkbox"
            [ngModel]="settings.highlightDora()"
            (ngModelChange)="settings.set('highlightDora', $event)"
            name="highlightDora"
            data-testid="highlight-dora"
          />
          <span i18n="@@settings.highlightDora">Highlight dora in your hand</span>
        </label>

        <label class="check">
          <input
            type="checkbox"
            [ngModel]="settings.autoSortHand()"
            (ngModelChange)="settings.set('autoSortHand', $event)"
            name="autoSortHand"
            data-testid="auto-sort"
          />
          <span i18n="@@settings.autoSort">Sort my hand automatically</span>
        </label>
      </section>

      <section class="panel">
        <h2 i18n="@@settings.play">Play</h2>

        <div class="field">
          <span class="label" i18n="@@settings.discardMode">Discard mode</span>
          <div class="group" role="radiogroup" aria-label="Discard mode">
            @for (option of discardModes; track option.value) {
              <button
                type="button"
                class="chip"
                role="radio"
                [class.on]="settings.discardMode() === option.value"
                [attr.aria-checked]="settings.discardMode() === option.value"
                [attr.data-testid]="'discard-' + option.value"
                (click)="settings.set('discardMode', option.value)"
              >
                {{ option.label }}
              </button>
            }
          </div>
          <p class="hint" i18n="@@settings.discardHint">
            One click is faster and misfires; select-then-confirm is the default for a reason.
          </p>
        </div>

        <div class="field">
          <span class="label" i18n="@@settings.yakuNames">Yaku names</span>
          <div class="group" role="radiogroup" aria-label="Yaku names">
            @for (option of yakuNamings; track option.value) {
              <button
                type="button"
                class="chip"
                role="radio"
                [class.on]="settings.yakuNaming() === option.value"
                [attr.aria-checked]="settings.yakuNaming() === option.value"
                [attr.data-testid]="'yaku-' + option.value"
                (click)="settings.set('yakuNaming', option.value)"
              >
                {{ option.label }}
              </button>
            }
          </div>
          <p class="hint" data-testid="yaku-sample">{{ yakuSample() }}</p>
        </div>

        <div class="field">
          <span class="label" i18n="@@settings.tileNames">Tile names</span>
          <div class="group" role="radiogroup" aria-label="Tile names">
            @for (option of tileNamings; track option.value) {
              <button
                type="button"
                class="chip"
                role="radio"
                [class.on]="settings.tileNaming() === option.value"
                [attr.aria-checked]="settings.tileNaming() === option.value"
                [attr.data-testid]="'tilenaming-' + option.value"
                (click)="settings.set('tileNaming', option.value)"
              >
                {{ option.label }}
              </button>
            }
          </div>
        </div>
      </section>

      <section class="panel">
        <h2>Bots</h2>

        <div class="field">
          <span class="label" id="mj-bot-level">Bot level</span>
          <div class="group" role="radiogroup" aria-labelledby="mj-bot-level">
            @for (option of botLevels; track option.value) {
              <button
                type="button"
                class="chip"
                role="radio"
                [class.on]="settings.botLevel() === option.value"
                [attr.aria-checked]="settings.botLevel() === option.value"
                [attr.data-testid]="'bot-level-' + option.value"
                (click)="settings.set('botLevel', option.value)"
              >
                {{ option.label }}
              </button>
            }
          </div>
          <p class="hint">All three bots play at this level. It applies from your next game.</p>
        </div>

        <label class="check">
          <input
            type="checkbox"
            [ngModel]="settings.fastBots()"
            (ngModelChange)="settings.set('fastBots', $event)"
            name="fastBots"
            data-testid="fast-bots"
          />
          <span>Fast bots</span>
        </label>
        <p class="hint">
          Bots answer at once instead of pausing to think. They play exactly the same moves.
        </p>
      </section>

      <section class="panel">
        <h2 i18n="@@settings.coach">Coach</h2>

        <div class="field">
          <span class="label" id="mj-coach-mode" i18n="@@settings.coachMode">During a game</span>
          <div class="group" role="radiogroup" aria-labelledby="mj-coach-mode">
            @for (option of coachModes; track option.value) {
              <button
                type="button"
                class="chip"
                role="radio"
                [class.on]="settings.coachMode() === option.value"
                [attr.aria-checked]="settings.coachMode() === option.value"
                [attr.data-testid]="'coach-mode-' + option.value"
                (click)="settings.set('coachMode', option.value)"
              >
                {{ option.label }}
              </button>
            }
          </div>
          <p class="hint" i18n="@@settings.coachHint">
            The new-game screen starts on this; you can choose differently for any one game. Every
            move is graded for its review, whichever you pick.
          </p>
        </div>
      </section>

      <!-- M5.1 (SPEC.md §8.1, A18, A19). -->
      <section class="panel" aria-labelledby="mj-claude-heading" data-testid="claude-settings">
        <h2 id="mj-claude-heading">Claude coach</h2>
        <p class="hint" data-testid="claude-key-note">
          Optional. With your own Anthropic API key, Claude can explain a verdict and answer your
          questions about a position. The key stays in this browser and goes only to Anthropic, with
          what you ask about: the position, your choice and its verdict, your question, or your
          practice numbers. Requests are billed to the key's owner.
          <a routerLink="/privacy">Privacy</a>
        </p>

        <form class="field" (submit)="$event.preventDefault(); saveKey()">
          <label class="label" for="mj-claude-key">API key</label>
          <div class="key-row">
            <input
              id="mj-claude-key"
              class="text"
              type="password"
              autocomplete="off"
              spellcheck="false"
              data-testid="claude-key"
              [placeholder]="keys.hasKey() ? 'A key is set' : 'sk-ant-…'"
              [value]="keyDraft()"
              (input)="keyDraft.set($any($event.target).value)"
            />
            <button
              type="submit"
              data-testid="claude-key-save"
              [disabled]="keyDraft().trim() === ''"
            >
              Save key
            </button>
          </div>
          <p class="hint" data-testid="claude-key-status">
            @if (keys.hasKey()) {
              A key is set{{
                keys.remember() ? ', remembered on this device' : ' for this tab only'
              }}.
            } @else {
              No key is set, so the app explains with its built-in templates.
            }
          </p>
        </form>

        <label class="check">
          <input
            type="checkbox"
            [checked]="keys.remember()"
            (change)="keys.setRemember($any($event.target).checked)"
            data-testid="claude-remember"
          />
          <span>Remember on this device</span>
        </label>
        <p class="hint">
          Off: the key is forgotten when you close this tab. On: it stays in this browser until you
          forget it.
        </p>

        <div class="group">
          <button
            type="button"
            data-testid="claude-test-key"
            [disabled]="!keys.hasKey() || testing()"
            (click)="testKey()"
          >
            {{ testing() ? 'Testing…' : 'Test key' }}
          </button>
          <button
            type="button"
            class="ghost"
            data-testid="claude-forget-key"
            [disabled]="!keys.hasKey()"
            (click)="forgetKey()"
          >
            Forget key
          </button>
        </div>
        @if (testResult(); as result) {
          <p
            class="result"
            [class.bad]="!result.ok"
            role="status"
            data-testid="claude-test-result"
            [attr.data-ok]="result.ok"
          >
            {{ result.text }}
          </p>
        }

        <div class="field">
          <span class="label" id="mj-claude-model">Model</span>
          <div class="group" role="radiogroup" aria-labelledby="mj-claude-model">
            @for (model of models; track model.id) {
              <button
                type="button"
                class="chip"
                role="radio"
                [class.on]="settings.claudeModel() === model.id"
                [attr.aria-checked]="settings.claudeModel() === model.id"
                [attr.data-testid]="'claude-model-' + model.id"
                (click)="chooseModel(model.id)"
              >
                {{ model.label }}
              </button>
            }
          </div>
          <p class="hint" data-testid="claude-model-blurb">{{ modelBlurb() }}</p>
        </div>

        <p class="hint" data-testid="claude-usage">{{ usageLine() }}</p>
      </section>

      <section class="panel">
        <h2 i18n="@@settings.sound">Sound</h2>

        <label class="slider">
          <span i18n="@@settings.sfx">Sound effects</span>
          <input
            type="range"
            min="0"
            max="100"
            [value]="sfxPercent()"
            data-testid="volume-sfx"
            (input)="onVolume('sfx', $event)"
          />
          <span class="value">{{ sfxPercent() }}%</span>
        </label>

        <label class="slider" [class.disabled]="!hasVoice()">
          <span i18n="@@settings.voice">Voice calls</span>
          <input
            type="range"
            min="0"
            max="100"
            [value]="voicePercent()"
            [disabled]="!hasVoice()"
            data-testid="volume-voice"
            (input)="onVolume('voice', $event)"
          />
          <span class="value">{{ voicePercent() }}%</span>
        </label>
        @if (!hasVoice()) {
          <p class="hint" data-testid="voice-note" i18n="@@settings.voiceNote">
            No voice pack is installed, so this game announces calls on screen only.
          </p>
        }

        <button type="button" class="ghost" data-testid="test-sound" (click)="testSound()">
          <ng-container i18n="@@settings.test">Test</ng-container>
        </button>
      </section>

      <section class="panel">
        <h2 i18n="@@settings.motion">Motion</h2>
        <div class="group" role="radiogroup" aria-label="Motion">
          @for (option of motions; track option.label) {
            <button
              type="button"
              class="chip"
              role="radio"
              [class.on]="settings.settings().reduceMotion === option.value"
              [attr.aria-checked]="settings.settings().reduceMotion === option.value"
              [attr.data-testid]="'motion-' + option.key"
              (click)="settings.set('reduceMotion', option.value)"
            >
              {{ option.label }}
            </button>
          }
        </div>
      </section>

      <section class="panel">
        <h2 i18n="@@settings.language">Language</h2>
        <div class="group" role="radiogroup" aria-label="Language">
          @for (option of locales; track option.value) {
            <button
              type="button"
              class="chip"
              role="radio"
              [class.on]="settings.locale() === option.value"
              [attr.aria-checked]="settings.locale() === option.value"
              [attr.data-testid]="'locale-' + option.value"
              (click)="setLocale(option.value)"
            >
              {{ option.label }}
            </button>
          }
        </div>
        <p class="hint" i18n="@@settings.localeHint">Changing the language reloads the app.</p>
      </section>

      <button type="button" class="ghost reset" data-testid="reset-settings" (click)="reset()">
        <ng-container i18n="@@settings.reset">Reset to defaults</ng-container>
      </button>
    </main>
  `,
  styles: `
    /* Mochi cards and pills (D.8): every panel a raised card, every choice a pill. */
    :host {
      display: block;
      min-height: 100dvh;
      color: var(--plum);
    }

    main {
      max-width: 44rem;
      margin: 0 auto;
      padding: 2.5rem 1.25rem 4rem;
      display: grid;
      gap: 1.25rem;
    }

    header {
      display: grid;
      justify-items: start;
      gap: 0.75rem;
    }

    h1 {
      margin: 0;
      font-size: 2.2rem;
      font-weight: 800;
      line-height: 1.15;
    }

    h2 {
      margin: 0;
      font-size: 1.1rem;
      font-weight: 800;
    }

    .panel {
      padding: 1.15rem 1.25rem 1.25rem;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
      display: grid;
      gap: 0.9rem;
    }

    .field {
      display: grid;
      gap: 0.45rem;
    }

    .label {
      font-size: 0.85rem;
      font-weight: 700;
      color: var(--muted);
    }

    .group {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }

    button {
      font: 700 14px/1.2 var(--font);
      min-height: 44px;
      padding: 0 1.1rem;
      border-radius: 999px;
      cursor: pointer;
      border: 0;
      background: var(--lilac);
      color: var(--plum);
      box-shadow: 0 3px 0 var(--btn-edge);
      transition: transform 140ms var(--spring);
    }

    button:hover {
      transform: translateY(-2px);
    }

    button:active {
      transform: translateY(2px) scale(0.97);
      box-shadow: 0 1px 0 var(--btn-edge);
    }

    /* Chosen: the jade fill, and a tick, so it is never colour alone. */
    .chip.on {
      background: var(--go);
      color: var(--go-ink);
      box-shadow: 0 3px 0 var(--go-edge);
    }

    .chip.on::before {
      content: '✓';
      margin-inline-end: 0.4rem;
      font-weight: 800;
    }

    .tile-chip {
      display: grid;
      justify-items: center;
      gap: 0.4rem;
      padding: 0.7rem 1rem 0.6rem;
      min-height: 0;
      border-radius: 22px;
    }

    .tile-chip.on::before {
      content: none;
    }

    .tile-chip.on > span:last-child::before {
      content: '✓ ';
    }

    .preview {
      display: flex;
      gap: 3px;
    }

    .check {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      min-height: 44px;
      font-weight: 700;
    }

    .check input {
      width: 22px;
      height: 22px;
      accent-color: var(--go);
    }

    .slider {
      display: grid;
      grid-template-columns: 9rem 1fr 3rem;
      align-items: center;
      gap: 0.75rem;
      min-height: 44px;
      font-size: 0.9rem;
      font-weight: 700;
    }

    .slider input {
      width: 100%;
      accent-color: var(--go);
    }

    /* Only the control fades: the label and value stay readable text, which still has to pass AA. */
    .slider.disabled input {
      opacity: 0.5;
    }

    .value {
      font-variant-numeric: tabular-nums;
      text-align: end;
      color: var(--muted);
    }

    .hint {
      margin: 0;
      font-size: 0.85rem;
      color: var(--muted);
    }

    .reset {
      justify-self: start;
    }

    .key-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }

    .text {
      flex: 1 1 14rem;
      min-width: 0;
      min-height: 44px;
      padding: 0 1rem;
      border: 2px solid var(--dots);
      border-radius: 999px;
      background: var(--well);
      color: var(--plum);
      font: 500 15px/1.2 var(--font);
    }

    .text:focus-visible {
      outline: 3px solid var(--plum);
      outline-offset: 2px;
    }

    .result {
      margin: 0;
      font-weight: 700;
      color: var(--jade);
    }

    .result.bad {
      color: var(--berry);
    }

    button:disabled {
      cursor: default;
      opacity: 0.6;
    }
  `,
})
export class SettingsComponent {
  protected readonly settings = inject(SettingsService);
  private readonly sound = inject(SoundService);

  protected readonly tileSets: { value: TileSetName; label: string }[] = [
    { value: 'traditional', label: $localize`:@@settings.tilesTraditional:Traditional` },
    { value: 'high-contrast', label: $localize`:@@settings.tilesHighContrast:High contrast` },
  ];

  protected readonly discardModes: { value: DiscardMode; label: string }[] = [
    {
      value: 'select-confirm',
      label: $localize`:@@settings.discardSelectConfirm:Select, then confirm`,
    },
    { value: 'one-click', label: $localize`:@@settings.discardOneClick:One click` },
  ];

  protected readonly yakuNamings: { value: YakuNaming; label: string }[] = [
    { value: 'romaji', label: $localize`:@@settings.yakuRomaji:Romaji` },
    { value: 'kanji', label: $localize`:@@settings.yakuKanji:Kanji` },
    { value: 'english', label: $localize`:@@settings.yakuEnglish:English` },
  ];

  protected readonly botLevels: { value: BotLevel; label: string }[] = [
    { value: 'easy', label: 'Easy' },
    { value: 'normal', label: 'Normal' },
    { value: 'hard', label: 'Hard' },
  ];

  /** M4.1: the default the new-game screen starts on (`SPEC.md` §7.3). */
  protected readonly coachModes: { value: CoachMode; label: string }[] = COACH_MODES.map(
    ({ value, label }) => ({ value, label }),
  );

  protected readonly tileNamings: { value: TileNaming; label: string }[] = [
    { value: 'western', label: $localize`:@@settings.tilesWestern:Western` },
    { value: 'japanese', label: $localize`:@@settings.tilesJapanese:Japanese` },
  ];

  protected readonly locales: { value: Locale; label: string }[] = [
    // Endonyms: a language picker written in a language you cannot read is not a picker.
    { value: 'en', label: 'English' },
    { value: 'ja', label: '日本語' },
  ];

  protected readonly motions: { key: string; value: boolean | null; label: string }[] = [
    { key: 'system', value: null, label: $localize`:@@settings.motionSystem:Follow the system` },
    { key: 'reduce', value: true, label: $localize`:@@settings.motionReduce:Reduce motion` },
    { key: 'full', value: false, label: $localize`:@@settings.motionFull:Full motion` },
  ];

  protected readonly previewTiles = ['1m', '5p', '1z'] as const;

  protected readonly sfxPercent = computed(() => Math.round(this.settings.sound().sfx * 100));
  protected readonly voicePercent = computed(() => Math.round(this.settings.sound().voice * 100));

  private readonly _hasVoice = signal(this.sound.hasVoice());
  protected readonly hasVoice = this._hasVoice.asReadonly();

  /** The same yaku in whichever naming is selected — the choice made concrete. */
  protected readonly yakuSample = computed(() => {
    switch (this.settings.yakuNaming()) {
      case 'kanji':
        return '立直 · 断幺九 · 混一色';
      case 'english':
        return 'Ready hand · All simples · Half flush';
      default:
        return 'riichi · tanyao · honitsu';
    }
  });

  // --- Claude coach (M5.1) -------------------------------------------------------------------

  protected readonly keys = inject(ClaudeKeyService);
  private readonly claude = inject(ClaudeCoachService);

  protected readonly models = CLAUDE_MODELS;
  /** What is typed in the key field. Never filled from storage: the key is not shown back. */
  protected readonly keyDraft = signal('');
  protected readonly testing = signal(false);
  protected readonly testResult = signal<{ ok: boolean; text: string } | null>(null);

  protected readonly modelBlurb = computed(() => claudeModel(this.settings.claudeModel()).blurb);

  /** Tokens this session, and what they cost at this table's prices: an estimate (§8.1). */
  protected readonly usageLine = computed(() => {
    const usage = this.claude.usage();
    if (usage.requests === 0) return 'No Claude requests yet this session.';
    const tokens = usage.input + usage.cacheWrite + usage.cacheRead;
    const count = (n: number): string => n.toLocaleString('en-US');
    const cost = usage.cost < 0.01 ? 'under $0.01' : `about $${usage.cost.toFixed(2)}`;
    return `This session: ${String(usage.requests)} ${usage.requests === 1 ? 'request' : 'requests'}, ${count(tokens)} tokens in and ${count(usage.output)} out, ${cost} (estimate).`;
  });

  /**
   * Which *Test key* run a result belongs to. Saving or forgetting the key, or choosing another
   * model, starts a new one: a test still out then answers for a key or model that is no longer
   * the one shown, and its result is dropped (S07 review R4).
   */
  private testRun = 0;

  private cancelTest(): void {
    this.testRun++;
    this.testing.set(false);
  }

  protected saveKey(): void {
    const key = this.keyDraft().trim();
    if (key === '') return;
    this.cancelTest();
    this.keys.set(key);
    this.keyDraft.set('');
    this.testResult.set(null);
  }

  protected forgetKey(): void {
    this.cancelTest();
    this.keys.forget();
    this.keyDraft.set('');
    this.testResult.set({ ok: true, text: 'The key is forgotten in this browser.' });
  }

  protected chooseModel(model: ClaudeModelId): void {
    this.cancelTest();
    this.settings.set('claudeModel', model);
    this.testResult.set(null);
  }

  protected async testKey(): Promise<void> {
    const run = ++this.testRun;
    const model = this.settings.claudeModel();
    this.testing.set(true);
    this.testResult.set(null);
    const failure = await this.claude.testKey();
    if (run !== this.testRun) return;
    this.testing.set(false);
    this.testResult.set(
      failure === null
        ? { ok: true, text: `The key works with ${claudeModel(model).label}.` }
        : { ok: false, text: failure.message },
    );
  }

  protected onVolume(channel: 'sfx' | 'voice', event: Event): void {
    const value = Number((event.target as HTMLInputElement).value) / 100;
    this.settings.set('sound', { ...this.settings.sound(), [channel]: value });
    // The slider is a user gesture, which is the only moment an `AudioContext` may be created.
    this.sound.unlock();
    if (channel === 'sfx') this.sound.play('discard');
  }

  protected testSound(): void {
    this.sound.unlock();
    this.sound.play('win');
  }

  protected setLocale(locale: Locale): void {
    if (locale === this.settings.locale()) return;
    this.settings.set('locale', locale);
    // Written synchronously by the settings effect, then read back by `installLocale()` on boot.
    globalThis.location?.reload();
  }

  protected reset(): void {
    const locale = this.settings.locale();
    this.settings.reset();
    if (locale !== this.settings.locale()) globalThis.location?.reload();
  }
}
