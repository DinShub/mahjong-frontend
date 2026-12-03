import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';

import type { Position } from '@coach/position.js';
import type { ScoringAnswer } from '@coach/verdict.js';
import { YAKU_IDS, YAKUMAN_IDS } from '@contracts/actions';
import type { YakuId } from '@contracts/actions';

import { SettingsService } from '@core/settings/settings.service';

import { yakuName } from '@shared/yaku/yaku-names';

/** Every fu count a hand can score. */
export const FU_VALUES = [20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110] as const;

const YAKUMAN = new Set<string>(YAKUMAN_IDS);

let nextId = 0;

/** A whole number from a field, or `null` for empty or not a number. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

/**
 * The scoring answer (M3.7): the yaku, the han and the fu, each optional, and the payment, which is
 * what is graded (§6.3) — so it is the one part the form insists on. The payment fields follow the
 * win: one for a ron, two for a non-dealer's tsumo (the dealer's share and each other player's),
 * one for the dealer's tsumo (each player pays the same).
 */
@Component({
  selector: 'mj-scoring-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-testid]': '"scoring-form"' },
  template: `
    <form (submit)="submit($event)" novalidate>
      <fieldset class="yaku">
        <legend>Yaku <span class="muted">(optional)</span></legend>
        <div class="chips">
          @for (id of common; track id) {
            <label class="chip" [class.on]="yaku().has(id)">
              <input
                type="checkbox"
                [checked]="yaku().has(id)"
                [attr.data-testid]="'yaku-' + id"
                [disabled]="disabled()"
                (change)="toggleYaku(id)"
              />
              <span>{{ name(id) }}</span>
            </label>
          }
        </div>
        <details>
          <summary>Yakuman</summary>
          <div class="chips">
            @for (id of yakuman; track id) {
              <label class="chip" [class.on]="yaku().has(id)">
                <input
                  type="checkbox"
                  [checked]="yaku().has(id)"
                  [attr.data-testid]="'yaku-' + id"
                  [disabled]="disabled()"
                  (change)="toggleYaku(id)"
                />
                <span>{{ name(id) }}</span>
              </label>
            }
          </div>
        </details>
      </fieldset>

      <div class="numbers">
        <label class="field">
          <span>Han, dora included <span class="muted">(optional)</span></span>
          <input
            type="text"
            inputmode="numeric"
            autocomplete="off"
            data-testid="score-han-input"
            [value]="han()"
            [disabled]="disabled()"
            (input)="han.set($any($event.target).value)"
          />
        </label>
        <label class="field">
          <span>Fu <span class="muted">(optional)</span></span>
          <select
            data-testid="score-fu-input"
            [disabled]="disabled()"
            (change)="fu.set($any($event.target).value)"
          >
            <option value="" [selected]="fu() === ''">—</option>
            @for (value of fuValues; track value) {
              <option [value]="value" [selected]="fu() === '' + value">{{ value }}</option>
            }
          </select>
        </label>
      </div>

      <fieldset class="numbers">
        <legend>Payment</legend>
        <p class="muted base" data-testid="score-base-note">
          The base value: leave out honba and riichi sticks.
        </p>
        @for (field of payFields(); track field.key) {
          <label class="field">
            <span>{{ field.label }}</span>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              [attr.data-testid]="'pay-' + field.key"
              [attr.aria-invalid]="error() !== null && pay()[field.key] === ''"
              [attr.aria-describedby]="error() === null ? null : errorId"
              [value]="pay()[field.key]"
              [disabled]="disabled()"
              (input)="setPay(field.key, $any($event.target).value)"
            />
          </label>
        }
      </fieldset>

      @if (error(); as message) {
        <p class="error" [id]="errorId" role="alert" data-testid="score-error">{{ message }}</p>
      }

      <button
        type="submit"
        class="mj-button primary"
        data-testid="check-score"
        [disabled]="disabled()"
      >
        Check
      </button>
    </form>
  `,
  styles: `
    form {
      display: grid;
      gap: 14px;
    }

    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
      min-width: 0;
    }

    legend {
      padding: 0;
      margin-block-end: 6px;
      font-weight: 800;
    }

    .base {
      flex-basis: 100%;
      margin: 0;
      font-size: 13px;
    }

    .muted {
      color: var(--muted);
      font-weight: 500;
    }

    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      padding: 4px 12px 4px 8px;
      border-radius: 999px;
      background: var(--well);
      cursor: pointer;
      font-size: 14px;
    }

    .chip.on {
      background: var(--butter);
      color: var(--face-ink);
    }

    .chip input {
      width: 18px;
      height: 18px;
      margin: 0;
      accent-color: var(--face-ink);
    }

    details {
      margin-block-start: 8px;
    }

    summary {
      cursor: pointer;
      min-height: 24px;
      font-weight: 700;
    }

    details .chips {
      margin-block-start: 6px;
    }

    .numbers {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }

    .field {
      display: grid;
      gap: 4px;
      font-size: 14px;
    }

    .field input,
    .field select {
      width: 10rem;
      min-height: 44px;
      padding: 0 12px;
      border: 2px solid var(--line);
      border-radius: 14px;
      background: var(--well);
      color: var(--plum);
      font-size: 16px;
    }

    .field input[aria-invalid='true'] {
      border-color: var(--berry);
    }

    .error {
      margin: 0;
      color: var(--berry);
      font-weight: 700;
    }

    button {
      justify-self: start;
    }
  `,
})
export class ScoringFormComponent {
  private readonly settings = inject(SettingsService);

