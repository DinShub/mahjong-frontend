import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';

import { isFault } from '@coach/verdict.js';

import type { DecisionRecord, GameRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { LENGTH_WORDS } from '@features/game/setup/setup-options';

import { FocusTrapDirective } from '@shared/a11y/focus-trap.directive';
import { BackLinkComponent } from '@shared/nav/back-link.component';

const STATUS_WORDS: Readonly<Record<GameRecord['status'], string>> = {
  in_progress: 'In progress',
  finished: 'Finished',
  abandoned: 'Abandoned',
};

const ORDINAL = ['', '1st', '2nd', '3rd', '4th'];

interface GameRow {
  game: GameRecord;
  status: string;
  length: string;
  practice: boolean;
  /** Your placing, once the game is over. */
  place: string | null;
  graded: number;
  faults: number;
}

/**
 * Games (M4.6, `SPEC.md` §7.4, §5.4): every game kept in this browser, newest first, each with what
 * it was, how it went and how many of your decisions the coach marked — and a way into its review,
 * or back into it if it is still being played. It replaces the old profile's history.
 *
 * **Deleting a game keeps its cards** (AC-R5): a card carries its own position, and a mistake worth
 * practising does not stop being one because the game it came from was tidied away.
 */
@Component({
  selector: 'mj-games',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLinkComponent, FocusTrapDirective, RouterLink],
  host: {
    '[attr.data-testid]': '"games"',
    '(window:keydown.escape)': 'confirming.set(null)',
  },
  template: `
    <main class="mj-page">
      <header class="top">
        <mj-back-link />
        <h1 tabindex="-1">Games</h1>
        <p class="lede">
          Every game you have played here. Review one to see every decision graded.
        </p>
      </header>

      @if (failed(); as message) {
        <p class="mj-card" role="alert" data-testid="games-failed">
          Your games could not be read: {{ message }}
        </p>
      } @else if (!loaded()) {
        <p class="muted" data-testid="games-loading">Reading your games…</p>
      } @else if (rows().length === 0) {
        <section class="mj-card empty" data-testid="games-empty">
          <p>No games yet. Play one and it is listed here, with its review.</p>
          <a class="mj-button primary" routerLink="/play/new">Play</a>
        </section>
      } @else {
        <ul class="games">
          @for (row of rows(); track row.game.id) {
            <li class="mj-card game" data-testid="game-row" [attr.data-game-id]="row.game.id">
              <div class="what">
                <b class="when">{{ date(row.game.createdAt) }}</b>
                <span class="tags">
                  <span class="tag">{{ row.length }}</span>
                  <span class="tag" [class.live]="row.game.status === 'in_progress'">{{
                    row.status
                  }}</span>
                  @if (row.practice) {
                    <span class="tag practice" data-testid="game-practice">practice</span>
                  }
                </span>
              </div>
              <div class="how muted">
                @if (row.place; as place) {
                  <span data-testid="game-place">You came {{ place }}</span>
                }
                <span data-testid="game-graded">
                  @if (row.graded === 0) {
                    No graded decisions
                  } @else {
                    {{ row.graded }} graded ·
                    {{
                      row.faults === 0
                        ? 'no mistakes'
                        : row.faults + (row.faults === 1 ? ' slip' : ' slips')
                    }}
                  }
                </span>
              </div>
              <div class="actions">
                @if (row.game.status === 'in_progress') {
                  <a class="mj-button primary" routerLink="/play" data-testid="game-resume"
                    >Resume</a
                  >
                } @else {
                  <a
                    class="mj-button primary"
                    [routerLink]="['/review', row.game.id]"
                    data-testid="game-review"
                    >Review</a
                  >
                }
                <button
                  type="button"
                  class="mj-button"
                  data-testid="game-delete"
                  [attr.aria-label]="'Delete the game of ' + date(row.game.createdAt)"
                  (click)="confirming.set(row.game)"
                >
                  Delete
                </button>
              </div>
            </li>
          }
        </ul>
      }

      @if (confirming(); as game) {
        <div class="scrim" aria-hidden="true" (click)="confirming.set(null)"></div>
        <div
          class="modal mj-card"
          mjFocusTrap
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="mj-delete-title"
          aria-describedby="mj-delete-body"
          data-testid="delete-confirm"
        >
          <h2 id="mj-delete-title">Delete this game?</h2>
          <p id="mj-delete-body">
            The game and its review go. The cards its mistakes made stay in My mistakes.
          </p>
          <div class="row">
            <button
              type="button"
              class="mj-button danger"
              data-testid="delete-yes"
              (click)="remove(game)"
            >
              Delete
            </button>
            <button
              type="button"
              class="mj-button"
              data-testid="delete-no"
              data-autofocus
              (click)="confirming.set(null)"
            >
              Keep it
            </button>
          </div>
        </div>
      }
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

    .games {
      display: grid;
      gap: 12px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .game {
      display: grid;
      gap: 8px;
    }

    .what {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .tags {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .tag {
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--well);
      font-size: 13px;
      font-weight: 700;
    }

    .tag.live {
      background: var(--jade-soft);
      color: var(--jade);
    }

    .tag.practice {
      background: var(--butter);
      color: var(--face-ink);
    }

    .how {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 14px;
    }

    .muted {
      color: var(--muted);
      font-size: 14px;
    }

    .actions,
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .empty {
      display: grid;
      gap: 12px;
      justify-items: start;
    }

    .scrim {
      position: fixed;
      inset: 0;
      z-index: 40;
      background: var(--scrim);
    }

    .modal {
      position: fixed;
      inset-block-start: 50%;
      inset-inline-start: 50%;
      z-index: 41;
      width: min(92vw, 420px);
      translate: -50% -50%;
    }

    .modal h2 {
      margin: 0 0 8px;
    }
  `,
})
export class GamesComponent implements OnInit {
  private readonly storage = inject(StorageService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly games = signal<GameRecord[]>([]);
  private readonly decisions = signal<DecisionRecord[]>([]);
  protected readonly loaded = signal(false);
  protected readonly failed = signal<string | null>(null);
  /** The game whose delete is being confirmed. */
  protected readonly confirming = signal<GameRecord | null>(null);

  protected readonly rows = computed<GameRow[]>(() => {
    const byGame = new Map<string, DecisionRecord[]>();
    for (const decision of this.decisions()) {
      const list = byGame.get(decision.gameId) ?? [];
      list.push(decision);
      byGame.set(decision.gameId, list);
    }
    return this.games().map((game) => {
      const decisions = byGame.get(game.id) ?? [];
      const graded = decisions.filter((d) => d.verdict !== null);
      const mine = game.result?.placements.find((p) => p.seat === game.humanSeat);
      return {
        game,
        status: STATUS_WORDS[game.status],
        length: LENGTH_WORDS[game.config.length],
        practice: game.takebacks > 0,
        place: mine === undefined ? null : (ORDINAL[mine.place] ?? null),
        graded: graded.length,
        faults: graded.filter((d) => isFault(d.verdict!.grade)).length,
      };
    });
  });

  ngOnInit(): void {
    void this.load();
  }

  protected date(at: number): string {
    return new Date(at).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  protected async remove(game: GameRecord): Promise<void> {
    this.confirming.set(null);
    const at = this.games().findIndex((g) => g.id === game.id);
    try {
      await this.storage.deleteGame(game.id);
      this.games.update((games) => games.filter((g) => g.id !== game.id));
      this.decisions.update((decisions) => decisions.filter((d) => d.gameId !== game.id));
      // The row with focus has gone: keep the keyboard's place in the list — the next row's
      // Delete, else the last one's, else the page's heading (S06 review, C9).
      afterNextRender(
        () => {
          const root = this.host.nativeElement;
          const deletes = root.querySelectorAll<HTMLElement>('[data-testid="game-delete"]');
          const target = deletes[Math.min(at, deletes.length - 1)] ?? root.querySelector('h1');
          target?.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      this.failed.set(error instanceof Error ? error.message : String(error));
    }
  }

  private async load(): Promise<void> {
    try {
      const [games, decisions] = await Promise.all([
        this.storage.listGames(),
        this.storage.allDecisions(),
      ]);
      this.games.set(games);
      this.decisions.set(decisions);
    } catch (error) {
      this.failed.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.loaded.set(true);
    }
  }
}
