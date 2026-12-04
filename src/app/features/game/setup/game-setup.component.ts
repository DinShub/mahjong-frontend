import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { Router } from '@angular/router';

import type { BotLevel, GameLength } from '@contracts/actions';

import { SettingsService } from '@core/settings/settings.service';
import type { CoachMode } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { BackLinkComponent } from '@shared/nav/back-link.component';

import type { GameSetup } from '../play.service';

import { COACH_MODES, LENGTHS, LEVELS, setupQuery } from './setup-options';
import type { Choice } from './setup-options';

/**
 * Game setup (M4.1, `SPEC.md` §7.3, A11): length, bot level, coach mode and Fast bots, then
 * *Deal*.
 *
 * The defaults are Settings' (East only for the length), and choosing here does not change
 * Settings: one game played with flags on is not a new default. The choices are native radio
 * groups, so the arrow keys move within a group and Tab between them.
 */
@Component({
  selector: 'mj-game-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLinkComponent],
  host: { '[attr.data-testid]': '"game-setup"' },
  template: `
    <main class="mj-page">
      <header class="top">
        <mj-back-link />
        <h1>New game</h1>
        <p class="lede">You against three bots, coached the way you choose.</p>
      </header>

      <form class="mj-card setup" (submit)="$event.preventDefault()">
        <fieldset>
          <legend>Length</legend>
          <div class="chips">
            @for (option of lengths; track option.value) {
              <label class="chip">
                <input
                  type="radio"
                  name="length"
                  [value]="option.value"
                  [checked]="length() === option.value"
                  [attr.data-testid]="'length-' + option.value"
                  (change)="length.set(option.value)"
                />
                <span>{{ option.label }}</span>
              </label>
            }
          </div>
          <p class="note">{{ noteOf(lengths, length()) }}</p>
        </fieldset>

        <fieldset>
          <legend>Bots</legend>
          <div class="chips">
            @for (option of levels; track option.value) {
              <label class="chip">
                <input
                  type="radio"
                  name="level"
                  [value]="option.value"
                  [checked]="level() === option.value"
                  [attr.data-testid]="'level-' + option.value"
                  (change)="level.set(option.value)"
                />
                <span>{{ option.label }}</span>
              </label>
            }
          </div>
          <p class="note">{{ noteOf(levels, level()) }}</p>
        </fieldset>

        <fieldset>
          <legend>Coach</legend>
          <div class="chips">
            @for (option of coachModes; track option.value) {
              <label class="chip">
                <input
                  type="radio"
                  name="coach"
                  [value]="option.value"
                  [checked]="coach() === option.value"
                  [attr.data-testid]="'coach-' + option.value"
                  (change)="coach.set(option.value)"
                />
                <span>{{ option.label }}</span>
              </label>
            }
          </div>
          <p class="note" data-testid="coach-note">{{ noteOf(coachModes, coach()) }}</p>
        </fieldset>

        <label class="check">
          <input
            type="checkbox"
            name="fast"
            data-testid="fast-bots"
            [checked]="fast()"
            (change)="fast.set($any($event.target).checked)"
          />
          <span>
            <b>Fast bots</b>
            <span class="note">Bots answer at once instead of taking a moment to think.</span>
          </span>
        </label>

        @if (unfinished()) {
          <p class="note" data-testid="setup-abandons">
            You have a game in progress. Dealing a new one ends it; it stays in Games.
          </p>
        }

        <div class="row">
          <button
            type="button"
            class="mj-button primary"
            data-testid="setup-start"
            (click)="start()"
          >
            Deal
          </button>
        </div>
      </form>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    .top {
      display: grid;
      gap: 0.6rem;
      justify-items: start;
    }

    .setup {
      display: grid;
      gap: 1.25rem;
    }

    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
      min-width: 0;
      display: grid;
      gap: 0.5rem;
    }

    legend {
      padding: 0;
      margin-block-end: 0.5rem;
      font-weight: 800;
    }

    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    /* A native radio, drawn as a Mochi chip (as in drill setup). */
    .chip {
      position: relative;
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      padding: 0 16px;
      border-radius: 999px;
      background: var(--well);
      font-weight: 700;
      cursor: pointer;
    }

    .chip input {
      position: absolute;
      opacity: 0;
      inset: 0;
      margin: 0;
      cursor: pointer;
    }

    .chip:has(input:checked) {
      background: var(--butter);
      color: var(--face-ink);
    }

    .chip:has(input:focus-visible),
    .check:has(input:focus-visible) {
      outline: 3px solid var(--plum);
      outline-offset: 3px;
    }

    .note {
      margin: 0;
      color: var(--muted);
      font-size: 14px;
    }

    .check {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 44px;
      border-radius: 16px;
      cursor: pointer;
    }

    .check input {
      flex: none;
      width: 24px;
      height: 24px;
      margin: 0;
      accent-color: var(--go);
    }

    .check > span {
      display: grid;
      gap: 2px;
    }

    .row {
      display: flex;
      gap: 0.75rem;
      padding-block-end: 4px;
    }
  `,
})
export class GameSetupComponent implements OnInit {
  private readonly settings = inject(SettingsService);
  private readonly storage = inject(StorageService);
  private readonly router = inject(Router);

  protected readonly lengths = LENGTHS;
  protected readonly levels = LEVELS;
  protected readonly coachModes = COACH_MODES;

  protected readonly length = signal<GameLength>('tonpuusen');
  protected readonly level = signal<BotLevel>(this.settings.settings().botLevel);
  protected readonly coach = signal<CoachMode>(this.settings.coachMode());
  protected readonly fast = signal(this.settings.fastBots());
  protected readonly unfinished = signal(false);

  protected readonly setup = computed<GameSetup>(() => ({
    length: this.length(),
    botLevel: this.level(),
    coachMode: this.coach(),
    fastBots: this.fast(),
  }));

  ngOnInit(): void {
    this.storage
      .unfinishedGame()
      .then((game) => {
        this.unfinished.set(game !== undefined);
      })
      .catch(() => {
        // No storage: nothing to abandon, and the game will say why it cannot be saved.
      });
  }

  protected noteOf<T>(choices: readonly Choice<T>[], value: T): string {
    return choices.find((choice) => choice.value === value)?.note ?? '';
  }

  protected start(): void {
    void this.router.navigate(['/play'], { queryParams: setupQuery(this.setup()) });
  }
}