  readonly position = input.required<Position>();
  readonly disabled = input(false);
  readonly answer = output<ScoringAnswer>();

  protected readonly common = YAKU_IDS.filter((id) => !YAKUMAN.has(id));
  protected readonly yakuman = YAKU_IDS.filter((id) => YAKUMAN.has(id));
  protected readonly fuValues = FU_VALUES;
  protected readonly errorId = `mj-score-error-${String(++nextId)}`;

  protected readonly yaku = signal<ReadonlySet<YakuId>>(new Set());
  protected readonly han = signal('');
  protected readonly fu = signal('');
  protected readonly pay = signal<Record<'ron' | 'dealer' | 'nonDealer', string>>({
    ron: '',
    dealer: '',
    nonDealer: '',
  });
  protected readonly error = signal<string | null>(null);

  /** The payment fields this win asks for. */
  protected readonly payFields = computed<{ key: 'ron' | 'dealer' | 'nonDealer'; label: string }[]>(
    () => {
      const p = this.position();
      if (p.win === undefined || !p.win.tsumo) {
        return [{ key: 'ron', label: 'The discarder pays' }];
      }
      if (p.seat === p.dealer) return [{ key: 'nonDealer', label: 'Each player pays' }];
      return [
        { key: 'dealer', label: 'The dealer pays' },
        { key: 'nonDealer', label: 'Each other player pays' },
      ];
    },
  );

  protected name(id: YakuId): string {
    return yakuName(id, this.settings.yakuNaming());
  }

  protected toggleYaku(id: YakuId): void {
    const next = new Set(this.yaku());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.yaku.set(next);
  }

  protected setPay(key: 'ron' | 'dealer' | 'nonDealer', value: string): void {
    this.pay.update((pay) => ({ ...pay, [key]: value }));
    // The complaint was about what was there; once it is being fixed, it goes until the next Check.
    this.error.set(null);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.disabled()) return;
    const payments: ScoringAnswer['payments'] = {};
    for (const field of this.payFields()) {
      const value = wholeNumber(this.pay()[field.key]);
      if (value === null) {
        this.error.set(`${field.label}: enter the points as a whole number.`);
        return;
      }
      payments[field.key] = value;
    }
    const han = this.han().trim() === '' ? undefined : wholeNumber(this.han());
    if (han === null) {
      this.error.set('Han: enter a whole number, or leave it empty.');
      return;
    }
    this.error.set(null);
    const yaku = [...this.yaku()];
    const fu = this.fu() === '' ? undefined : Number(this.fu());
    this.answer.emit({
      ...(yaku.length > 0 ? { yaku } : {}),
      ...(han === undefined ? {} : { han }),
      ...(fu === undefined ? {} : { fu }),
      payments,
    });
  }
}
