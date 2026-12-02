import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { CoachFaceComponent } from '@shared/coach/coach-face.component';

/**
 * Not found (`SPEC.md` §7.7, AC-N1, audit card UX-10).
 *
 * The router used to send every unknown URL to the landing page without a word, which turned a
 * mistyped or stale link into a mystery: the page you asked for silently became a different one.
 * Now the address stays what was typed, and the page says it does not exist.
 */
@Component({
  selector: 'mj-not-found',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CoachFaceComponent, RouterLink],
  host: { '[attr.data-testid]': '"not-found"' },
  template: `
    <main class="mj-page">
      <div class="lost">
        <mj-coach-face />
        <div class="mj-card card">
          <h1>Page not found</h1>
          <p class="lede">
            There is nothing at <code data-testid="not-found-path">{{ path }}</code
            >. The link may be mistyped, or from an older version of the app.
          </p>
          <p>
            <a class="mj-button primary" routerLink="/" data-testid="not-found-home">Go to home</a>
          </p>
        </div>
      </div>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    /* The coach beside a Mochi card (D.8). */
    .lost {
      display: grid;
      grid-template-columns: 64px minmax(0, 1fr);
      gap: 1rem;
      align-items: start;
    }

    .card {
      display: grid;
      gap: 1rem;
    }

    code {
      padding: 0 0.35rem;
      border-radius: 8px;
      background: var(--well);
      color: var(--plum);
      overflow-wrap: anywhere;
    }
  `,
})
export class NotFoundComponent {
  /** The segments the wildcard route caught: what was typed, read before any redirect could move it. */
  protected readonly path =
    '/' +
    inject(ActivatedRoute)
      .snapshot.url.map((segment) => segment.path)
      .join('/');
}
