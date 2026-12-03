import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';

import { parseMelds, parsePond, parseTiles } from '@coach/notation.js';
import { windName } from '@coach/position.js';
import type { Position } from '@coach/position.js';
import type { DiscardWire, MeldWire, Seat } from '@contracts/actions';
import { doraFromIndicatorKind, kindToStr, tileStrToKind } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { SettingsService } from '@core/settings/settings.service';

import { DoraStripComponent } from '@features/game/render/dora-strip.component';
import { HandComponent } from '@features/game/render/hand.component';
import type { HandTile } from '@features/game/render/hand.component';
import { MeldsComponent } from '@features/game/render/melds.component';
import { PondComponent } from '@features/game/render/pond.component';
import { doraKinds } from '@features/game/state/dora';

import { TileComponent } from '@shared/tiles/tile.component';
import { tileName } from '@shared/tiles/tile-names';

/** One seat as the board draws it. */
interface SeatPanel {
  seat: Seat;
  wind: string;
  /** Where it sits from the learner: right, across, left — or you. */
  where: string;
  score: number;
  riichi: boolean;
  pond: DiscardWire[];
  melds: MeldWire[];
}

const WHERE = ['you', 'right', 'across', 'left'] as const;

/**
 * A position, on a page (M3.3, E7): the learner's hand, melds and pond, every other seat's pond,
 * melds, score and riichi, the dora indicators, the round and the seat winds.
 *
 * It is the game's own render pieces — hand, pond, melds, dora strip — laid out as a page instead
 * of a table: the table is a fixed stage scaled to the screen, which on a phone makes a 14-tile
 * hand a row of thumbnails. Here the hand wraps onto a second row instead, and the seats stack.
 * Seats are named the way players talk about them: by wind, and by where they sit from you.
 *
 * It draws what it is given and reports taps on the hand; what a tap means is the drill's.
 */
@Component({
  selector: 'mj-position-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DoraStripComponent, HandComponent, MeldsComponent, PondComponent, TileComponent],
  host: { class: 'mj-position-board', '[attr.data-testid]': '"position-board"' },
  template: `
    <div class="facts" data-testid="board-facts">
      <p class="round">
        <b data-testid="board-round">{{ roundName() }}</b>
        @if (position().honba > 0) {
          <span>· {{ position().honba }} honba</span>
        }
        @if (position().riichiSticks > 0) {
          <span>· {{ position().riichiSticks }} riichi on the table</span>
        }
        <span>· {{ position().wallRemaining }} tiles left</span>
      </p>
      <div class="dora">
        <mj-dora-strip [indicators]="position().doraIndicators" />
        <p data-testid="board-dora">Dora: {{ doraNames() }}</p>
      </div>
    </div>

    <ul class="seats" aria-label="The other players">
      @for (panel of others(); track panel.seat) {
        <li class="seat" [attr.data-testid]="'board-seat-' + panel.where">
          <p class="who">
            <b>{{ panel.wind }}</b>
            <span class="where">{{ panel.where }}</span>
            <span class="score">{{ panel.score }}</span>
            @if (panel.riichi) {
              <span class="riichi" data-testid="board-riichi">riichi</span>
            }
          </p>
          @if (panel.melds.length > 0) {
            <mj-melds
              [melds]="panel.melds"
              [owner]="panel.seat"
              size="opponent"
              [testId]="'board-melds-' + panel.where"
            />
          }
          <mj-pond [discards]="panel.pond" [testId]="'board-pond-' + panel.where" />
          @if (panel.pond.length === 0) {
            <p class="empty">No discards yet.</p>
          }
        </li>
      }
    </ul>

    <section class="me" aria-label="You" data-testid="board-seat-you">
      <p class="who">
        <b data-testid="board-you">You: {{ me().wind }}</b>
        @if (position().seat === position().dealer) {
          <span class="where">dealer</span>
        }
        <span class="score">{{ me().score }}</span>
        @if (me().riichi) {
          <span class="riichi">riichi</span>
        }
      </p>
      @if (me().pond.length > 0) {
        <mj-pond [discards]="me().pond" testId="board-pond-you" />
      }
      <div class="hand-row">
        <mj-hand
          [hand]="hand()"
          [drawn]="position().drawn"
          [interactive]="interactive()"
          [picks]="picks()"
          [betterTile]="betterTile()"
          [doraKinds]="dora()"
          [wrap]="true"
          size="hand"
          label="your hand"
          testId="board-hand"
          (pick)="pick.emit($event)"
        />
        @if (me().melds.length > 0) {
          <mj-melds [melds]="me().melds" [owner]="position().seat" testId="board-melds-you" />
        }
      </div>
      @if (position().win; as win) {
        <p class="win" data-testid="board-win">
          <span>{{ win.tsumo ? 'Won by tsumo on' : 'Won by ron on' }}</span>
          <mj-tile [tile]="win.tile" size="meld" testId="board-win-tile" />
          <span>{{ winNote() }}</span>
        </p>
      }
    </section>
  `,
  styles: `
    :host {
      display: grid;
      gap: 14px;
    }

    p {
      margin: 0;
    }

    .facts {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px 18px;
      padding: 12px 16px;
      border-radius: 22px;
      background: var(--well);
    }

    .round {
      display: flex;
      flex-wrap: wrap;
      gap: 0 6px;
    }

    .round span,
    .dora p {
      color: var(--muted);
    }

    .dora {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .seats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(13.5rem, 1fr));
      gap: 12px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .seat,
    .me {
      display: grid;
      gap: 8px;
      align-content: start;
      padding: 12px 14px;
      border-radius: 22px;
      background: var(--well);
    }

    .me {
      background: var(--lilac);
      gap: 12px;
    }

    .who {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 8px;
    }

    .where {
      color: var(--muted);
    }

    .score {
      margin-inline-start: auto;
      font-variant-numeric: tabular-nums;
    }

    .riichi {
      padding: 0 8px;
      border-radius: 999px;
      background: var(--riichi);
      color: var(--riichi-ink);
      font-size: 13px;
      font-weight: 800;
    }

    .empty {
      color: var(--muted);
      font-size: 13px;
    }

    .hand-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 12px 18px;
    }

    .win {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      font-weight: 700;
    }
  `,
})
export class PositionBoardComponent {
  private readonly settings = inject(SettingsService);

