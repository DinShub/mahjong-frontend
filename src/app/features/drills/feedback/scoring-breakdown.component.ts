import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { yakuIdsOf } from '@coach/scoring.js';
import type { ScoringPart, ScoringPayments, ScoringVerdict } from '@coach/verdict.js';

import { SettingsService } from '@core/settings/settings.service';

import { limitName, yakuName } from '@shared/yaku/yaku-names';

interface PartLine {
  part: ScoringPart;
  label: string;
  /** `right`, `wrong` or `not answered`, in words. */
  mark: string;
  yours: string;
  answer: string;
}

/** Payments as a sentence: who pays what. */
export function paymentsText(payments: Omit<ScoringPayments, 'total'>, dealerWon: boolean): string {
  if (payments.ron !== undefined) return `${String(payments.ron)} from the discarder`;
  if (dealerWon && payments.nonDealer !== undefined) {
    return `${String(payments.nonDealer)} from each player`;
  }
  const parts: string[] = [];
  if (payments.dealer !== undefined) parts.push(`${String(payments.dealer)} from the dealer`);
  if (payments.nonDealer !== undefined) parts.push(`${String(payments.nonDealer)} from each other`);
  return parts.length === 0 ? '—' : parts.join(', ');
}

/**
 * The hand's score, part by part (M3.7): each part the learner answered marked right or wrong on
 * its own, then the full count — the yaku with their han, the dora, the fu and where each fu came
 * from, and the payment. Graded right exactly when the points are (§6.3).
 */
@Component({
  selector: 'mj-scoring-breakdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'mj-card', '[attr.data-testid]': '"scoring-breakdown"' },
  template: `
    <h3>Part by part</h3>
    <table class="parts">
      <thead>
        <tr>
          <th scope="col">Part</th>
          <th scope="col">You</th>
          <th scope="col">Answer</th>
          <th scope="col"><span class="mj-sr-only">Mark</span></th>
        </tr>
      </thead>
      <tbody>
        @for (line of parts(); track line.part) {
          <tr [attr.data-testid]="'part-' + line.part" [attr.data-mark]="line.mark">
            <th scope="row">{{ line.label }}</th>
            <td>{{ line.yours }}</td>
            <td>{{ line.answer }}</td>
            <td
              class="mark"
              [class.right]="line.mark === 'right'"
              [class.wrong]="line.mark === 'wrong'"
            >
              {{ line.mark }}
            </td>
          </tr>
        }
      </tbody>
    </table>

    <h3>The count</h3>
    <ul class="count">
      @for (y of table().yakuman; track y) {
        <li data-testid="score-yakuman">
          <span>{{ yaku(y) }}</span
          ><b>yakuman</b>
        </li>
      }
      @for (y of table().yaku; track y.name) {
        <li>
          <span>{{ yaku(y.name) }}</span
          ><b>{{ y.han }} han</b>
        </li>
      }
      @if (table().dora > 0) {
        <li>
          <span>Dora</span><b>{{ table().dora }} han</b>
        </li>
      }
      @if (table().redDora > 0) {
        <li>
          <span>Red fives</span><b>{{ table().redDora }} han</b>
        </li>
      }
      @if (table().uraDora > 0) {
        <li>
          <span>Ura dora</span><b>{{ table().uraDora }} han</b>
        </li>
      }
      <li class="total">
        <span>Total</span><b data-testid="score-han">{{ table().han }} han</b>
      </li>
    </ul>
    @if (table().fuParts.length > 0) {
      <ul class="count">
        @for (part of table().fuParts; track $index) {
          <li>
            <span>{{ part.label }}</span
            ><b>{{ part.fu }} fu</b>
          </li>
        }
        <li class="total">
          <span>{{ table().fuRaw === table().fu ? 'Fu' : table().fuRaw + ' fu, rounded up' }}</span>
          <b data-testid="score-fu">{{ table().fu }} fu</b>
        </li>
      </ul>
    }
    <p class="pay" data-testid="score-pay">
      @if (limit(); as name) {
        <b>{{ name }}</b> ·
      }
      {{ pay() }}, {{ table().payments.total }} in all
      @if (!table().fuMatters) {
        <span class="muted">— fu does not change this payment</span>
      }
    </p>
  `,
  styles: `
    :host {
      display: grid;
      gap: 10px;
    }

    h3 {
      margin: 6px 0 0;
      font-size: 17px;
      font-weight: 800;
    }

    p {
      margin: 0;
    }

    table {
      width: 100%;
      border-collapse: collapse;
    }

    th,
    td {
      padding: 6px 8px;
      text-align: start;
      border-block-end: 2px dotted var(--dots);
    }

    thead th {
      font-size: 13px;
      color: var(--muted);
    }

    .mark {
      font-weight: 800;
      color: var(--muted);
      white-space: nowrap;
    }

    .mark.right {
      color: var(--jade);
    }

    .mark.wrong {
      color: var(--berry);
    }

    .count {
      display: grid;
      gap: 4px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .count li {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 12px;
      border-radius: 12px;
      background: var(--well);
    }

    .count li.total {
      background: var(--lilac);
      font-weight: 800;
    }

    .count b {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .muted {
      color: var(--muted);
    }
  `,
})
export class ScoringBreakdownComponent {
  private readonly settings = inject(SettingsService);

  readonly verdict = input.required<ScoringVerdict>();

  protected readonly table = computed(() => this.verdict().table);

  protected readonly pay = computed(() => paymentsText(this.table().payments, this.table().dealer));

  protected readonly limit = computed(() => {
    const name = this.table().limitName;
    return name === null ? null : limitName(name, this.settings.yakuNaming());
  });

  protected yaku(id: Parameters<typeof yakuName>[0]): string {
    return yakuName(id, this.settings.yakuNaming());
  }

  protected readonly parts = computed<PartLine[]>(() => {
    const v = this.verdict();
    const t = v.table;
    const mark = (ok: boolean | null): string =>
      ok === null ? 'not answered' : ok ? 'right' : 'wrong';
    const yakuList = (ids: readonly Parameters<typeof yakuName>[0][] | undefined): string =>
      ids === undefined
        ? '—'
        : ids.length === 0
          ? 'none'
          : ids.map((id) => this.yaku(id)).join(', ');
    return [
      {
        part: 'yaku',
        label: 'Yaku',
        mark: mark(v.parts.yaku),
        yours: yakuList(v.chosen.yaku),
        // A yakuman hand is scored by its yakuman alone, and the table keeps them apart.
        answer: yakuList(yakuIdsOf(t)),
      },
      {
        part: 'han',
        label: 'Han',
        mark: mark(v.parts.han),
        yours: v.chosen.han === undefined ? '—' : String(v.chosen.han),
        answer: String(t.han),
      },
      {
        part: 'fu',
        label: 'Fu',
        mark: v.parts.fu === null && v.chosen.fu !== undefined ? 'not counted' : mark(v.parts.fu),
        yours: v.chosen.fu === undefined ? '—' : String(v.chosen.fu),
        answer: t.fu === 0 ? '—' : String(t.fu),
      },
      {
        part: 'points',
        label: 'Payment',
        mark: mark(v.parts.points),
        yours: paymentsText(v.chosen.payments, t.dealer),
        answer: paymentsText(t.payments, t.dealer),
      },
    ];
  });
}
