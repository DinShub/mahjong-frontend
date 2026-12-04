import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import type { PlayerInfo, Wind } from '@contracts/actions';
import type { ConnectionState } from '@contracts/views';

import { AnimateInDirective } from '@shared/motion/animate-in.directive';

import { WIND_KANJI, WIND_NAME } from '../state/seat-position';

const ORDINAL = ['', '1st', '2nd', '3rd', '4th'];

/**
 * Who is sitting here: Mochi's upright nameplate (D.5, docs/08 §2).
 *
 * It sits in a corner of the tray and is **not** rotated with its seat — text that turns with its
 * seat ends up sideways or upside down. It shows the seat wind (kanji, on a pastel avatar), the
 * score, the placing, the player's name and, for the dealer, a `dealer` label in text. Bots are
 * always labelled (`docs/10-bots.md` §5).
 *
 * Whose turn it is and who is in riichi come first in reading priority (docs/08 §5), and both are a
 * shape as well as a colour: the active plate gets a ring, a riichi plate a second ring and a
 * `riichi` tag in words. The deadline ring, when there is one, sits on the avatar.
 */
@Component({
  selector: 'mj-nameplate',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AnimateInDirective],
  host: {
    class: 'mj-nameplate',
    role: 'group',
    '[class.active]': 'active()',
    '[class.riichi]': 'riichi()',
    '[attr.aria-label]': 'label()',
    '[attr.data-testid]': 'testId()',
    '[attr.data-connection]': 'connection()',
    '[attr.data-wind]': 'wind()',
  },
  template: `
    <span class="avatar" aria-hidden="true">
      <!-- UX-08: a ring at 0 (time up) is still a ring; \`@if (progress(); as …)\` dropped it. -->
      @if (progress() !== null) {
        <svg class="ring" viewBox="0 0 44 44" data-testid="turn-ring">
          <circle class="track" cx="22" cy="22" r="19" />
          <circle
            class="bar"
            cx="22"
            cy="22"
            r="19"
            [attr.stroke-dasharray]="circumference"
            [attr.stroke-dashoffset]="circumference * (1 - (progress() ?? 0))"
            [class.urgent]="(progress() ?? 0) < 0.25"
          />
        </svg>
      }
      {{ windKanji() }}
    </span>

    <span class="score">
      <span class="value" [attr.data-testid]="scoreTestId()">{{ score() }}</span>
      @if (placing() > 0) {
        <small class="placing" [attr.data-testid]="testId() + '-placing'">{{
          ordinal(placing())
        }}</small>
      }
      @if (delta(); as change) {
        <span
          class="delta"
          [class.negative]="change < 0"
          [attr.data-testid]="testId() + '-delta'"
          mjAnimateIn="score"
          >{{ change > 0 ? '+' : '' }}{{ change }}</span
        >
      }
    </span>

    <span class="who">
      <span class="name" [attr.data-testid]="testId() + '-name'">{{ player().displayName }}</span>
      @if (dealer()) {
        <span class="dealer" data-testid="dealer-label">dealer</span>
      }
    </span>

    <span class="tags">
      @if (player().isBot) {
        <span class="tag" data-testid="bot-tag">bot</span>
      }
      @if (connection() === 'disconnected') {
        <span class="tag">offline</span>
      }
      @if (connection() === 'bot') {
        <span class="tag" data-testid="taken-over">played by bot</span>
      }
      @if (riichi()) {
        <span class="tag riichi-tag" data-testid="riichi-tag">riichi</span>
      }
    </span>
  `,
  styles: `
    /* A raised card on the tray rim's own green edge (prototype .plate). */
    :host {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      grid-template-rows: auto auto auto;
      align-items: center;
      column-gap: 8px;
      row-gap: 2px;
      padding: 8px 12px 8px 8px;
      border-radius: 22px;
      background: var(--card);
      box-shadow: 0 4px 0 var(--tray-rim);
      color: var(--plum);
      line-height: 1.3;
    }

    /* Whose turn: a butter ring. Riichi: a second, coral ring outside it, and the tag in words. */
    :host(.active) {
      box-shadow:
        0 0 0 3px var(--butter),
        0 4px 0 3px var(--tray-rim);
    }

    :host(.riichi) {
      box-shadow:
        0 0 0 3px var(--riichi),
        0 4px 0 3px var(--tray-rim);
    }

    :host(.active.riichi) {
      box-shadow:
        0 0 0 3px var(--butter),
        0 0 0 6px var(--riichi),
        0 4px 0 6px var(--tray-rim);
    }

    .avatar {
      position: relative;
      grid-row: 1;
      grid-column: 1;
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border-radius: 12px;
      background: var(--av-0);
      color: var(--face-ink);
      font-size: 16px;
      font-weight: 800;
    }

    :host([data-wind='1']) .avatar {
      background: var(--av-1);
    }
    :host([data-wind='2']) .avatar {
      background: var(--av-2);
    }
    :host([data-wind='3']) .avatar {
      background: var(--av-3);
    }

    .ring {
      position: absolute;
      inset: -5px;
      width: 44px;
      height: 44px;
      rotate: -90deg;
    }

    .track {
      fill: none;
      stroke: var(--dots);
      stroke-width: 3;
    }

    .bar {
      fill: none;
      stroke: var(--butter);
      stroke-width: 3;
      stroke-linecap: round;
    }

    .bar.urgent {
      stroke: var(--berry);
    }

    .score {
      grid-row: 1;
      grid-column: 2;
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      column-gap: 6px;
      font-variant-numeric: tabular-nums;
    }

    .value {
      font-size: 17px;
      font-weight: 800;
    }

    .placing {
      font-size: 13px;
      font-weight: 500;
      color: var(--muted);
    }

    .delta {
      font-size: 13px;
      font-weight: 800;
      color: var(--jade);
    }

    .delta.negative {
      color: var(--berry);
    }

    .who {
      grid-row: 2;
      grid-column: 1 / -1;
      display: flex;
      align-items: baseline;
      gap: 6px;
      min-width: 0;
      padding-inline-start: 4px;
      font-size: 13px;
      color: var(--muted);
    }

    .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .dealer {
      flex: none;
      color: var(--butter);
      font-weight: 800;
    }

    .tags {
      grid-row: 3;
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding-inline-start: 2px;
    }

    .tags:not(:has(.tag)) {
      display: none;
    }

    .tag {
      padding: 0 8px;
      border-radius: 999px;
      background: var(--lilac);
      color: var(--plum);
      font-size: 12px;
      font-weight: 700;
      line-height: 1.6;
    }

    .tag.riichi-tag {
      background: var(--riichi);
      color: var(--riichi-ink);
      font-weight: 800;
    }
  `,
})
export class NameplateComponent {
  readonly player = input.required<PlayerInfo>();
  readonly wind = input.required<Wind>();
  readonly score = input(0);
  /** 1–4, or 0 to hide it. */
  readonly placing = input(0);
  readonly dealer = input(false);
  /** A score change being shown, or `null`. */
  readonly delta = input<number | null>(null);
  readonly connection = input<ConnectionState>('online');
  readonly active = input(false);
  readonly riichi = input(false);
  /** `1` → full ring, `0` → out of time. `null` hides it. */
  readonly progress = input<number | null>(null);
  readonly testId = input('nameplate');
  /** The score's own test id: `score-value-<pos>`, which the reload test reads. */
  readonly scoreTestId = input<string | null>(null);

  protected readonly circumference = 2 * Math.PI * 19;

  protected readonly windKanji = computed(() => WIND_KANJI[this.wind()] ?? '');
  protected readonly windName = computed(() => WIND_NAME[this.wind()] ?? '');

  /** What the group is called: who, which wind, and the two states that matter most (docs/08 §5). */
  protected readonly label = computed(() =>
    [
      this.player().displayName,
      `${this.windName()} seat`,
      ...(this.dealer() ? ['dealer'] : []),
      `${String(this.score())} points`,
      ...(this.riichi() ? ['in riichi'] : []),
      ...(this.active() ? ['to play'] : []),
    ].join(', '),
  );

  protected ordinal(place: number): string {
    return ORDINAL[place] ?? String(place);
  }
}