  readonly position = input.required<Position>();
  /** Whether the hand's tiles can be tapped. */
  readonly interactive = input(false);
  /** Ordered picks, numbered on the hand (the defense drill). */
  readonly picks = input<readonly TileStr[]>([]);
  /** The coach's better cut, ringed on the hand (the efficiency drill's feedback). */
  readonly betterTile = input<TileStr | null>(null);

  readonly pick = output<HandTile>();

  protected readonly hand = computed(() => parseTiles(this.position().hand));
  protected readonly dora = computed(() => doraKinds(this.position().doraIndicators));

  protected readonly roundName = computed(() => {
    const p = this.position();
    return `${['East', 'South', 'West', 'North'][p.round]!} ${String(p.kyoku)}`;
  });

  protected readonly doraNames = computed(() =>
    this.position()
      .doraIndicators.map((indicator) =>
        tileName(
          kindToStr(doraFromIndicatorKind(tileStrToKind(indicator))),
          this.settings.tileNaming(),
        ),
      )
      .join(', '),
  );

  private readonly panels = computed<SeatPanel[]>(() => {
    const p = this.position();
    return p.seats.map((s, index) => {
      const seat = index as Seat;
      return {
        seat,
        wind: windName(seat, p.dealer),
        where: WHERE[(seat - p.seat + 4) % 4]!,
        score: s.score,
        riichi: s.riichi,
        pond: parsePond(s.pond),
        melds: parseMelds(s.melds),
      };
    });
  });

  /** Right, across, left: the order play goes round from you. */
  protected readonly others = computed(() => {
    const p = this.position();
    return [1, 2, 3].map((step) => this.panels()[(p.seat + step) % 4]!);
  });

  protected readonly me = computed(() => this.panels()[this.position().seat]!);

  protected readonly winNote = computed(() => {
    const win = this.position().win;
    if (win === undefined) return '';
    const notes: string[] = [];
    if (win.riichi === 'double') notes.push('double riichi');
    else if (win.riichi === 'riichi') notes.push('in riichi');
    if (win.ippatsu === true) notes.push('ippatsu');
    if (win.haitei === true) notes.push('the last tile from the wall');
    if (win.houtei === true) notes.push('the last discard');
    if (win.rinshan === true) notes.push('a dead-wall draw');
    if (win.chankan === true) notes.push('robbing a kan');
    if (win.uraIndicators.length > 0) {
      const ura = win.uraIndicators.map((t) => tileName(t, this.settings.tileNaming()));
      notes.push(`ura indicators ${ura.join(', ')}`);
    }
    return notes.length === 0 ? '' : `· ${notes.join(' · ')}`;
  });
}
