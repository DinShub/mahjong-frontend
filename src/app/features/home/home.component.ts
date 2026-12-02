import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';

import type { GameRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { CoachFaceComponent } from '@shared/coach/coach-face.component';

/** A screen the hub links to, with what it is for. */
interface Destination {
  path: string;
  title: string;
  blurb: string;
  testId: string;
}

/**
 * Home: the practice hub (`SPEC.md` §7.1).
 *
 * **[S02] A first version.** It plays and resumes games and links to every screen; the drill types,
 * the due-for-review count and the skill snapshot arrive with the drills (M3, AC-H1, AC-H2). The
 * screens it links to that are not built yet say so, rather than not being linked.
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
            <a
              class="mj-button"
              routerLink="/play"
              [queryParams]="{ new: 1 }"
              data-testid="new-game"
            >
              Start a new one
            </a>
          </div>
        } @else {
          <p>East only, against three bots. Your game is saved as you play.</p>
          <div class="row">
            <a class="mj-button primary" routerLink="/play" data-testid="play-game">Play</a>
          </div>
        }
      </section>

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

    .play {
      display: grid;
      gap: 0.85rem;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      padding-block-end: 4px;
    }

    .destinations {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 0.85rem;
      grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    }

    /* Each destination a small Mochi card that lifts on hover and sinks on press. */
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

    .destinations a:hover {
      transform: translateY(-2px);
    }

    .destinations a:active {
      transform: translateY(2px) scale(0.98);
      box-shadow: 0 1px 0 var(--lift);
    }

    .title {
      font-weight: 800;
    }

    .blurb {
      color: var(--muted);
      font-size: 0.9rem;
    }

    footer a {
      color: var(--muted);
      display: inline-block;
      min-height: 24px;
    }
  `,
})
export class HomeComponent implements OnInit {
  private readonly storage = inject(StorageService);

  protected readonly unfinished = signal<GameRecord | null>(null);

  protected readonly destinations: Destination[] = [
    {
      path: '/drills',
      title: 'Drills',
      blurb: 'Efficiency, waits, scoring and defense problems.',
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
    // A browser with no IndexedDB still gets a working hub: it simply has nothing to resume.
    this.storage
      .unfinishedGame()
      .then((game) => {
        this.unfinished.set(game ?? null);
      })
      .catch(() => undefined);
  }
}
