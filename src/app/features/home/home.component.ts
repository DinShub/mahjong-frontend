import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';

import { DRILL_TYPES } from '@coach/drill.js';
import type { DrillType } from '@coach/drill.js';
import { SNAPSHOT_WINDOW } from '@coach/skill.js';
import type { SkillLine } from '@coach/skill.js';
import { percentOf } from '@coach/study.js';

import type { GameRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { DrillService } from '@features/drills/drill.service';
import {
  DRILL_BLURBS,
  DRILL_TITLES,
  MAX_REVIEW,
  sessionQuery,
} from '@features/drills/session-spec';

import { CoachFaceComponent } from '@shared/coach/coach-face.component';

/** A screen the hub links to, with what it is for. */
interface Destination {
  path: string;
  title: string;
  blurb: string;
  testId: string;
}

/** How many recent games the hub lists. */
const RECENT_GAMES = 3;

const STATUS_WORDS: Readonly<Record<GameRecord['status'], string>> = {
  in_progress: 'in progress',
  finished: 'finished',
  abandoned: 'abandoned',
};

/**
 * Home: the practice hub (`SPEC.md` §7.1, M3.10, M3.11).
 *
 * **Due for review** (the exact count of SRS cards due, and one button that starts a session of
 * exactly those, AC-H2), **Drills** (each type one tap from a session), **Play a game**, **Recent
 * games**, and the **skill snapshot** — accuracy per drill type over its last 50 answers.
 *
 * Every part has a zero state, because a first visit is all zeros (AC-H1): nothing due says how
 * cards are made, no games says how to start one, no answers says where they come from. Every
 * button leads to a screen that works. A browser that refuses IndexedDB gets the same zero hub.
 */
@Component({
  selector: 'mj-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CoachFaceComponent, RouterLink],
  host: { '[attr.data-testid]': '"home"' },
  template: `
    <main class="mj-page">
      <header class="hero">
        <mj-coach-face />
        <div class="hero-text">
          <h1>Mahjong Trainer</h1>
          <p class="lede">Riichi practice against three bots, judged by a rules engine.</p>
        </div>
      </header>

      <section class="mj-card due" aria-labelledby="mj-home-due" data-testid="home-due">
        <h2 id="mj-home-due">Due for review</h2>
        @if (due() > 0) {
          <p>
            <b class="count" data-testid="due-count">{{ due() }}</b>
            {{ due() === 1 ? 'card is' : 'cards are' }} due: problems you missed, back on their day.
          </p>
          <div class="row">
            <a
              class="mj-button primary"
              routerLink="/drills/play"
              [queryParams]="reviewQuery()"
              data-testid="review-due"
              >Review {{ reviewLength() }}</a
            >
          </div>
        } @else {
          <p data-testid="due-empty">
            Nothing is due. A wrong drill answer becomes a card, and it comes back here the next
            day.
          </p>
        }
      </section>

      <section class="mj-card" aria-labelledby="mj-home-drills" data-testid="home-drills">
        <h2 id="mj-home-drills">Drills</h2>
        <ul class="types">
          @for (type of types; track type) {
            <li>
              <a
                routerLink="/drills/play"
                [queryParams]="drillQuery(type)"
                [attr.data-testid]="'drill-' + type"
              >
                <span class="title">{{ titles[type] }}</span>
                <span class="blurb">{{ blurbs[type] }}</span>
              </a>
            </li>
          }
        </ul>
        <p>
          <a routerLink="/drills" class="more" data-testid="drill-options"
            >Mixed, harder, from your mistakes or a curated set</a
          >
        </p>
      </section>

      <section class="play mj-card" aria-labelledby="mj-home-play">
        <h2 id="mj-home-play">Play a game</h2>
        @if (unfinished(); as game) {
          <p data-testid="resume-note">
            You have a game in progress, {{ game.actions.length }} moves in. It picks up exactly
            where you left it.
          </p>
          <div class="row">
            <a class="mj-button primary" routerLink="/play" data-testid="resume-game"
              >Resume game</a
            >
            <a class="mj-button" routerLink="/play/new" data-testid="new-game"> Start a new one </a>
          </div>
        } @else {
          <p>
            You against three bots: choose the length, the bots and how the coach helps. Your game
            is saved as you play.
          </p>
          <div class="row">
            <a class="mj-button primary" routerLink="/play/new" data-testid="play-game">Play</a>
          </div>
        }
      </section>

      <div class="pair">
        <section class="mj-card" aria-labelledby="mj-home-recent" data-testid="home-recent">
          <h2 id="mj-home-recent">Recent games</h2>
          @if (recent().length > 0) {
            <ul class="recent">
              @for (game of recent(); track game.id) {
                <li data-testid="recent-game">
                  <!-- M4.6: a finished game opens its review; the one in progress resumes. -->
                  @if (game.status === 'in_progress') {
                    <a routerLink="/play">{{ date(game.createdAt) }}</a>
                  } @else {
                    <a [routerLink]="['/review', game.id]">{{ date(game.createdAt) }}</a>
                  }
                  <span class="muted">{{ statusOf(game) }} · {{ game.actions.length }} moves</span>
                </li>
              }
            </ul>
            <p><a routerLink="/games" data-testid="all-games">Every game</a></p>
          } @else {
            <p data-testid="recent-empty">No games yet. Play one, and it is listed here.</p>
          }
        </section>

        <section class="mj-card" aria-labelledby="mj-home-skill" data-testid="home-skill">
          <h2 id="mj-home-skill">Skill snapshot</h2>
          @if (answered() > 0) {
            <p class="muted">Right answers, over the last {{ window }} of each drill.</p>
            <ul class="skill">
              @for (line of skill(); track line.type) {
                <li [attr.data-testid]="'skill-' + line.type">
                  <span>{{ titles[line.type] }}</span>
                  @if (line.accuracy === null) {
                    <span class="muted">no answers yet</span>
                  } @else {
                    <span
                      ><b>{{ percent(line.correct, line.answered) }}</b>
                      <span class="muted"> · {{ line.correct }} of {{ line.answered }}</span></span
                    >
                  }
                </li>
              }
            </ul>
          } @else {
            <p data-testid="skill-empty">
              No drill answers yet. Answer a few, and your accuracy for each kind shows here.
            </p>
          }
        </section>
      </div>

      <nav aria-label="Everything else">
        <ul class="destinations">
          @for (destination of destinations; track destination.path) {
            <li>
              <a [routerLink]="destination.path" [attr.data-testid]="destination.testId">
                <span class="title">{{ destination.title }}</span>
                <span class="blurb">{{ destination.blurb }}</span>
              </a>
            </li>
          }
        </ul>
      </nav>

      <footer>
        <a routerLink="/privacy" data-testid="privacy-link">Privacy</a>
      </footer>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    /* The coach says hello: the tile-faced coach beside the title (A22). */
    .hero {
      display: flex;
      align-items: center;
      gap: 1.25rem;
    }

    .hero-text {
      display: grid;
      gap: 0.4rem;
    }

    .mj-card {
      display: grid;
      gap: 0.85rem;
      align-content: start;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      padding-block-end: 4px;
    }

    .count {
      font-size: 1.6rem;
      font-variant-numeric: tabular-nums;
    }

    .types,
    .destinations,
    .recent,
    .skill {
      list-style: none;
      margin: 0;
      padding: 0;
    }

    .types {
      display: grid;
      gap: 0.6rem;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    }

    .destinations {
      display: grid;
      gap: 0.85rem;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    }

    /* Each destination a small Mochi card that lifts on hover and sinks on press. */
    .types a,
    .destinations a {
      display: grid;
      gap: 0.2rem;
      min-height: 44px;
      padding: 0.95rem 1.15rem;
      border-radius: 22px;
      background: var(--card);
      box-shadow: 0 4px 0 var(--lift);
      color: var(--plum);
      text-decoration: none;
      transition: transform 140ms var(--spring);
    }

    .types a {
      background: var(--well);
    }

    .types a:hover,
    .destinations a:hover {
      transform: translateY(-2px);
    }

    .types a:active,
    .destinations a:active {
      transform: translateY(2px) scale(0.98);
      box-shadow: 0 1px 0 var(--lift);
    }

    .title {
      font-weight: 800;
    }

    .blurb,
    .muted {
      color: var(--muted);
      font-size: 0.9rem;
    }

    .pair {
      display: grid;
      gap: 1.25rem;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    }

    .recent,
    .skill {
      display: grid;
      gap: 0.4rem;
    }

    .recent li,
    .skill li {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0 0.75rem;
    }

    .skill b {
      font-variant-numeric: tabular-nums;
    }

    footer a {
      color: var(--muted);
      display: inline-block;
      min-height: 24px;
    }

    /* [M6.6] A link on a line of its own is a target, not a word in a sentence: 24 px (A11Y-06). */
    .more {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
    }
  `,
})
export class HomeComponent implements OnInit {
  private readonly storage = inject(StorageService);
  private readonly drills = inject(DrillService);

  protected readonly types = DRILL_TYPES;
  protected readonly titles = DRILL_TITLES;
  protected readonly blurbs = DRILL_BLURBS;
  protected readonly window = SNAPSHOT_WINDOW;

  protected readonly unfinished = signal<GameRecord | null>(null);
  protected readonly due = signal(0);
  protected readonly recent = signal<GameRecord[]>([]);
  protected readonly skill = signal<SkillLine[]>([]);
  protected readonly answered = computed(() =>
    this.skill().reduce((sum, line) => sum + line.answered, 0),
  );

  /**
   * The cards due, in one session (AC-H2): all of them, up to the longest review a session takes
   * (`MAX_REVIEW`, 200). After a long absence that is the 200 that have waited longest; the rest
   * stay due for the next one.
   */
  protected readonly reviewLength = computed(() => Math.min(MAX_REVIEW, Math.max(1, this.due())));

  protected readonly reviewQuery = computed(() =>
    sessionQuery({ source: 'mistakes', type: 'mixed', length: this.reviewLength() }),
  );

  protected readonly destinations: Destination[] = [
    {
      path: '/drills',
      title: 'Drills',
      blurb: 'Every drill option: sources, difficulty, length.',
      testId: 'to-drills',
    },
    { path: '/games', title: 'Games', blurb: 'Every game you have played.', testId: 'to-games' },
    {
      path: '/progress',
      title: 'Progress',
      blurb: 'Accuracy per skill, and what to work on next.',
      testId: 'to-progress',
    },
    {
      path: '/settings',
      title: 'Settings',
      blurb: 'Tiles, sound, motion, bots.',
      testId: 'to-settings',
    },
  ];

  ngOnInit(): void {
    // Each part reads on its own and fails on its own: a browser with no IndexedDB still gets a
    // working hub, all zero states.
    this.storage
      .unfinishedGame()
      .then((game) => {
        this.unfinished.set(game ?? null);
      })
      .catch(() => undefined);
    this.storage
      .listGames()
      .then((games) => {
        this.recent.set(games.slice(0, RECENT_GAMES));
      })
      .catch(() => undefined);
    this.drills
      .due()
      .then((cards) => {
        this.due.set(cards.length);
      })
      .catch(() => undefined);
    this.drills
      .snapshot()
      .then((lines) => {
        this.skill.set(lines);
      })
      .catch(() => undefined);
  }

  /** A generated session of one type, at the default difficulty and length. */
  protected drillQuery(type: DrillType): Record<string, string> {
    return sessionQuery({
      source: 'generated',
      type,
      difficulty: 'normal',
      length: 10,
      seed: null,
    });
  }

  /**
   * From the counts, not the ratio: `Math.round(0.575 * 100)` is 57, because 0.575 is just under
   * itself in binary. **[S08]** The same helper as Progress, so the two screens agree (23 of 40 is
   * 58% on both).
   */
  protected percent(correct: number, answered: number): string {
    return percentOf(correct, answered);
  }

  protected date(at: number): string {
    return new Date(at).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected statusOf(game: GameRecord): string {
    return STATUS_WORDS[game.status];
  }
}
