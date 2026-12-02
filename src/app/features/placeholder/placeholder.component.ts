import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * A screen that has a route and is not built yet (`TASKS.md` M0.17: *"Placeholders are fine for
 * screens built later"*).
 *
 * Every route the app will have exists from S02, so links, the not-found page and the deploy's deep
 * links can be tested now. Each placeholder says what will be here and when, rather than pretending
 * to be the screen; `title`, `blurb` and `milestone` come from the route's `data`.
 */
@Component({
  selector: 'mj-placeholder',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  host: { '[attr.data-testid]': '"placeholder"' },
  template: `
    <main class="mj-page">
      <h1>{{ title() }}</h1>
      <div class="mj-card card">
        <p class="lede">{{ blurb() }}</p>
        <p class="soon" data-testid="placeholder-milestone">
          Not built yet: it arrives in {{ milestone() }}.
        </p>
        <p>
          <a class="mj-button" routerLink="/" data-testid="placeholder-home">Back to home</a>
        </p>
      </div>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    /* A Mochi card with a butter "coming" pill (D.8). */
    .card {
      display: grid;
      gap: 1rem;
    }

    .soon {
      justify-self: start;
      padding: 2px 12px;
      border-radius: 999px;
      background: var(--butter);
      color: var(--face-ink);
      font-weight: 700;
    }
  `,
})
export class PlaceholderComponent {
  /** From the route's `data` (`withComponentInputBinding`). */
  readonly title = input('');
  readonly blurb = input('');
  readonly milestone = input('a later milestone');
}
